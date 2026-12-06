import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020.js";
import { createServer } from "node:http";
import { spawnLocalServer } from "../helpers/stdio-client.mjs";
import { getTextContent } from "../helpers/assertions.mjs";

const COOKIE = {
  name: "AEC", value: "v", domain: ".example.com", path: "/", expires: 1796000000.5, size: 3, httpOnly: true, secure: true,
  session: false, sameSite: "Lax", priority: "Medium", sourceScheme: "Secure", sourcePort: 443,
  partitionKey: { topLevelSite: "https://example.com", hasCrossSiteAncestor: false }, partitionKeyOpaque: false,
};
const JAR_COOKIE = { name: "AUTH_TOKEN", value: "t" };
const DEFENSE = { vendor: "cloudflare", solved: true, retry: "refusal-cookies", present: ["cloudflare"], cookie: "cf=1", ms: 1200, hashes: 3, complexity: 4, answers: 1 };
const RECAPTCHA = { variant: "baseline", outcome: "passed", ms: 4100, captchas: [{ outcome: "accepted", ms: 4000, presses: 3, audio_rounds: 0, more_asked: 0, os_presses: 3 }] };
const META = { rung: "fail", solved: false, attempts: 4, credits: 6, attemptsByEngine: { single: 2, proxy: 1, browser: 1 }, browserRequests: 1, exitClass: "standard" };
const AUTO_REPORT = { total: 4, noResponse: 1, defense: 2, contentRejected: 0, statusRejected: 1, other: 0, vendors: ["cloudflare"], summary: "2 of 4 met a bot check" };
const REQUEST_ECHO = {
  request: {
    url: "https://example.com/", method: "GET", headers: [["Accept", "text/html"]], data: null, timeout_ms: 30000, connect_timeout_ms: 5000,
    accept_timeout_ms: 5000, server_response_timeout_ms: 5000, dns_cache_timeout_sec: 60, followRedirects: 5, tryJsonData: false,
    returnBuffer: false, chromeHeaders: true, unblocker: true, browser: "chrome", os: "windows", version: "146", profile: "chrome-windows",
    validate: { status: { accept: [200] }, headers: { accept: { "content-type": "text/html" } }, data: { fail: ["captcha"] } },
  },
  maxTries: 5, timeout_ms: 60000, exitCountries: ["DE"], exitClass: "standard", exitState: "bavaria", exitCity: "munich",
  exitAsn: "3320", exitOs: "windows", exitLifetimeMin: 30, ignoreProxies: ["4DZ3VE"],
};
const ROW = {
  position: 11, page_position: 1, title: "A result", link: null, redirect_link: "https://www.google.com/url?q=x", displayed_link: null,
  source: null, snippet: null, date: null, missing_terms: ["competitors"], in_scope: null,
};
const SOURCE = { source: "Example", title: null, snippet: null, link: "https://example.com/a", redirect_link: null, cited: true };
const CITATION = { source: "Example", link: null, redirect_link: "https://www.google.com/url?q=y", more_sources: 2, sources: [SOURCE], sources_complete: true };
const SERP_FULL = {
  status: 200,
  search_parameters: {
    q: "coffee", country: "us", language: "en", page: 2, filter: 1, boost: 2, freshness: "week", verbatim: true, surface: "web",
    ai_overview: false, exitState: "california", exitCity: "la", exitAsn: "7922", exitOs: "mac", tbs: "li:1", udm: "14", google_q: "coffee after:2026-11-27",
  },
  search_metadata: { id: "serp-1", took_ms: 9100, session: "reused", attempts: 2, credits: 0, google_url: "https://www.google.com/search?q=coffee" },
  search_information: {
    organic_results_state: "results", next_page: null, google_has_next: false, end_reason: "no_next_link", omitted_similar_results: true,
    organic_results_tab: "web", links_unresolved: 1, ai_overview_state: "present", query_rewritten: true, answered_query: "coffe",
    site_scope: { sites: ["example.com"], in_scope: 3, out_of_scope: 1, unknown: 1, retried_on_fresh_session: false },
  },
  ai_overview: {
    text_blocks: [
      { type: "paragraph", text: "Coffee is", citations: [CITATION] },
      { type: "list", items: ["one", "two"], item_citations: [[CITATION], []] },
    ],
    sources: [SOURCE], product_cards: [{ source: "Shop", title: null, snippet: "s" }], citations_complete: false, truncated: false,
    loaded: "async", links_unresolved: 0,
  },
  organic_results: [ROW],
  rewritten_query_results: [ROW],
  ads: [{
    position: 1, block: "top", title: "Ad", link: null, displayed_link: null, domain: null, advertiser: null, description: null,
    sitelinks: [{ title: "More", link: null, description: null }],
  }],
  shopping_ads: [{ position: 1, price: null, merchant: null, domain: null }],
  related_searches: ["coffee beans"],
  people_also_ask: ["Is coffee good?"],
  local_results: [{ position: 1, title: "Cafe", rating: null, reviews: null, place_id: null, details: ["Open"] }],
  knowledge_graph: { title: "Coffee", subtitle: null, description: null, attributes: [{ key: "origin", label: null, value: "Ethiopia" }] },
  top_stories: [{ position: 1, title: "News", source: null, link: null, redirect_link: null, published_at: null }],
  html: "<html></html>",
  ai_overview_html: "<div></div>",
};
const SERP_NO_KG = { ...SERP_FULL, knowledge_graph: null };
const SERP_FAILED = {
  status: 429, error: "Google refused the search. Try again.", code: "plan_limit_serp",
  search_parameters: SERP_FULL.search_parameters, search_metadata: SERP_FULL.search_metadata,
};

const PLAN = {
  error: "Rate limit reached: 61 requests in the last minute, your plan allows 60.", reason: "plan_limit_rate", documentation: "https://foura.ai/prices",
  limit_per_minute: 60, current_rate: 61, refused_last_minute: 3, cooldown: true, retry_after_seconds: 7,
};
const PLAN_FULL = {
  error: "x", reason: "plan_limit_credits", documentation: "https://foura.ai/prices", used: 100, allowance: 100, retry_after_seconds: 60, resets_at: "2026-12-31T00:00:00.000Z",
  limit: 5, in_flight: 5, limit_per_minute: 60, current_rate: 61, refused_last_minute: 1, cooldown: false, limit_per_day: 10, used_today: null, hard_stop: 500,
  used_bytes: 1, limit_bytes: 2,
};
const CAPACITY = { error: "Service at capacity", status: 503, service: "api", retryAfter: 2, current: { concurrency: 9, rpm: 100 }, limits: { maxConcurrency: 8, maxRpm: 600 } };
const BACKEND = { error: "Backend service unavailable", backend_status: 500, detail: "oops" };
const UPSTREAM = { error: "Upstream unavailable", details: "socket hang up" };
const TOOLS = ["foura_single", "foura_proxy", "foura_browser", "foura_auto", "foura_serp", "foura_send"];
const REFUSALS = Object.fromEntries(TOOLS.flatMap((tool) => [
  [`${tool} refused by the plan`, [tool, PLAN, 429]],
  [`${tool} refused by the plan, every field`, [tool, PLAN_FULL, 403]],
  [`${tool} refused at capacity`, [tool, CAPACITY, 503]],
  [`${tool} when the backend fails`, [tool, BACKEND, 503]],
  [`${tool} when the upstream is gone`, [tool, UPSTREAM, 502]],
]));

const SCENARIOS = {
  ...REFUSALS,
  "auto passes on the plan's refusal": ["foura_auto", { ...PLAN, status: 429, attemptReport: AUTO_REPORT, meta: META }],
  "auto passes on a service error": ["foura_auto", { ...UPSTREAM, status: 502, meta: META }],
  "auto failed": ["foura_auto", { status: 403, error: "The target refused every attempt", attempts: 4, attemptReport: AUTO_REPORT, meta: META }],
  "auto refused before running": ["foura_auto", { status: 400, error: "private address" }],
  "auto session": ["foura_auto", {
    status: 200, data: "<html><body>ok</body></html>", headers: [{ result: { version: "HTTP/2", code: 200, reason: "OK" }, "content-type": "text/html", "Set-Cookie": ["a=1"] }],
    meta: { ...META, rung: "browser", solved: true }, session: { proxy: "4DZ3VE", cookies: [COOKIE, JAR_COOKIE], userAgent: "Mozilla/5.0" },
  }],
  "auto passes on a rotation's refusal": ["foura_auto", {
    error: "Request failed: too many tries", code: "no_eligible_proxy", details: { exitCountries: ["DE"] }, request: REQUEST_ECHO, total: 12.5,
    status: 503, attemptReport: AUTO_REPORT, meta: META,
  }],
  "auto passes on a browser's refusal": ["foura_auto", {
    error: "No available browser slot", userAgent: "Mozilla/5.0", headers: { "content-type": "text/html" }, cookies: [COOKIE], body: [1, 2],
    defenseSolved: false, defenses: { present: [], cleared: [] }, proxy: "4DZ3VE", recaptcha: RECAPTCHA, status: 503, meta: META,
  }],
  "auto passes on a fetch's refusal": ["foura_auto", {
    error: "rate limit", data: "x", headers: [{ "content-type": "text/plain" }], total_time: null, proxy: "4DZ3VE", defense: DEFENSE,
    status: 429, meta: META,
  }],
  "browser cookies and a JSON array": ["foura_browser", {
    status: 200, headers: { "content-type": "application/json" }, body: [{ id: 1 }], cookies: [COOKIE], userAgent: "Mozilla/5.0",
    defenses: { present: ["cloudflare"], cleared: ["cloudflare"] }, defenseSolved: true, proxy: "4DZ3VE", recaptcha: RECAPTCHA,
  }],
  "proxy failed": ["foura_proxy", {
    error: "No eligible proxy", code: "no_eligible_proxy", details: { exitCountries: ["DE"] }, request: REQUEST_ECHO, total: 3.2,
    attemptReport: { ...AUTO_REPORT, profilesTried: ["default"] },
  }],
  "proxy refused without a scope": ["foura_proxy", { error: "No premium exit answered for this request", code: "no_eligible_proxy", request: REQUEST_ECHO, total: 0.1 }],
  "single defense": ["foura_single", {
    status: 200, headers: [{ result: { version: "HTTP/1.1", code: 200, reason: "OK" }, "content-type": "text/plain" }], data: "ok",
    total_time: 0.4, proxy: "4DZ3VE", defense: DEFENSE,
  }],
  "serp every block": ["foura_serp", SERP_FULL],
  "serp no knowledge graph": ["foura_serp", SERP_NO_KG],
  "serp failed": ["foura_serp", SERP_FAILED],
};

const ARGS = {
  foura_single: { url: "https://1.1.1.1/", format: "html" },
  foura_proxy: { request: { method: "GET", url: "https://1.1.1.1/" }, format: "html" },
  foura_browser: { url: "https://1.1.1.1/", format: "html" },
  foura_auto: { url: "https://1.1.1.1/", format: "html" },
  foura_serp: { q: "coffee" },
  foura_send: { method: "POST", url: "https://1.1.1.1/", body: "a=1", format: "html" },
};

const CONTENT = new Set(["data", "body", "request.request.data"]);

let mockServer;
let client;
let schemas;
let answer = {};
let httpStatus = 200;

before(async () => {
  mockServer = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    res.writeHead(httpStatus, { "content-type": "application/json", "x-foura-credits": "1", "x-foura-request-id": "req-strict-1" });
    res.end(JSON.stringify(answer));
  });
  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  client = await spawnLocalServer({ FOURA_API_KEY: "pk_live_test_strict", FOURA_API_BASE: `http://127.0.0.1:${mockServer.address().port}` });
  schemas = Object.fromEntries((await client.listTools()).map((t) => [t.name, t.outputSchema]));
});

after(async () => {
  await client?.close();
  await new Promise((resolve) => mockServer?.close(resolve));
});

function openPlaces(node, at, out) {
  if (!node || typeof node !== "object") return out;
  for (const key of ["anyOf", "oneOf"]) for (const n of node[key] ?? []) openPlaces(n, at, out);
  const constrained = ["type", "enum", "const", "anyOf", "oneOf", "not"].some((k) => k in node);
  if (!constrained && !CONTENT.has(at)) out.push(`${at || "(result)"} accepts any value`);
  if (node.properties) {
    const extra = node.additionalProperties;
    const typedMap = extra && typeof extra === "object" && Object.keys(extra).length > 0;
    if (extra !== false && !typedMap) out.push(`${at || "(result)"} accepts undeclared fields`);
    for (const [name, child] of Object.entries(node.properties)) openPlaces(child, at ? `${at}.${name}` : name, out);
  }
  if (node.items) openPlaces(node.items, at, out);
  return out;
}

describe("strict published results, at every depth", () => {
  test("no object in any output schema accepts an undeclared field, and only page content accepts any value", () => {
    for (const [tool, schema] of Object.entries(schemas)) {
      assert.deepEqual(openPlaces(schema, "", []), [], tool);
    }
  });

  const validators = [
    ["draft-07", new Ajv({ strict: false, validateFormats: false })],
    ["2020-12", new Ajv2020({ strict: false, validateFormats: false })],
  ];
  for (const [name, [tool, body, status]] of Object.entries(SCENARIOS)) {
    test(`${name}: a client that checks the result against the schema accepts it`, async () => {
      answer = body;
      httpStatus = status ?? 200;
      const result = await client.callTool(tool, ARGS[tool]);
      assert.ok(result.structuredContent, getTextContent(result));
      assert.notEqual(result.structuredContent.code, "output_validation_failed", getTextContent(result));
      for (const [dialect, ajv] of validators) {
        const schema = { ...schemas[tool] };
        delete schema.$schema;
        assert.ok(ajv.validate(schema, result.structuredContent), `${dialect}: ${JSON.stringify(ajv.errors)}`);
      }
    });
  }
});
