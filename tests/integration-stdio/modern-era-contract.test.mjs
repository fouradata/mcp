import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { StdioClient } from "../helpers/stdio-client.mjs";

const MODERN = "2026-07-28";
const ENTRY = path.resolve(fileURLToPath(import.meta.url), "../../../dist/stdio.js");
const META = {
  "io.modelcontextprotocol/protocolVersion": MODERN,
  "io.modelcontextprotocol/clientInfo": { name: "foura-mcp-tests", version: "0.0.1" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

let upstream;
let client;
const seenKeys = [];

before(async () => {
  upstream = createServer((req, res) => {
    seenKeys.push(req.headers["x-api-key"]);
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json", "x-foura-credits": "1" });
      res.end(JSON.stringify({ status: 200, data: "ok", total_time: 0.1 }));
    });
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const child = spawn("node", [ENTRY], {
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      FOURA_API_KEY: "pk_test_stdio_modern",
      FOURA_API_BASE: `http://127.0.0.1:${upstream.address().port}`,
    },
  });
  client = new StdioClient(child);
});

after(async () => {
  await client?.close();
  await new Promise((resolve) => upstream?.close(resolve));
});

describe("stdio serves protocol 2026-07-28 without an initialize handshake", () => {
  test("server/discover names 2026-07-28", async () => {
    const res = await client.send("server/discover", { _meta: META });
    assert.ok(res.result.supportedVersions.includes(MODERN));
  });

  test("tools/list lists the seven tools with no dialect marker", async () => {
    const res = await client.send("tools/list", { _meta: META });
    assert.deepEqual(res.result.tools.map((t) => t.name), ["foura_single", "foura_proxy", "foura_browser", "foura_auto", "foura_serp", "foura_send", "foura_next_part"]);
    assert.equal(JSON.stringify(res.result.tools).includes('"$schema"'), false);
    assert.ok(res.result.ttlMs > 0);
  });

  test("tools/call reaches the API with the configured key", async () => {
    const res = await client.send("tools/call", {
      name: "foura_single",
      arguments: { method: "GET", url: "https://1.1.1.1/" },
      _meta: META,
    });
    assert.notEqual(res.result.isError, true);
    assert.equal(res.result.structuredContent.credits, 1);
    assert.deepEqual(seenKeys, ["pk_test_stdio_modern"]);
  });
});
