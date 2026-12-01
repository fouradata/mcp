import { test } from "node:test";
import assert from "node:assert/strict";

const { withApiKey, withOAuthGrant, clientReadsResourceLinks, setStdioClient } = await import("../../dist/auth.js");
const { shouldOffload } = await import("../../dist/resources.js");

test("over HTTP, claude.ai and Claude Code are known to read resource links; other agents are not", async () => {
  const seen = async (ua) => withApiKey("k", async () => clientReadsResourceLinks(), ua);
  assert.equal(await seen("Claude-User"), true);
  assert.equal(await seen("claude-code/2.1.333 (sdk-cli)"), true);
  assert.equal(await seen("node"), false);
  assert.equal(await seen("Cursor/1.7"), false);
  assert.equal(await seen(undefined), false);
  assert.equal(await withOAuthGrant("k", ["read"], async () => clientReadsResourceLinks(), "Claude-User"), true);
});

test("over stdio, the client named at initialize decides", () => {
  setStdioClient("claude-code");
  assert.equal(clientReadsResourceLinks(), true);
  setStdioClient("Anthropic/ClaudeAI");
  assert.equal(clientReadsResourceLinks(), true);
  setStdioClient("gemini-cli-mcp-client");
  assert.equal(clientReadsResourceLinks(), false);
  setStdioClient(undefined);
  assert.equal(clientReadsResourceLinks(), false);
});

test("the default offloads only for a link reader; the caller's choice always wins", () => {
  assert.equal(shouldOffload(undefined, 150_000, false), false);
  assert.equal(shouldOffload(undefined, 150_000, true), true);
  assert.equal(shouldOffload(undefined, 39_999, true), false);
  assert.equal(shouldOffload(true, 20_000, false), true);
  assert.equal(shouldOffload(false, 10_000_000, true), false);
});
