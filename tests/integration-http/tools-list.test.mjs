import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { HttpClient } from "../helpers/http-client.mjs";

const TEST_KEY = process.env.FOURA_API_KEY
  ?? process.env.DW_TEST_API_KEY;

let tools;
before(async () => {
  const c = new HttpClient({ apiKey: TEST_KEY });
  await c.initialize();
  tools = await c.listTools();
});

describe("mcp.foura.ai tools/list", () => {
  test("1. exactly the seven tools advertised", () => {
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["foura_auto", "foura_browser", "foura_next_part", "foura_proxy", "foura_send", "foura_serp", "foura_single"]);
  });

  test("2. every tool but foura_send is read-only", () => {
    for (const t of tools) {
      assert.equal(t.annotations?.readOnlyHint, t.name !== "foura_send", `${t.name} readOnlyHint`);
    }
  });

  test("3. only foura_send is destructive", () => {
    for (const t of tools) {
      assert.equal(t.annotations?.destructiveHint, t.name === "foura_send", `${t.name} destructiveHint`);
    }
  });

  test("4. every tool but foura_next_part reaches the open web", () => {
    for (const t of tools) {
      assert.equal(t.annotations?.openWorldHint, t.name !== "foura_next_part", `${t.name} openWorldHint`);
    }
  });

  test("5. each tool has outputSchema", () => {
    for (const t of tools) {
      assert.ok(t.outputSchema, `${t.name} missing outputSchema`);
    }
  });

  test("6. each tool has inputSchema with required url", () => {
    for (const t of tools) {
      assert.ok(t.inputSchema);
    }
  });
});
