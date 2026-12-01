import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnLocalServer } from "../helpers/stdio-client.mjs";
import { getTextContent } from "../helpers/assertions.mjs";

let mockServer;
let client;
let payloadDir;
const requests = [];
const responses = [];

function enqueue(body, { status = 200, headers = {}, delayMs = 0 } = {}) {
  responses.push({ body, status, headers, delayMs });
}

const ANSWER = {
  status: 200,
  search_parameters: { q: "coffee grinder", country: "us", language: "en", page: 1, filter: 1, boost: 1 },
  search_metadata: { id: "req-serp-1", took_ms: 41200, google_url: "https://www.google.com/search?q=coffee+grinder" },
  search_information: { organic_results_state: "results", next_page: 2, ai_overview_state: "present" },
  organic_results: [
    { position: 1, title: "The Best Coffee Grinders", link: "https://www.example.com/grinders", snippet: "We ground the same beans", page_position: 1 },
    { position: 2, title: "Burr vs Blade", link: null, snippet: "A burr grinder", page_position: 2 },
    { position: 3, title: "Grinder FAQ", link: "https://www.example.net/faq", redirect_link: "https://www.google.com/url", displayed_link: null, source: null, snippet: null, date: null, in_scope: null, page_position: 3 },
  ],
  ai_overview: { text_blocks: [], sources: [] },
  related_searches: ["best burr grinder"],
  people_also_ask: [],
};

before(async () => {
  payloadDir = await mkdtemp(path.join(tmpdir(), "foura-mcp-serp-"));
  mockServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ url: req.url, key: req.headers["x-api-key"], body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    const next = responses.shift();
    if (!next) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unexpected mock request" }));
      return;
    }
    if (next.delayMs) await new Promise((r) => setTimeout(r, next.delayMs));
    res.writeHead(next.status, { "content-type": "application/json", ...next.headers });
    res.end(JSON.stringify(next.body));
  });
  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  client = await spawnLocalServer({
    FOURA_API_KEY: "pk_live_test_serp",
    FOURA_API_BASE: `http://127.0.0.1:${mockServer.address().port}`,
    FOURA_MCP_PAYLOADS_DIR: payloadDir,
    FOURA_MCP_PROGRESS_INTERVAL_MS: "100",
  });
});

after(async () => {
  await client?.close();
  await new Promise((resolve) => mockServer?.close(resolve));
  await rm(payloadDir, { recursive: true, force: true });
});

describe("foura_serp", () => {
  test("tools/list publishes it with the lean input schema", async () => {
    const tools = await client.listTools();
    const serp = tools.find((t) => t.name === "foura_serp");
    assert.ok(serp);
    assert.deepEqual(
      Object.keys(serp.inputSchema.properties).sort(),
      ["ai_overview", "boost", "country", "freshness", "language", "offload_large", "page", "q", "tbs", "timeout_ms"],
    );
    assert.deepEqual(serp.inputSchema.required, ["q"]);
    assert.equal(serp.annotations.readOnlyHint, true);
    assert.doesNotMatch(serp.description, /captcha/i);
  });

  test("a search reaches /serp with the key, a default budget, and no MCP-only field", async () => {
    enqueue(ANSWER, { headers: { "x-foura-request-id": "req-serp-1", "x-foura-credits": "0" } });
    const result = await client.callTool("foura_serp", { q: "coffee grinder", offload_large: false });

    assert.notEqual(result.isError, true);
    const sent = requests.at(-1);
    assert.equal(sent.url, "/serp");
    assert.equal(sent.key, "pk_live_test_serp");
    assert.equal(sent.body.timeout_ms, 85000);
    assert.equal(Object.hasOwn(sent.body, "offload_large"), false);
    assert.equal(result.structuredContent.organic_results.length, 3);
    assert.equal(result.structuredContent.related_searches[0], "best burr grinder");
    const [summary, json] = getTextContent(result).split("\n\n");
    assert.match(summary, /^200 OK · 3 results · AI Overview · next page 2 · [0-9.]+ KB · 41\.2s$/);
    assert.deepEqual(JSON.parse(json), result.structuredContent);
  });

  test("the caller's timeout_ms and fields pass through unchanged", async () => {
    enqueue(ANSWER);
    await client.callTool("foura_serp", { q: "coffee", country: "de", language: "de", page: 2, freshness: "week", boost: 2, ai_overview: false, timeout_ms: 60000 });
    const sent = requests.at(-1).body;
    assert.deepEqual(sent, { q: "coffee", country: "de", language: "de", page: 2, freshness: "week", boost: 2, ai_overview: false, timeout_ms: 60000 });
  });

  test("a plan with no searches left is plan_limit_serp with its wait", async () => {
    enqueue(
      { error: "Search limit reached: 1,000 of 1,000 searches used this billing period.", reason: "plan_limit_serp", retry_after_seconds: 86400 },
      { status: 429, headers: { "x-foura-limit": "plan_limit_serp", "x-foura-request-id": "req-serp-2" } },
    );
    const result = await client.callTool("foura_serp", { q: "coffee" });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "plan_limit_serp");
    assert.equal(result.structuredContent.retryAfter, 86400);
    assert.match(getTextContent(result), /FourA serp error 429: Search limit reached.* · retry 86400s · request req-serp-2$/m);
    assert.match(getTextContent(result), /\nCode: plan_limit_serp\. Your FourA plan refused this call, not the site\. It allows more in 86400 s\. Plans: https:\/\/foura\.ai\/prices\. Do not retry the same work through another tool\.$/);
  });

  test("Google refusing a search is rate_limited, not a plan limit", async () => {
    enqueue({ status: 429, error: "Google refused the search. Try again." }, { status: 429 });
    const result = await client.callTool("foura_serp", { q: "coffee" });
    assert.equal(result.structuredContent.code, "rate_limited");
  });

  test("a 502 is an upstream_error that keeps the search's own fields", async () => {
    enqueue({ status: 502, error: "Most result links could not be followed", search_parameters: { q: "coffee" } }, { status: 502 });
    const result = await client.callTool("foura_serp", { q: "coffee" });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "upstream_error");
    assert.equal(result.structuredContent.search_parameters.q, "coffee");
  });

  test("a client that asks for progress gets it while the search runs", async () => {
    enqueue(ANSWER, { delayMs: 450 });
    const before = client.notifications.length;
    const resp = await client.send("tools/call", { name: "foura_serp", arguments: { q: "coffee" }, _meta: { progressToken: "p-1" } });
    assert.notEqual(resp.result.isError, true);
    const progress = client.notifications.slice(before).filter((n) => n.method === "notifications/progress" && n.params.progressToken === "p-1");
    assert.ok(progress.length >= 2, `expected progress while waiting, got ${progress.length}`);
    assert.ok(progress.every((n, i) => i === 0 || n.params.progress > progress[i - 1].params.progress));
  });

  test("a client that does not ask for progress gets none", async () => {
    enqueue(ANSWER, { delayMs: 300 });
    const before = client.notifications.length;
    await client.callTool("foura_serp", { q: "coffee" });
    assert.equal(client.notifications.slice(before).filter((n) => n.method === "notifications/progress").length, 0);
  });

  test("a large result can be offloaded to a resource", async () => {
    const big = { ...ANSWER, organic_results: Array.from({ length: 400 }, (_, i) => ({ position: i + 1, title: `Result ${i}`, link: `https://example.com/${i}`, snippet: "x".repeat(120) })) };
    enqueue(big);
    const result = await client.callTool("foura_serp", { q: "coffee", offload_large: true });
    assert.notEqual(result.isError, true);
    assert.ok(result.structuredContent.offloaded_resource_uri.startsWith("foura-mcp://payload/"));
    assert.equal(result.structuredContent.organic_results, undefined);
  });
});
