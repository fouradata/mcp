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

function enqueue(body, { status = 200, headers = {} } = {}) {
  responses.push({ body, status, headers });
}

before(async () => {
  payloadDir = await mkdtemp(path.join(tmpdir(), "foura-mcp-api-signals-"));
  mockServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    requests.push({ method: req.method, url: req.url, body: JSON.parse(raw) });
    const next = responses.shift();
    if (!next) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unexpected mock request" }));
      return;
    }
    res.writeHead(next.status, { "content-type": "application/json", ...next.headers });
    res.end(JSON.stringify(next.body));
  });
  await new Promise((resolve, reject) => {
    mockServer.once("error", reject);
    mockServer.listen(0, "127.0.0.1", resolve);
  });
  client = await spawnLocalServer({
    FOURA_API_KEY: "pk_live_test_dummy",
    FOURA_API_BASE: `http://127.0.0.1:${mockServer.address().port}`,
    FOURA_MCP_PAYLOADS_DIR: payloadDir,
  });
});

after(async () => {
  await client?.close();
  await new Promise((resolve) => mockServer?.close(resolve));
  await rm(payloadDir, { recursive: true, force: true });
});

const target = { method: "GET", url: "https://1.1.1.1/" };

describe("tools/list publishes the extended API contract", () => {
  test("every tool declares the two header-borne fields and the plan-limit code family", async () => {
    const tools = await client.listTools();
    for (const name of ["foura_single", "foura_proxy", "foura_browser", "foura_auto"]) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, `${name} is missing`);
      assert.equal(tool.outputSchema?.properties?.credits?.type, "number", `${name}.credits`);
      assert.equal(tool.outputSchema?.properties?.request_id?.type, "string", `${name}.request_id`);
      assert.match(
        tool.outputSchema?.properties?.code?.description ?? "",
        /plan_limit_/,
        `${name}.code must name the plan-limit family`,
      );
    }
  });

  test("foura_proxy declares exitClass in both directions, plus profile and attemptReport", async () => {
    const tools = await client.listTools();
    const proxy = tools.find((t) => t.name === "foura_proxy");
    assert.deepEqual(proxy.inputSchema?.properties?.exitClass?.enum, ["standard", "premium"]);
    assert.match(proxy.inputSchema?.properties?.exitClass?.description ?? "", /allowance, not an instruction/i);
    assert.deepEqual(proxy.outputSchema?.properties?.exitClass?.enum, ["standard", "premium"]);
    assert.equal(proxy.outputSchema?.properties?.profile?.type, "string");
    const report = proxy.outputSchema?.properties?.attemptReport;
    assert.ok(report, "attemptReport is missing from the output schema");
    for (const field of [
      "total", "noResponse", "defense", "contentRejected",
      "statusRejected", "other", "vendors", "profilesTried", "summary",
    ]) {
      assert.ok(report.properties?.[field], `attemptReport.${field} is missing`);
    }
  });

  test("the two tools that can replay a premium exit report the class back", async () => {
    const tools = await client.listTools();
    for (const name of ["foura_single", "foura_browser"]) {
      const tool = tools.find((t) => t.name === name);
      assert.deepEqual(tool.outputSchema?.properties?.exitClass?.enum, ["standard", "premium"]);
    }
  });
});

describe("foura_proxy carries the rotation's own answers", () => {
  test("exitClass rides the existing upstream request, and the response says what served", async () => {
    enqueue(
      { status: 200, data: "ok", proxy: "A1B2C3", exitClass: "premium", total: 0.4 },
      { headers: { "x-foura-credits": "10", "x-foura-request-id": "req-premium-1" } },
    );
    const before = requests.length;
    const result = await client.callTool("foura_proxy", { exitClass: "premium", request: target });

    assert.notEqual(result.isError, true);
    assert.equal(requests.length, before + 1, "the field must not cost a second upstream call");
    assert.equal(requests.at(-1).body.exitClass, "premium");
    assert.equal(result.structuredContent.exitClass, "premium");
    assert.equal(result.structuredContent.credits, 10);
    assert.equal(result.structuredContent.request_id, "req-premium-1");
    assert.match(getTextContent(result), /premium/);
  });

  test("the standard pool answering a premium request is a success, not an error", async () => {
    enqueue({ status: 200, data: "ok", proxy: "A1B2C3", exitClass: "standard", total: 0.2 });
    const result = await client.callTool("foura_proxy", { exitClass: "premium", request: target });

    assert.notEqual(result.isError, true);
    assert.equal(result.structuredContent.exitClass, "standard");
  });

  test("a profile the rotation chose survives to the client", async () => {
    enqueue({ status: 200, data: "ok", proxy: "A1B2C3", profile: "firefox", total: 0.3 });
    const result = await client.callTool("foura_proxy", { request: target });

    assert.equal(result.structuredContent.profile, "firefox");
  });

  test("a failed rotation returns the attempt report instead of one flat sentence", async () => {
    enqueue({
      error: "Download maxTry limit reached",
      request: { request: target },
      total: 34.8,
      attemptReport: {
        total: 25,
        noResponse: 0,
        defense: 0,
        contentRejected: 25,
        statusRejected: 0,
        other: 0,
        vendors: [],
        profilesTried: ["default"],
        summary: "25 attempt(s): 25 returned HTTP 200 with no defense present and were rejected only by your validate.data",
      },
    });
    const result = await client.callTool("foura_proxy", { request: target });

    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.attemptReport.total, 25);
    assert.equal(result.structuredContent.attemptReport.contentRejected, 25);
    assert.deepEqual(result.structuredContent.attemptReport.profilesTried, ["default"]);
    assert.match(result.structuredContent.attemptReport.summary, /validate\.data/);
  });

  test("an unknown exit class is refused before an upstream request is made", async () => {
    const before = requests.length;
    const result = await client.callTool("foura_proxy", { exitClass: "gold", request: target });

    assert.equal(result.isError, true);
    assert.equal(requests.length, before);
  });

  test("a request that names no class sends none and reads none back", async () => {
    enqueue({ status: 200, data: "ok", proxy: "A1B2C3", total: 0.2 });
    const result = await client.callTool("foura_proxy", { request: target });

    assert.equal(Object.hasOwn(requests.at(-1).body, "exitClass"), false);
    assert.equal(Object.hasOwn(result.structuredContent, "exitClass"), false);
  });
});

describe("the headers every route sets", () => {
  test("foura_single reports credits, the request id, and a premium replay", async () => {
    enqueue(
      { status: 200, data: "ok", total_time: 0.4 },
      {
        headers: {
          "x-foura-credits": "2",
          "x-foura-request-id": "req-single-1",
          "x-foura-exit-class": "premium",
        },
      },
    );
    const result = await client.callTool("foura_single", { ...target });

    assert.notEqual(result.isError, true);
    assert.equal(result.structuredContent.credits, 2);
    assert.equal(result.structuredContent.request_id, "req-single-1");
    assert.equal(result.structuredContent.exitClass, "premium");
  });

  test("credits are reported on a failure too, because the work was done", async () => {
    enqueue(
      { error: "Download failed", status: 0 },
      { headers: { "x-foura-credits": "5", "x-foura-request-id": "req-single-2" } },
    );
    const result = await client.callTool("foura_single", { ...target });

    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.credits, 5);
    assert.equal(result.structuredContent.request_id, "req-single-2");
  });

  test("a response without the headers keeps its old shape exactly", async () => {
    enqueue({ status: 200, data: "ok", total_time: 0.1 });
    const result = await client.callTool("foura_single", { ...target });

    assert.equal(Object.hasOwn(result.structuredContent, "credits"), false);
    assert.equal(Object.hasOwn(result.structuredContent, "request_id"), false);
    assert.equal(Object.hasOwn(result.structuredContent, "exitClass"), false);
  });
});

describe("a refusal by the caller's own plan is not a refusal by the target", () => {
  test("403 plan_limit_premium keeps its reason instead of becoming forbidden", async () => {
    enqueue(
      {
        error: "Premium exits (the exitClass parameter) are not included in your plan (Free).",
        reason: "plan_limit_premium",
        documentation: "https://foura.ai/prices",
      },
      { status: 403, headers: { "x-foura-limit": "plan_limit_premium" } },
    );
    const result = await client.callTool("foura_proxy", { exitClass: "premium", request: target });

    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "plan_limit_premium");
  });

  test("429 plan_limit_credits carries the wait the API measured", async () => {
    enqueue(
      {
        error: "Monthly credits exhausted",
        reason: "plan_limit_credits",
        retry_after_seconds: 3600,
        resets_at: "2026-10-01T00:00:00.000Z",
      },
      { status: 429, headers: { "x-foura-limit": "plan_limit_credits", "retry-after": "3600" } },
    );
    const result = await client.callTool("foura_single", { ...target });

    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "plan_limit_credits");
    assert.equal(result.structuredContent.retryAfter, 3600);
    assert.match(getTextContent(result), /retry 3600s/);
  });

  test("the header alone is enough when the body shape changes", async () => {
    enqueue(
      { error: "Bandwidth allowance spent" },
      { status: 429, headers: { "x-foura-limit": "plan_limit_bandwidth" } },
    );
    const result = await client.callTool("foura_browser", { url: "https://1.1.1.1/" });

    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "plan_limit_bandwidth");
  });

  test("a refusal that is not a plan limit still classifies the old way", async () => {
    enqueue({ error: "Invalid API key" }, { status: 401 });
    const result = await client.callTool("foura_single", { ...target });

    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, "auth_failed");
  });
});

describe("foura_auto takes exitClass, as foura_proxy does", () => {
  test("tools/list declares it in both directions", async () => {
    const tools = await client.listTools();
    const auto = tools.find((t) => t.name === "foura_auto");
    assert.deepEqual(auto.inputSchema?.properties?.exitClass?.enum, ["standard", "premium"]);
    assert.match(auto.inputSchema?.properties?.exitClass?.description ?? "", /premium/);
    assert.deepEqual(auto.outputSchema?.properties?.exitClass?.enum, ["standard", "premium"]);
    assert.match(auto.description ?? "", /exitClass/);
  });

  test("the field rides the request, and the class that delivered comes back", async () => {
    enqueue(
      { status: 200, data: "ok", meta: { rung: "browser", solved: false, attempts: 3, credits: 17, exitClass: "premium" } },
      { headers: { "x-foura-credits": "17", "x-foura-exit-class": "premium" } },
    );
    const before = requests.length;
    const result = await client.callTool("foura_auto", { url: "https://1.1.1.1/", exitClass: "premium" });

    assert.notEqual(result.isError, true);
    assert.equal(requests.length, before + 1);
    assert.equal(requests.at(-1).body.exitClass, "premium");
    assert.equal(result.structuredContent.exitClass, "premium");
    assert.equal(result.structuredContent.meta.exitClass, "premium");
  });

  test("an unknown class is refused before any upstream call", async () => {
    const before = requests.length;
    const result = await client.callTool("foura_auto", { url: "https://1.1.1.1/", exitClass: "residential" });
    assert.equal(result.isError, true);
    assert.equal(requests.length, before);
  });
});

describe("descriptions point only at fields that exist", () => {
  const descriptionsOf = (node, out = []) => {
    if (!node || typeof node !== "object") return out;
    if (typeof node.description === "string") out.push(node.description);
    for (const value of Object.values(node)) if (value && typeof value === "object") descriptionsOf(value, out);
    return out;
  };
  const hasInput = (schema, dotted) => {
    let node = schema;
    for (const part of dotted.split(".")) {
      node = node?.properties?.[part];
      if (!node) return false;
    }
    return true;
  };

  test("every foura_<tool>.<field> named in tools/list is an input of that tool", async () => {
    const tools = await client.listTools();
    const inputs = new Map(tools.map((t) => [t.name, t.inputSchema]));
    const missing = [];
    let seen = 0;
    for (const tool of tools) {
      for (const text of [tool.description, ...descriptionsOf(tool.inputSchema), ...descriptionsOf(tool.outputSchema)]) {
        for (const [, name, field] of text.matchAll(/\b(foura_(?:single|proxy|browser|auto))\.(\w+(?:\.\w+)*)/g)) {
          seen++;
          if (!hasInput(inputs.get(name), field)) missing.push(`${tool.name}: ${name}.${field}`);
        }
      }
    }
    assert.ok(seen > 5, `only ${seen} field references found; the scan is not reading the descriptions`);
    assert.deepEqual(missing, []);
  });

  test("standard under a premium allowance is not an error, on auto as on proxy", async () => {
    const tools = await client.listTools();
    for (const name of ["foura_proxy", "foura_auto"]) {
      const tool = tools.find((t) => t.name === name);
      assert.match(tool.outputSchema?.properties?.exitClass?.description ?? "", /Neither is an error/, name);
    }
  });

  test("the rotation's profile is an id the caller can send back as profile", async () => {
    const tools = await client.listTools();
    const proxy = tools.find((t) => t.name === "foura_proxy");
    const single = tools.find((t) => t.name === "foura_single");
    assert.match(proxy.outputSchema?.properties?.profile?.description ?? "", /profile id/);
    assert.match(proxy.outputSchema?.properties?.profile?.description ?? "", /pass it as `profile`/);
    assert.ok(proxy.inputSchema?.properties?.request?.properties?.profile, "foura_proxy request.profile");
    assert.ok(single.inputSchema?.properties?.profile, "foura_single.profile");
  });

  test("a premium exit replayed by single or browser may come from auto too", async () => {
    const tools = await client.listTools();
    for (const name of ["foura_single", "foura_browser"]) {
      const tool = tools.find((t) => t.name === name);
      assert.match(tool.outputSchema?.properties?.exitClass?.description ?? "", /foura_proxy or foura_auto/, name);
    }
  });
});

describe("a failed call says what it spent in the text a client shows", () => {
  test("foura_auto names credits, attempts and the request id", async () => {
    enqueue(
      { status: 403, error: "No attempt delivered validated content", attempts: 39, meta: { attempts: 39, credits: 177 } },
      { headers: { "x-foura-credits": "177", "x-foura-request-id": "req-auto-1" } },
    );
    const result = await client.callTool("foura_auto", { url: "https://1.1.1.1/" });

    assert.equal(result.isError, true);
    assert.match(getTextContent(result), /could not deliver content \(status 403\): No attempt delivered validated content · 177cr · 39 attempts · request req-auto-1$/m);
    assert.equal(result.structuredContent.credits, 177);
  });

  test("foura_auto falls back to the body's credits when the header is absent", async () => {
    enqueue({ status: 0, error: "Budget exhausted", attempts: 1, meta: { attempts: 1, credits: 4 } });
    const result = await client.callTool("foura_auto", { url: "https://1.1.1.1/" });

    assert.match(getTextContent(result), /Budget exhausted · 4cr · 1 attempt$/m);
  });

  test("foura_proxy counts the attempts of its report", async () => {
    enqueue(
      { error: "Download maxTry limit reached", request: { request: target }, total: 12.1, attemptReport: { total: 25, summary: "25 attempt(s)" } },
      { headers: { "x-foura-credits": "30", "x-foura-request-id": "req-proxy-1" } },
    );
    const result = await client.callTool("foura_proxy", { request: target });

    assert.match(getTextContent(result), /all attempts failed: Download maxTry limit reached · 30cr · 25 attempts · request req-proxy-1$/m);
  });

  test("foura_single and foura_browser name credits and the request id", async () => {
    enqueue({ error: "Download failed", status: 0 }, { headers: { "x-foura-credits": "5", "x-foura-request-id": "req-single-3" } });
    const single = await client.callTool("foura_single", { ...target });
    assert.match(getTextContent(single), /upstream failure \(status 0\): Download failed · 5cr · request req-single-3$/m);

    enqueue({ error: "Navigation timeout", status: 0 }, { headers: { "x-foura-credits": "3", "x-foura-request-id": "req-browser-1" } });
    const browser = await client.callTool("foura_browser", { url: "https://1.1.1.1/" });
    assert.match(getTextContent(browser), /page failure \(status 0\): Navigation timeout · 3cr · request req-browser-1$/m);
  });

  test("a transport error carries the spend too", async () => {
    enqueue({ error: "Bad gateway" }, { status: 502, headers: { "x-foura-credits": "4", "x-foura-request-id": "req-auto-2" } });
    const result = await client.callTool("foura_auto", { url: "https://1.1.1.1/" });

    assert.match(getTextContent(result), /4A auto error 502: Bad gateway · 4cr · request req-auto-2$/m);
    assert.match(getTextContent(result), /\nCode: upstream_error\. Temporary: retry with backoff\.$/);
  });

  test("foura_auto that got the page but only validate.data rejected it says so instead of retry with backoff", async () => {
    const summary = "16 attempt(s): 1 got no answer from the site; 3 refused by the site (cloudflare); 12 returned the page with no defense present and were rejected only by your validate - the page was fetched, your rule did not match it";
    enqueue(
      { status: 200, error: "time budget exhausted before a path was found", attempts: 13, attemptReport: { total: 16, noResponse: 1, defense: 3, contentRejected: 12, statusRejected: 0, other: 0, vendors: ["cloudflare"], summary }, meta: { attempts: 13, credits: 116 } },
      { status: 502 },
    );
    const result = await client.callTool("foura_auto", { url: "https://1.1.1.1/", validate: { data: { accept: ["Promo products"] } } });
    const text = getTextContent(result);

    assert.equal(result.isError, true);
    assert.match(text, /\nCode: upstream_error\. The site sent its page 12 time\(s\) and only your validate\.data rejected it\. 16 attempt\(s\): .* your rule did not match it\. validate\.data is matched in the raw HTML, .* retry with one distinctive word, or without validate\.data\. The same call again will not pass\.$/);
    assert.doesNotMatch(text, /retry with backoff/);
    assert.equal(result.structuredContent.code, "upstream_error");
  });

  test("foura_proxy whose pages only validate.data rejected says so too", async () => {
    enqueue(
      { error: "Download maxTry limit reached", request: { request: target }, total: 9.4, attemptReport: { total: 5, noResponse: 0, defense: 0, contentRejected: 5, statusRejected: 0, other: 0, vendors: [], profilesTried: ["default"], summary: "5 attempt(s): 5 returned HTTP 200 that your validate.data rejected" } },
    );
    const result = await client.callTool("foura_proxy", { request: { ...target, validate: { data: { accept: ["Promo products"] } } } });

    assert.match(getTextContent(result), /\nCode: [a-z_]+\. The site sent its page 5 time\(s\) and only your validate\.data rejected it\. 5 attempt\(s\): 5 returned HTTP 200 that your validate\.data rejected\. validate\.data is matched in the raw HTML/);
  });

  test("a failed call with no page rejected by validate.data keeps its next step", async () => {
    enqueue(
      { status: 403, error: "time budget exhausted before a path was found", attempts: 6, attemptReport: { total: 6, noResponse: 0, defense: 6, contentRejected: 0, statusRejected: 0, other: 0, vendors: ["cloudflare"], summary: "6 attempt(s): 6 refused by the site (cloudflare)" }, meta: { attempts: 6, credits: 0 } },
      { status: 502 },
    );
    const result = await client.callTool("foura_auto", { url: "https://1.1.1.1/" });

    assert.match(getTextContent(result), /\nCode: upstream_error\. Temporary: retry with backoff\.$/);
  });

  test("a failure without the headers keeps its old text exactly", async () => {
    enqueue({ error: "Download failed", status: 0 });
    const result = await client.callTool("foura_single", { ...target });

    assert.equal(getTextContent(result), `4A single - upstream failure (status 0): Download failed\nCode: ${result.structuredContent.code}.`);
  });
});

describe("validate lists hold at least one value where the API requires it", () => {
  const empties = [
    { status: { accept: [] } },
    { status: { fail: [] } },
    { data: { accept: [] } },
    { data: { fail: [] } },
  ];

  test("foura_single and foura_proxy refuse an empty list before any upstream call", async () => {
    for (const validate of empties) {
      const before = requests.length;
      const single = await client.callTool("foura_single", { ...target, validate });
      assert.equal(single.isError, true, JSON.stringify(validate));
      const proxy = await client.callTool("foura_proxy", { request: { ...target, validate } });
      assert.equal(proxy.isError, true, JSON.stringify(validate));
      assert.equal(requests.length, before, JSON.stringify(validate));
    }
  });

  test("foura_auto still forwards an empty list, as the API accepts it there", async () => {
    enqueue({ status: 200, data: "ok", meta: { rung: "probe", attempts: 1, credits: 1 } });
    const result = await client.callTool("foura_auto", { url: "https://1.1.1.1/", validate: { status: { accept: [] } } });

    assert.notEqual(result.isError, true);
    assert.deepEqual(requests.at(-1).body.validate, { status: { accept: [] } });
  });
});
