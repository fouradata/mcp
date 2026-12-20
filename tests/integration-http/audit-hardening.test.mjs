
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { request } from "undici";
import { createServer } from "node:http";
import { SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/server";
import { startLocalServer } from "./_local-server.mjs";

const TEST_KEY = process.env.FOURA_API_KEY
  ?? process.env.DW_TEST_API_KEY;

let server;
before(async () => { server = await startLocalServer(); });
after(async () => { await server?.close(); });

function initBody() {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "audit-test", version: "0.0.1" },
    },
  });
}

const CT = "application/json";
const ACCEPT = "application/json, text/event-stream";
const MODERN_ERA_VERSION = "2026-07-28";

function modernCall(method, params, { version = MODERN_ERA_VERSION, header, name, key, base } = {}) {
  const headers = {
    "Content-Type": CT, Accept: ACCEPT,
    "MCP-Protocol-Version": header ?? version,
    "Mcp-Method": method,
  };
  if (name) headers["Mcp-Name"] = name;
  if (key) headers.Authorization = `Bearer ${key}`;
  return request(`${base ?? server.url}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientInfo": { name: "audit-test", version: "0.0.1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

async function readRpc(res) {
  const text = await res.body.text();
  const line = text.split("\n").filter((l) => l.startsWith("{") || l.startsWith("data: ")).pop();
  return JSON.parse(line.startsWith("data: ") ? line.slice(6) : line);
}

describe("Origin and Host validation", () => {
  test("1. valid Host (127.0.0.1) + no Origin (server-to-server) -> accepted", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT,
        Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
      },
      body: initBody(),
    });
    res.body.dump?.();
    assert.notEqual(res.statusCode, 403, `unexpected 403: ${res.statusCode}`);
  });

  test("2. allowed Origin (https://test.local) -> accepted", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT,
        Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
        Origin: "https://test.local",
      },
      body: initBody(),
    });
    res.body.dump?.();
    assert.notEqual(res.statusCode, 403);
  });

  test("3. disallowed Origin returns 403", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT,
        Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
        Origin: "https://evil.com",
      },
      body: initBody(),
    });
    const body = await res.body.json();
    assert.equal(res.statusCode, 403);
    assert.match(body.error.message, /Origin .* not in the allowlist/);
  });

  test("4. disallowed Host header returns 403", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT,
        Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
        Host: "169.254.169.254",
      },
      body: initBody(),
    });
    const body = await res.body.json();
    assert.equal(res.statusCode, 403);
    assert.match(body.error.message, /Host .* not in the allowlist/);
  });

  test("5. unrelated Host (random domain) -> 403", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT,
        Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
        Host: "untrusted.example.com",
      },
      body: initBody(),
    });
    res.body.dump?.();
    assert.equal(res.statusCode, 403);
  });

  test("6. /healthz stays open regardless of Origin/Host", async () => {
    const res = await request(`${server.url}/healthz`, {
      headers: { Origin: "https://evil.com" },
    });
    assert.equal(res.statusCode, 200);
    res.body.dump?.();
  });
});

describe("GET and DELETE on /mcp", () => {
  test("1. a browser opening /mcp is sent to the setup page", async () => {
    const res = await request(`${server.url}/mcp`, {
      headers: { Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
    });
    res.body.dump?.();
    assert.equal(res.statusCode, 302);
    assert.equal(res.headers.location, "https://foura.ai/mcp");
    assert.match(String(res.headers.vary), /Accept/);
  });

  test("2. an MCP client asking for a stream gets 405, as the transport spec requires", async () => {
    const res = await request(`${server.url}/mcp`, { headers: { Accept: "text/event-stream" } });
    const body = await res.body.json();
    assert.equal(res.statusCode, 405);
    assert.equal(body.error.code, -32000);
    assert.match(String(res.headers.vary), /Accept/);
  });

  test("3. an Accept that names both html and a stream is an MCP client: 405", async () => {
    const res = await request(`${server.url}/mcp`, { headers: { Accept: "text/html, text/event-stream" } });
    res.body.dump?.();
    assert.equal(res.statusCode, 405);
  });

  test("4. no Accept, or any other, gets 405", async () => {
    for (const accept of [undefined, "*/*", "application/json"]) {
      const res = await request(`${server.url}/mcp`, { headers: accept ? { Accept: accept } : {} });
      res.body.dump?.();
      assert.equal(res.statusCode, 405, `Accept: ${accept}`);
    }
  });

  test("5. DELETE gets 405 whatever it accepts", async () => {
    const res = await request(`${server.url}/mcp`, { method: "DELETE", headers: { Accept: "text/html" } });
    res.body.dump?.();
    assert.equal(res.statusCode, 405);
  });
});

describe("WWW-Authenticate on 401", () => {
  test("1. missing Bearer -> discovery succeeds", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: { "Content-Type": CT, Accept: ACCEPT },
      body: initBody(),
    });
    res.body.dump?.();
    assert.equal(res.statusCode, 200);
  });

  test("2. missing Bearer on a tool call -> 401 + WWW-Authenticate header", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: { "Content-Type": CT, Accept: ACCEPT },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "foura_single", arguments: { method: "GET", url: "https://example.com" } },
      }),
    });
    res.body.dump?.();
    assert.equal(res.statusCode, 401);
    const wwwAuth = String(res.headers["www-authenticate"] ?? "");
    assert.ok(wwwAuth, "WWW-Authenticate header required on 401");
    assert.match(wwwAuth, /^Bearer realm="foura-mcp"/);
    assert.doesNotMatch(wwwAuth, /resource_metadata/);
  });
});

describe("MCP-Protocol-Version validation", () => {
  for (const version of SUPPORTED_PROTOCOL_VERSIONS) {
    test(`SDK version ${version} -> accepted`, async () => {
      const res = await request(`${server.url}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": CT, Accept: ACCEPT,
          Authorization: `Bearer ${TEST_KEY}`,
          "MCP-Protocol-Version": version,
        },
        body: initBody(),
      });
      res.body.dump?.();
      assert.notEqual(res.statusCode, 400,
        `version ${version} from SDK's SUPPORTED_PROTOCOL_VERSIONS must NOT be rejected with 400`);
    });
  }

  const REAL_CLIENT_VERSIONS = [
    { client: "Claude Code 2.1.141 (Nov 2025)", version: "2025-11-25" },
    { client: "Claude Desktop (Nov 2025)", version: "2025-06-18" },
    { client: "Cursor latest (2026)", version: "2025-06-18" },
    { client: "Windsurf latest", version: "2025-06-18" },
    { client: "Legacy MCP client pre-2025", version: "2024-11-05" },
  ];
  for (const { client, version } of REAL_CLIENT_VERSIONS) {
    test(`real-world ${client} (${version}) -> accepted`, async () => {
      const res = await request(`${server.url}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": CT, Accept: ACCEPT,
          Authorization: `Bearer ${TEST_KEY}`,
          "MCP-Protocol-Version": version,
        },
        body: initBody(),
      });
      res.body.dump?.();
      assert.notEqual(res.statusCode, 400,
        `Known client ${client} sends ${version} and must not be rejected. ` +
        `If this fails, the SDK pin is too old and is breaking production users.`);
    });
  }

  test("a 2025-era version this server does not speak -> 400 naming the supported versions", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT, Accept: ACCEPT,
        "MCP-Protocol-Version": "2024-01-01",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const body = await res.body.json();
    assert.equal(res.statusCode, 400);
    for (const v of SUPPORTED_PROTOCOL_VERSIONS) {
      assert.ok(body.error.message.includes(v),
        `error message must include ${v} so clients can see what we accept`);
    }
  });

  test("a modern version this server does not speak -> 400 -32022 naming 2026-07-28", async () => {
    const res = await modernCall("server/discover", {}, { version: "2099-01-01" });
    const body = await res.body.json();
    assert.equal(res.statusCode, 400);
    assert.equal(body.error.code, -32022);
    assert.ok(body.error.data.supported.includes(MODERN_ERA_VERSION));
  });

  test("malformed string -> 400", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT, Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
        "MCP-Protocol-Version": "not-a-version",
      },
      body: initBody(),
    });
    res.body.dump?.();
    assert.equal(res.statusCode, 400);
  });

  test("missing header -> accepted (backwards-compat per spec)", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT, Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
      },
      body: initBody(),
    });
    res.body.dump?.();
    assert.notEqual(res.statusCode, 400);
  });
});

describe("protocol 2026-07-28 and the 2025 era on one endpoint", () => {
  test("1. server/discover answers without a key and names 2026-07-28", async () => {
    const res = await modernCall("server/discover", {});
    const body = await readRpc(res);
    assert.equal(res.statusCode, 200);
    assert.ok(body.result.supportedVersions.includes(MODERN_ERA_VERSION));
    assert.equal(body.result.cacheScope, "public");
    assert.ok(body.result.ttlMs > 0);
  });

  test("2. tools/list on 2026-07-28 lists the seven tools, cacheable, with no dialect marker", async () => {
    const res = await modernCall("tools/list", {});
    const body = await readRpc(res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(body.result.tools.map((t) => t.name), ["foura_single", "foura_proxy", "foura_browser", "foura_auto", "foura_serp", "foura_send", "foura_next_part"]);
    assert.equal(body.result.cacheScope, "public");
    assert.ok(body.result.ttlMs > 0);
    assert.equal(JSON.stringify(body.result.tools).includes('"$schema"'), false);
  });

  test("3. tools/call on 2026-07-28 without a key -> 401 + WWW-Authenticate", async () => {
    const res = await modernCall("tools/call", { name: "foura_single", arguments: { method: "GET", url: "https://example.com/" } }, { name: "foura_single" });
    res.body.dump?.();
    assert.equal(res.statusCode, 401);
    assert.match(res.headers["www-authenticate"] ?? "", /Bearer realm="foura-mcp"/);
  });

  test("4. tools/call on 2026-07-28 reaches the API with the caller's key", async () => {
    const seen = [];
    const upstream = createServer((req, res) => {
      seen.push(req.headers["x-api-key"]);
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: 200, data: "ok", total_time: 0.1 }));
      });
    });
    await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
    const local = await startLocalServer({ env: { FOURA_API_BASE: `http://127.0.0.1:${upstream.address().port}` } });
    try {
      const res = await modernCall(
        "tools/call",
        { name: "foura_single", arguments: { method: "GET", url: "https://1.1.1.1/" } },
        { name: "foura_single", key: "pk_test_modern", base: local.url },
      );
      const body = await readRpc(res);
      assert.equal(res.statusCode, 200);
      assert.notEqual(body.result.isError, true);
      assert.deepEqual(seen, ["pk_test_modern"]);
    } finally {
      await local.close();
      await new Promise((r) => upstream.close(r));
    }
  });

  test("4b. a slow tools/call on 2026-07-28 streams keepalives before its result, so no proxy or client cuts it", async () => {
    const upstream = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        setTimeout(() => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ status: 200, data: "slow ok", total_time: 3 }));
        }, 3000);
      });
    });
    await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
    const local = await startLocalServer({ env: {
      FOURA_API_BASE: `http://127.0.0.1:${upstream.address().port}`,
      FOURA_MCP_KEEPALIVE_MS: "500",
    } });
    try {
      const started = Date.now();
      const res = await modernCall(
        "tools/call",
        { name: "foura_single", arguments: { method: "GET", url: "https://1.1.1.1/" } },
        { name: "foura_single", key: "pk_test_modern", base: local.url },
      );
      const firstByteAfter = Date.now() - started;
      assert.equal(res.statusCode, 200);
      assert.match(res.headers["content-type"] ?? "", /^text\/event-stream/);
      const chunks = [];
      for await (const chunk of res.body) chunks.push({ at: Date.now() - started, text: chunk.toString() });
      const text = chunks.map((c) => c.text).join("");
      const firstResultAt = chunks.find((c) => c.text.includes("data: "))?.at;
      assert.ok(firstByteAfter < 1500, `first byte after ${firstByteAfter} ms`);
      assert.match(chunks[0].text, /^: keepalive/);
      assert.ok(firstResultAt >= 2900, `result after ${firstResultAt} ms`);
      const body = JSON.parse(text.split("\n").filter((l) => l.startsWith("data: ")).pop().slice(6));
      assert.notEqual(body.result.isError, true);
      assert.match(JSON.stringify(body.result), /slow ok/);
    } finally {
      await local.close();
      await new Promise((r) => upstream.close(r));
    }
  });

  test("5. resources/read of a missing payload -> -32602 carrying the uri", async () => {
    const uri = "foura-mcp://payload/00000000-0000-4000-8000-000000000000";
    const res = await modernCall("resources/read", { uri }, { name: uri, key: "pk_test_modern" });
    const body = await readRpc(res);
    assert.equal(body.error.code, -32602);
    assert.deepEqual(body.error.data, { uri });
  });

  test("6. a header that disagrees with the body -> 400 -32020", async () => {
    const res = await modernCall("server/discover", {}, { header: "2025-11-25" });
    const body = await res.body.json();
    assert.equal(res.statusCode, 400);
    assert.equal(body.error.code, -32020);
  });

  test("7. the 2025 initialize handshake still works without a key", async () => {
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: { "Content-Type": CT, Accept: ACCEPT },
      body: initBody(),
    });
    res.body.dump?.();
    assert.equal(res.statusCode, 200);
  });
});

describe("request body size cap", () => {
  test("1. 200 KB body -> accepted by transport", async () => {
    const big = JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: { padding: "a".repeat(200_000) },
        clientInfo: { name: "x", version: "0" },
      },
    });
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT, Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
      },
      body: big,
    });
    res.body.dump?.();
    assert.notEqual(res.statusCode, 413, "200KB should pass the 256KB limit");
  });

  test("2. 300 KB body -> 413 Payload Too Large", async () => {
    const huge = JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: { padding: "a".repeat(300_000) },
        clientInfo: { name: "x", version: "0" },
      },
    });
    const res = await request(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": CT, Accept: ACCEPT,
        Authorization: `Bearer ${TEST_KEY}`,
      },
      body: huge,
    });
    res.body.dump?.();
    assert.equal(res.statusCode, 413);
  });
});

describe("graceful shutdown", () => {
  test("1. SIGTERM lets the server close cleanly", async () => {
    const tmp = await startLocalServer();
    const before = Date.now();
    await tmp.close();
    const elapsed = Date.now() - before;
    assert.ok(elapsed < 5000, `clean shutdown should be fast, got ${elapsed}ms`);
  });
});
