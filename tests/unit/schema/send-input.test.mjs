import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { send, single } from "../../helpers/schemas.mjs";

const S = send.inputSchema;

describe("send inputSchema", () => {
  test("1. every write method OK with a body", () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      assert.equal(S.safeParse({ method: m, url: "https://example.com", data: { a: 1 } }).success, true, `refused ${m}`);
    }
  });

  test("2. the method is required", () => {
    assert.equal(S.safeParse({ url: "https://example.com", data: "x" }).success, false);
  });

  test("3. safe methods are refused (they belong to the read tools)", () => {
    for (const m of ["GET", "HEAD", "OPTIONS", "post"]) {
      assert.equal(S.safeParse({ method: m, url: "https://example.com" }).success, false, `accepted ${m}`);
    }
  });

  test("4. data string OK", () => {
    assert.equal(S.safeParse({ method: "POST", url: "https://example.com", data: "raw body" }).success, true);
  });

  test("5. data array fails (not string/object)", () => {
    assert.equal(S.safeParse({ method: "POST", url: "https://example.com", data: ["x"] }).success, false);
  });

  test("6. the options a write needs are offered, with foura_single's own wording", () => {
    for (const k of ["url", "headers", "unblocker", "browser", "proxy", "timeout_ms", "followRedirects", "tryJsonData", "offload_large"]) {
      assert.ok(k in send.inputSchema.shape, `foura_send lacks ${k}`);
      assert.equal(send.inputSchema.shape[k], single.inputSchema.shape[k], `${k} differs from foura_single`);
    }
  });

  test("7. a body without a url fails", () => {
    assert.equal(S.safeParse({ method: "POST", data: "x" }).success, false);
  });
});
