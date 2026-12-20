import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { buildPackages, PACKAGES } from "../../scripts/build-plugin-packages.mjs";

const REPO = path.resolve(fileURLToPath(import.meta.url), "../../..");
const read = (file) => readFileSync(path.join(REPO, file));
const json = (file) => JSON.parse(read(file).toString("utf8"));

const CLAUDE = "plugins/foura";
const OPENAI = "plugins/foura-openai";
const MCP_URL = "https://mcp.foura.ai/mcp";
const AGENT_PLUGINS_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
const AGENT_PLUGINS_MCP_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";
const OPENAI_CATEGORIES = [
  "Productivity", "Creativity", "Developer Tools", "Business & Operations", "Data & Analytics", "Communication",
  "Education & Research", "Security", "Finance", "Healthcare", "Travel", "Entertainment", "Other",
];

function png(file) {
  const bytes = read(file);
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG", `${file} is a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes: bytes.length };
}

function luminance(hex) {
  const channel = (value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function unzip(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buffer.readUInt16LE(end + 10);
  let cursor = buffer.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < count; i += 1) {
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    const size = buffer.readUInt32LE(cursor + 20);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    files.set(name, inflateRawSync(buffer.subarray(start, start + size)));
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

describe("Claude plugin package", () => {
  const manifest = json(`${CLAUDE}/.claude-plugin/plugin.json`);

  test("has only the keys Claude's marketplace sync reads, so adding the marketplace shows no warning", () => {
    const synced = ["name", "displayName", "version", "description", "author", "homepage", "repository", "license", "keywords"];
    assert.deepEqual(Object.keys(manifest).filter((key) => !synced.includes(key)), []);
    assert.match(manifest.homepage, /^https:\/\/foura\.ai\//);
  });

  test("keeps its icon where Anthropic's directory looks for it: a square PNG it accepts", () => {
    assert.deepEqual(read(`${CLAUDE}/.claude-plugin/icon.png`), read(`${CLAUDE}/assets/logo.png`));
    const icon = png(`${CLAUDE}/.claude-plugin/icon.png`);
    assert.equal(icon.width, icon.height);
    assert.ok(icon.width >= 512 && icon.width <= 2048, `icon is ${icon.width}px`);
    assert.ok(icon.bytes < 2 * 1024 * 1024);
  });

  test("links its privacy policy and full reference in its README", () => {
    const readme = read(`${CLAUDE}/README.md`).toString("utf8");
    assert.match(readme, /Privacy policy: https:\/\/foura\.ai\/privacy/);
    assert.match(readme, /https:\/\/foura\.ai\/docs\/mcp\/server/);
  });

  test("names its connector 4A in every plugin, the name Claude, Codex and Cursor show", () => {
    for (const file of [`${CLAUDE}/.mcp.json`, `${CLAUDE}/mcp.json`, `${OPENAI}/mcp.json`]) {
      assert.deepEqual(Object.keys(json(file).mcpServers), ["4A"], file);
    }
  });

  test("connects to the hosted server with sign-in only: no key, no header, no query", () => {
    assert.deepEqual(json(`${CLAUDE}/.mcp.json`), { mcpServers: { "4A": { type: "http", url: MCP_URL } } });
  });
});

describe("ChatGPT and Codex plugin package", () => {
  const manifest = json(`${OPENAI}/plugin.json`);
  const ui = manifest.extensions["com.openai"].interface;

  test("is an Agent Plugins 1.0.0 package with a stable lowercase name", () => {
    assert.equal(manifest.$schema, AGENT_PLUGINS_SCHEMA);
    assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(manifest.name.length <= 64);
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
    assert.ok(manifest.description.length <= 1024);
    assert.ok(manifest.keywords.length <= 25);
  });

  test("listing fields stay inside OpenAI's submission limits", () => {
    assert.equal(ui.displayName, "4A");
    assert.ok(ui.shortDescription.length <= 30, ui.shortDescription);
    assert.ok(ui.longDescription.length <= 4000);
    assert.ok(ui.developerName.length <= 80);
    assert.ok(OPENAI_CATEGORIES.includes(ui.category), ui.category);
    assert.ok(ui.capabilities.length <= 20 && ui.capabilities.every((c) => c.length <= 120));
    assert.ok(ui.defaultPrompt.length <= 3);
    for (const prompt of ui.defaultPrompt) {
      assert.ok(prompt.length <= 128, prompt);
      assert.doesNotMatch(prompt, /@/);
    }
    for (const key of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]) {
      assert.match(ui[key], /^https:\/\/foura\.ai\//, key);
      assert.ok(ui[key].length <= 1024);
    }
  });

  test("brand colours read against white and against ChatGPT's dark background", () => {
    assert.match(ui.brandColor, /^#[0-9a-f]{6}$/i);
    assert.match(ui.brandColorDark, /^#[0-9a-f]{6}$/i);
    assert.ok(contrast(ui.brandColor, "#ffffff") >= 2);
    assert.ok(contrast(ui.brandColorDark, "#212121") >= 2);
  });

  test("logo and composer icon are ./ paths to square PNGs inside the package", () => {
    for (const key of ["logo", "composerIcon"]) {
      assert.match(ui[key], /^\.\/assets\//, key);
      const icon = png(path.join(OPENAI, ui[key]));
      assert.equal(icon.width, icon.height, key);
      assert.ok(icon.width >= 48 && icon.width <= 4096, key);
      assert.ok(icon.bytes <= 5 * 1024 * 1024, key);
    }
  });

  test("names the product without MCP, Plugin, prices or trials", () => {
    const text = [ui.displayName, ui.shortDescription, ui.longDescription, ...ui.defaultPrompt, ...ui.capabilities].join(" ");
    assert.doesNotMatch(`${ui.displayName} ${ui.shortDescription}`, /\b(MCP|Plugin)\b/i);
    assert.doesNotMatch(text, /\b(trials?|discounts?|pricing|subscriptions?|subscribe|upgrades?|promos?|promotions?)\b/i);
  });

  test("declares one remote server with OAuth through client metadata documents", () => {
    const mcp = json(`${OPENAI}/mcp.json`);
    assert.equal(mcp.$schema, AGENT_PLUGINS_MCP_SCHEMA);
    assert.deepEqual(Object.keys(mcp.mcpServers), ["4A"]);
    const server = mcp.mcpServers["4A"];
    assert.equal(server.type, "streamable-http");
    assert.equal(server.url, MCP_URL);
    assert.equal(server.headers, undefined);
    assert.deepEqual(server.extensions["com.openai"].auth, {
      type: "oauth",
      authorizationUrl: "https://foura.ai/oauth/auth",
      tokenUrl: "https://foura.ai/oauth/token",
      client: { mode: "cimd" },
    });
  });

  test("carries the same skill and logo as the Claude plugin", () => {
    assert.deepEqual(read(`${OPENAI}/skills/web-data/SKILL.md`), read(`${CLAUDE}/skills/web-data/SKILL.md`));
    assert.deepEqual(read(`${OPENAI}/assets/logo.png`), read(`${CLAUDE}/assets/logo.png`));
    assert.deepEqual(read(`${OPENAI}/assets/icon.png`), read(`${CLAUDE}/assets/logo.png`));
  });

  test("is listed by the repo marketplace that Codex and workspace import read first", () => {
    const market = json(".agents/plugins/marketplace.json");
    assert.equal(market.name, "fouradata");
    assert.equal(market.interface.displayName, "4A");
    assert.equal(market.plugins.length, 1);
    const [entry] = market.plugins;
    assert.equal(entry.name, manifest.name);
    assert.deepEqual(entry.source, { source: "local", path: `./${OPENAI}` });
    assert.deepEqual(entry.policy, { installation: "AVAILABLE", authentication: "ON_INSTALL" });
    assert.equal(entry.category, ui.category);
    assert.ok(existsSync(path.join(REPO, OPENAI, "plugin.json")));
  });
});

describe("release packages", () => {
  test("the release script builds both packages and attaches them before it publishes the release", () => {
    const script = read("scripts/publish-github-release.mjs").toString("utf8");
    assert.match(script, /import \{ buildPackages \} from "\.\/build-plugin-packages\.mjs"/);
    assert.match(script, /buildPackages\(outDir\)/);
    const workflow = read(".github/workflows/publish.yml").toString("utf8");
    assert.doesNotMatch(workflow, /gh release upload/, "a published release is immutable: nothing may attach files after it");
  });

  test("build the same bytes twice, and each zip holds exactly the plugin files", () => {
    const first = mkdtempSync(path.join(tmpdir(), "foura-plugins-"));
    const second = mkdtempSync(path.join(tmpdir(), "foura-plugins-"));
    try {
      const a = buildPackages(first, REPO);
      const b = buildPackages(second, REPO);
      for (let i = 0; i < PACKAGES.length; i += 1) {
        assert.deepEqual(readFileSync(a[i].file), readFileSync(b[i].file), PACKAGES[i].file);
        const files = unzip(readFileSync(a[i].file));
        for (const [name, data] of files) {
          assert.deepEqual(data, read(path.join(PACKAGES[i].root, name)), name);
        }
        assert.ok(statSync(a[i].file).size > 0);
      }
      const claude = unzip(readFileSync(a[0].file));
      assert.ok(claude.has(".claude-plugin/plugin.json") && claude.has(".claude-plugin/icon.png") && claude.has(".mcp.json") && claude.has("skills/web-data/SKILL.md"));
      assert.ok(!claude.has("mcp.json") && ![...claude.keys()].some((name) => name.startsWith(".cursor-plugin/")));
      const openai = unzip(readFileSync(a[1].file));
      assert.ok(openai.has("plugin.json") && openai.has("mcp.json") && openai.has("skills/web-data/SKILL.md"));
      assert.ok(openai.has("assets/logo.png") && openai.has("assets/icon.png"));
    } finally {
      rmSync(first, { recursive: true, force: true });
      rmSync(second, { recursive: true, force: true });
    }
  });
});
