import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { request } from "undici";
import { createServer } from "node:http";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { startLocalServer } from "./_local-server.mjs";

const ISSUER = "https://foura.ai/oauth";
const RESOURCE = "https://mcp.foura.ai/mcp";
const CT = "application/json";
const ACCEPT = "application/json, text/event-stream";
const VERSION = "2026-07-28";

const ours = await generateKeyPair("RS256", { extractable: true });
const stranger = await generateKeyPair("RS256", { extractable: true });
const publicJwk = { ...(await exportJWK(ours.publicKey)), kid: "k1", alg: "RS256", use: "sig" };

const doorCalls = [];
const upstreamKeys = [];
const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv)));
const portOf = (srv) => srv.address().port;

const jwksServer = await listen(createServer((_req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ keys: [publicJwk] }));
}));
const door = await listen(createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const { token } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const gid = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).gid;
    doorCalls.push(gid);
    const answers = {
      "g-write": [200, { key: "pk_live_oauth_write", scopes: ["read", "write"], connectionId: "c-w" }],
      "g-read": [200, { key: "pk_live_oauth_read", scopes: ["read"], connectionId: "c-r" }],
      "g-revoked": [403, { error: "connection_revoked" }],
    };
    const [status, body] = answers[gid] ?? [403, { error: "no_connection" }];
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
}));
const upstream = await listen(createServer((req, res) => {
  upstreamKeys.push(req.headers["x-api-key"]);
  req.resume();
  req.on("end", () => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: 200, data: "ok", total_time: 0.1 }));
  });
}));

let mcp;
let plain;
let standby;
before(async () => {
  mcp = await startLocalServer({ env: {
    FOURA_API_BASE: `http://127.0.0.1:${portOf(upstream)}`,
    FOURA_MCP_OAUTH_ISSUER: ISSUER,
    FOURA_MCP_RESOURCE: RESOURCE,
    FOURA_MCP_OAUTH_JWKS_URL: `http://127.0.0.1:${portOf(jwksServer)}/jwks`,
    FOURA_MCP_KEY_DOOR_URL: `http://127.0.0.1:${portOf(door)}/internal/oauth/key`,
  } });
  plain = await startLocalServer({ env: { FOURA_API_BASE: `http://127.0.0.1:${portOf(upstream)}` } });
  standby = await startLocalServer({ env: {
    FOURA_API_BASE: `http://127.0.0.1:${portOf(upstream)}`,
    FOURA_MCP_OAUTH_ISSUER: ISSUER,
    FOURA_MCP_RESOURCE: RESOURCE,
    FOURA_MCP_OAUTH_JWKS_URL: "http://127.0.0.1:9/jwks",
    FOURA_MCP_KEY_DOOR_URL: "http://127.0.0.1:9/internal/oauth/key",
  } });
});
after(async () => {
  await mcp?.close();
  await plain?.close();
  await standby?.close();
  for (const s of [jwksServer, door, upstream]) await new Promise((r) => s.close(r));
});

async function token(gid, { key = ours.privateKey, aud = RESOURCE, scope = "read write" } = {}) {
  return new SignJWT({ scope, gid, client_id: "claude" }).setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(ISSUER).setAudience(aud).setSubject("41").setIssuedAt().setExpirationTime("1h").sign(key);
}

function call(base, method, params, bearer, name) {
  const headers = { "Content-Type": CT, Accept: ACCEPT, "MCP-Protocol-Version": VERSION, "Mcp-Method": method };
  if (name) headers["Mcp-Name"] = name;
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  return request(`${base}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method,
      params: { ...params, _meta: {
        "io.modelcontextprotocol/protocolVersion": VERSION,
        "io.modelcontextprotocol/clientInfo": { name: "oauth-test", version: "0.0.1" },
        "io.modelcontextprotocol/clientCapabilities": {},
      } },
    }),
  });
}
async function rpc(res) {
  const text = await res.body.text();
  const line = text.split("\n").filter((l) => l.startsWith("{") || l.startsWith("data: ")).pop();
  return JSON.parse(line.startsWith("data: ") ? line.slice(6) : line);
}
const fetchPage = { name: "foura_single", arguments: { url: "https://1.1.1.1/" } };

describe("OAuth on the hosted server", () => {
  test("protected-resource metadata names our authorization server and the scopes", async () => {
    for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
      const res = await request(`${mcp.url}${path}`);
      assert.equal(res.statusCode, 200);
      assert.deepEqual(await res.body.json(), {
        resource: RESOURCE,
        authorization_servers: [ISSUER],
        scopes_supported: ["read", "write"],
        bearer_methods_supported: ["header"],
        resource_name: "FourA",
        resource_documentation: "https://foura.ai/docs/mcp/server",
      });
    }
  });

  test("a call without credentials gets 401 pointing at the metadata", async () => {
    const res = await call(mcp.url, "tools/call", fetchPage, null, "foura_single");
    res.body.dump();
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers["www-authenticate"], 'Bearer resource_metadata="https://mcp.foura.ai/.well-known/oauth-protected-resource/mcp", scope="read write"');
  });

  test("a connection allowed to send data sees foura_send and calls with its bound key", async () => {
    const t = await token("g-write");
    const list = await rpc(await call(mcp.url, "tools/list", {}, t));
    assert.ok(list.result.tools.some((x) => x.name === "foura_send"));
    assert.equal(list.result.cacheScope, "private");
    upstreamKeys.length = 0;
    const res = await rpc(await call(mcp.url, "tools/call", fetchPage, t, "foura_single"));
    assert.notEqual(res.result.isError, true);
    assert.deepEqual(upstreamKeys, ["pk_live_oauth_write"]);
  });

  test("a read-only connection does not see foura_send and cannot call it", async () => {
    const t = await token("g-read", { scope: "read" });
    const list = await rpc(await call(mcp.url, "tools/list", {}, t));
    assert.equal(list.result.tools.some((x) => x.name === "foura_send"), false);
    assert.equal(list.result.tools.some((x) => x.name === "foura_single"), true);
    upstreamKeys.length = 0;
    const res = await rpc(await call(mcp.url, "tools/call", { name: "foura_send", arguments: { method: "POST", url: "https://1.1.1.1/", data: "x" } }, t, "foura_send"));
    assert.ok(res.error || res.result?.isError, JSON.stringify(res));
    assert.deepEqual(upstreamKeys, []);
  });

  test("a disconnected connection gets 401 invalid_token", async () => {
    const res = await call(mcp.url, "tools/call", fetchPage, await token("g-revoked"), "foura_single");
    res.body.dump();
    assert.equal(res.statusCode, 401);
    assert.match(res.headers["www-authenticate"], /^Bearer error="invalid_token", resource_metadata=/);
  });

  test("a token we did not sign, or signed for another audience, never reaches the key door", async () => {
    const before = doorCalls.length;
    for (const t of [await token("g-write", { key: stranger.privateKey }), await token("g-write", { aud: "https://foura.ai/other" })]) {
      const res = await call(mcp.url, "tools/call", fetchPage, t, "foura_single");
      res.body.dump();
      assert.equal(res.statusCode, 401);
    }
    assert.equal(doorCalls.length, before);
  });

  test("the door is asked once per token, then the answer is reused", async () => {
    const t = await token("g-write", { scope: "read write " });
    const before = doorCalls.length;
    for (let i = 0; i < 3; i++) (await call(mcp.url, "tools/call", fetchPage, t, "foura_single")).body.dump();
    assert.equal(doorCalls.length - before, 1);
  });

  test("an API key works as before and sees every tool, publicly cacheable", async () => {
    const list = await rpc(await call(mcp.url, "tools/list", {}, "pk_test_plain"));
    assert.ok(list.result.tools.some((x) => x.name === "foura_send"));
    assert.equal(list.result.cacheScope, "public");
    upstreamKeys.length = 0;
    const res = await rpc(await call(mcp.url, "tools/call", fetchPage, "pk_test_plain", "foura_single"));
    assert.notEqual(res.result.isError, true);
    assert.deepEqual(upstreamKeys, ["pk_test_plain"]);
  });
});

describe("without OAuth configured", () => {
  test("no metadata is served and the 401 stays the plain realm", async () => {
    const meta = await request(`${plain.url}/.well-known/oauth-protected-resource/mcp`);
    meta.body.dump();
    assert.equal(meta.statusCode, 404);
    const res = await call(plain.url, "tools/call", fetchPage, null, "foura_single");
    res.body.dump();
    assert.equal(res.headers["www-authenticate"], 'Bearer realm="foura-mcp"');
  });

  test("a JWT-shaped bearer is treated as an API key, as before", async () => {
    upstreamKeys.length = 0;
    const t = await token("g-write");
    (await call(plain.url, "tools/call", fetchPage, t, "foura_single")).body.dump();
    assert.deepEqual(upstreamKeys, [t]);
  });
});

describe("a node that cannot reach the key door (the standby during a failover)", () => {
  test("an OAuth call gets 503 try again, never 401, so the client does not ask the user to connect again", async () => {
    const res = await call(standby.url, "tools/call", fetchPage, await token("g-write"), "foura_single");
    const body = await rpc(res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.headers["retry-after"], "5");
    assert.match(body.error.message, /Try again/);
  });

  test("API keys keep working there", async () => {
    upstreamKeys.length = 0;
    const res = await rpc(await call(standby.url, "tools/call", fetchPage, "pk_test_standby", "foura_single"));
    assert.notEqual(res.result.isError, true);
    assert.deepEqual(upstreamKeys, ["pk_test_standby"]);
  });
});

describe("Claude's add-connector check sees that FourA needs a sign-in", () => {
  function legacyInit(base, ip, bearer) {
    const headers = { "Content-Type": CT, Accept: ACCEPT, "MCP-Protocol-Version": "2025-06-18", "X-Real-IP": ip };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    return request(`${base}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "0" } } }),
    });
  }

  test("an unauthenticated request from Anthropic's egress range gets 401 with the metadata, so Claude offers Sign in now", async () => {
    const res = await legacyInit(mcp.url, "160.79.106.164");
    await res.body.dump();
    assert.equal(res.statusCode, 401);
    assert.match(String(res.headers["www-authenticate"]), /resource_metadata=/);
  });

  test("everyone else keeps keyless discovery", async () => {
    const res = await legacyInit(mcp.url, "203.0.113.9");
    await res.body.dump();
    assert.equal(res.statusCode, 200);
  });

  test("Anthropic's range with a key or token is served", async () => {
    const res = await legacyInit(mcp.url, "160.79.111.250", "pk_live_test_key_from_claude");
    await res.body.dump();
    assert.equal(res.statusCode, 200);
  });

  test("nothing changes on a server without OAuth", async () => {
    const res = await legacyInit(plain.url, "160.79.106.164");
    await res.body.dump();
    assert.equal(res.statusCode, 200);
  });
});
