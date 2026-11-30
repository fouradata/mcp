import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnLocalServer } from "../helpers/stdio-client.mjs";
import { getTextContent } from "../helpers/assertions.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const VERSION = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8")).version;

let mockServer;
let client;
const requests = [];
const responses = [];

function enqueue(body, { status = 200, headers = {} } = {}) {
  responses.push({ body, status, headers });
}

before(async () => {
  mockServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ url: req.url, key: req.headers["x-api-key"], ua: req.headers["user-agent"], body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    const next = responses.shift();
    if (!next) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unexpected mock request" }));
      return;
    }
    res.writeHead(next.status, { "content-type": "application/json", ...next.headers });
    res.end(JSON.stringify(next.body));
  });
  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  client = await spawnLocalServer({
    FOURA_API_KEY: "pk_live_test_send",
    FOURA_API_BASE: `http://127.0.0.1:${mockServer.address().port}`,
  });
});

after(async () => {
  await client?.close();
  await new Promise((resolve) => mockServer?.close(resolve));
});

describe("read and write tools are split", () => {
  test("the read tools are read-only and offer only GET, HEAD and OPTIONS", async () => {
    const tools = await client.listTools();
    for (const name of ["foura_single", "foura_auto"]) {
      const tool = tools.find((t) => t.name === name);
      assert.equal(tool.annotations.readOnlyHint, true, name);
      assert.deepEqual(tool.inputSchema.properties.method.enum, ["GET", "HEAD", "OPTIONS"], name);
      assert.equal("data" in tool.inputSchema.properties, false, name);
    }
    const proxy = tools.find((t) => t.name === "foura_proxy");
    assert.equal(proxy.annotations.readOnlyHint, true);
    assert.deepEqual(proxy.inputSchema.properties.request.properties.method.enum, ["GET", "HEAD", "OPTIONS"]);
    assert.equal("data" in proxy.inputSchema.properties.request.properties, false);
  });

  test("foura_send is the one write tool, not read-only, destructive, not idempotent", async () => {
    const tools = await client.listTools();
    const send = tools.find((t) => t.name === "foura_send");
    assert.ok(send);
    assert.equal(send.annotations.readOnlyHint, false);
    assert.equal(send.annotations.destructiveHint, true);
    assert.equal(send.annotations.idempotentHint, false);
    assert.equal(send.annotations.openWorldHint, true);
    assert.deepEqual(send.inputSchema.properties.method.enum, ["POST", "PUT", "PATCH", "DELETE"]);
    assert.deepEqual(send.inputSchema.required.sort(), ["method", "url"]);
    const writers = tools.filter((t) => t.annotations.readOnlyHint === false).map((t) => t.name);
    assert.deepEqual(writers, ["foura_send"]);
  });
});

describe("foura_send", () => {
  test("a POST reaches /single once with its body, the key and its own User-Agent", async () => {
    requests.length = 0;
    enqueue({ status: 201, headers: [{ result: { code: 201 } }], data: "{\"id\":7}", total_time: 0.3 });
    const result = await client.callTool("foura_send", {
      method: "POST",
      url: "https://1.1.1.1/orders",
      headers: [["Content-Type", "application/json"]],
      data: { item: "x" },
    });
    assert.notEqual(result.isError, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/single/");
    assert.equal(requests[0].key, "pk_live_test_send");
    assert.equal(requests[0].ua, `foura-mcp/${VERSION} (send)`);
    assert.equal(requests[0].body.method, "POST");
    assert.deepEqual(requests[0].body.data, { item: "x" });
    assert.equal("offload_large" in requests[0].body, false);
    assert.match(getTextContent(result), /^201 OK/);
  });

  test("a refusal names foura_send in its text", async () => {
    enqueue({ error: "Rate limit exceeded", retryAfter: 3 }, { status: 429 });
    const result = await client.callTool("foura_send", { method: "DELETE", url: "https://1.1.1.1/orders/7" });
    assert.equal(result.isError, true);
    assert.match(getTextContent(result), /^FourA send error 429/);
  });

  test("a private target is refused before any request", async () => {
    requests.length = 0;
    const result = await client.callTool("foura_send", { method: "POST", url: "http://127.0.0.1/admin", data: "x" });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "ssrf_blocked");
    assert.equal(requests.length, 0);
  });
});

describe("the read tools send GET when no method is given", () => {
  test("foura_single without a method sends GET", async () => {
    requests.length = 0;
    enqueue({ status: 200, headers: [{ result: { code: 200 } }], data: "ok", total_time: 0.1 });
    const result = await client.callTool("foura_single", { url: "https://1.1.1.1/" });
    assert.notEqual(result.isError, true);
    assert.equal(requests[0].body.method, "GET");
    assert.equal(requests[0].ua, `foura-mcp/${VERSION} (single)`);
  });
});
