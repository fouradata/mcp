import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnLocalServer } from "../helpers/stdio-client.mjs";
import { getResourceLink, getTextContent } from "../helpers/assertions.mjs";

const SMALL = "<html><body>small page</body></html>";
const LARGE = "y".repeat(150_000);
const MEDIUM = "z".repeat(30_000);

const SERP_ANSWER = {
  status: 200,
  search_parameters: { q: "coffee grinder", country: "us", language: "en", page: 1, filter: 1, boost: 1 },
  search_metadata: { id: "req-serp-text", took_ms: 9100 },
  search_information: { organic_results_state: "results", ai_overview_state: "absent" },
  organic_results: [
    { position: 1, title: "The Best Coffee Grinders", link: "https://www.example.com/grinders", snippet: "We ground the same beans", page_position: 1 },
  ],
};

let mockServer;
let client;
let claude;
let payloadDir;
let nextBody = SMALL;

function answerFor(url) {
  if (url.startsWith("/serp")) return SERP_ANSWER;
  if (url.startsWith("/browser")) return { status: 200, headers: { "content-type": "text/html" }, body: nextBody };
  if (url.startsWith("/proxy")) return { status: 200, data: nextBody, proxy: "A1B2C3", total: 0.2 };
  if (url.startsWith("/auto")) return { status: 200, data: nextBody, meta: { rung: "single", attempts: 1, credits: 1 } };
  return { status: 200, headers: [{ "content-type": "text/html" }], data: nextBody, total_time: 0.1 };
}

before(async () => {
  payloadDir = await mkdtemp(path.join(tmpdir(), "foura-mcp-result-text-"));
  mockServer = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    res.writeHead(200, { "content-type": "application/json", "x-foura-credits": "1", "x-foura-request-id": "req-text-1" });
    res.end(JSON.stringify(answerFor(req.url)));
  });
  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const env = {
    FOURA_API_KEY: "pk_live_test_result_text",
    FOURA_API_BASE: `http://127.0.0.1:${mockServer.address().port}`,
    FOURA_MCP_PAYLOADS_DIR: payloadDir,
  };
  client = await spawnLocalServer(env);
  claude = await spawnLocalServer(env, { clientName: "claude-code" });
});

after(async () => {
  await client?.close();
  await claude?.close();
  await new Promise((resolve) => mockServer?.close(resolve));
  await rm(payloadDir, { recursive: true, force: true });
});

const CALLS = {
  foura_single: { url: "https://1.1.1.1/" },
  foura_proxy: { request: { method: "GET", url: "https://1.1.1.1/" } },
  foura_browser: { url: "https://1.1.1.1/" },
  foura_auto: { url: "https://1.1.1.1/" },
  foura_serp: { q: "coffee grinder", country: "us", language: "en" },
  foura_send: { method: "POST", url: "https://1.1.1.1/", body: "a=1" },
};

function splitText(result) {
  const text = getTextContent(result);
  const cut = text.indexOf("\n\n");
  assert.ok(cut > 0, `the text part carries only "${text.slice(0, 120)}", not the result`);
  return { summary: text.slice(0, cut), json: JSON.parse(text.slice(cut + 2)) };
}

describe("a client that reads only the text part gets the whole result", () => {
  test("every tool in tools/list is covered here", async () => {
    const listed = (await client.listTools()).map((t) => t.name).sort();
    assert.deepEqual(listed, Object.keys(CALLS).sort());
  });

  for (const [tool, args] of Object.entries(CALLS)) {
    test(`${tool}: the text is the summary line, then the structured result as JSON`, async () => {
      nextBody = SMALL;
      const result = await client.callTool(tool, args);
      assert.notEqual(result.isError, true, getTextContent(result));
      const { summary, json } = splitText(result);
      assert.match(summary, /OK/);
      assert.doesNotMatch(summary, /\n/);
      assert.deepEqual(json, result.structuredContent);
    });
  }
});

describe("a large body goes behind a resource link for a client that reads links, unless the caller says otherwise", () => {
  for (const tool of ["foura_single", "foura_proxy", "foura_browser", "foura_auto"]) {
    test(`${tool}: Claude gets 150 KB as a link it can read, small enough for any client`, async () => {
      nextBody = LARGE;
      const result = await claude.callTool(tool, CALLS[tool]);
      assert.notEqual(result.isError, true, getTextContent(result));
      const link = getResourceLink(result);
      assert.ok(link, `${tool} inlined 150 KB`);
      assert.equal(result.structuredContent.offloaded_resource_uri, link.uri);
      assert.ok(getTextContent(result).length < 10_000);
      const read = await claude.readResource(link.uri);
      assert.equal(read?.contents?.[0]?.text, LARGE);
    });
  }

  test("a client not known to read links gets 150 KB inline, as before", async () => {
    nextBody = LARGE;
    const result = await client.callTool("foura_single", CALLS.foura_single);
    assert.equal(getResourceLink(result), null);
    assert.equal(splitText(result).json.data, LARGE);
  });

  test("offload_large false keeps 150 KB inline for Claude too", async () => {
    nextBody = LARGE;
    const result = await claude.callTool("foura_single", { ...CALLS.foura_single, offload_large: false });
    assert.equal(getResourceLink(result), null);
    assert.equal(splitText(result).json.data, LARGE);
  });

  test("30 KB stays inline for Claude; offload_large true puts it behind a link for any client", async () => {
    nextBody = MEDIUM;
    assert.equal(getResourceLink(await claude.callTool("foura_single", CALLS.foura_single)), null);
    assert.ok(getResourceLink(await claude.callTool("foura_single", { ...CALLS.foura_single, offload_large: true })));
    assert.ok(getResourceLink(await client.callTool("foura_single", { ...CALLS.foura_single, offload_large: true })));
  });
});

describe("tool titles fit Claude's tool lists", () => {
  test("every title is short and does not repeat the server name", async () => {
    for (const t of await client.listTools()) {
      const title = t.title ?? t.annotations?.title;
      assert.ok(title, `${t.name} has no title`);
      assert.ok(title.length <= 28, `${t.name} title "${title}" is ${title.length} characters`);
      assert.doesNotMatch(title, /^FourA\b/, `${t.name} title repeats the server name`);
    }
  });
});

describe("what Claude reads about the server", () => {
  test("every tool asks Claude Code to keep results up to 100,000 characters inline; auto and serp load upfront", async () => {
    for (const t of await client.listTools()) {
      assert.equal(t._meta?.["anthropic/maxResultSizeChars"], 100000, `${t.name} has no result-size marker`);
      assert.equal(t._meta?.["anthropic/alwaysLoad"] === true, t.name === "foura_auto" || t.name === "foura_serp", `${t.name} alwaysLoad`);
    }
  });

  test("the server tells a client which tool to start with and what calls cost", async () => {
    const resp = await client.send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    const text = resp.result?.instructions ?? "";
    assert.match(text, /start with foura_auto/);
    assert.match(text, /foura_serp/);
    assert.match(text, /credits/);
    assert.ok(text.length <= 1000, `instructions are ${text.length} characters`);
    assert.doesNotMatch(text, /[\u2013\u2014]/);
  });
});

