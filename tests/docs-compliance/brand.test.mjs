import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { spawnLocalServer } from "../helpers/stdio-client.mjs";

const REPO = path.resolve(fileURLToPath(import.meta.url), "../../..");
const read = (file) => readFileSync(path.join(REPO, file), "utf8");

function sources(dir) {
  const files = [];
  for (const entry of readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sources(relative));
    else if (entry.name.endsWith(".ts")) files.push(relative);
  }
  return files;
}

const BRAND_FILES = [
  "README.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md", "DEVELOPMENT.md", "RELEASING.md", "SECURITY.md",
  "Dockerfile", "Dockerfile.stdio", ".env.example", "server.json", "package.json", "smithery.yaml", "glama.json",
  "gemini-extension.json", ".claude-plugin/marketplace.json", ".cursor-plugin/marketplace.json",
  "plugins/foura/README.md", "plugins/foura/skills/web-data/SKILL.md",
  "plugins/foura/.claude-plugin/plugin.json", "plugins/foura/.cursor-plugin/plugin.json",
  ".agents/plugins/marketplace.json", "plugins/foura-openai/plugin.json", "plugins/foura-openai/skills/web-data/SKILL.md",
  ...sources("src"),
];

const HINTED = [
  "README.md", "AGENTS.md", "CLAUDE.md", "plugins/foura/README.md", "plugins/foura/skills/web-data/SKILL.md",
  "Dockerfile.stdio", ".claude-plugin/marketplace.json", ".cursor-plugin/marketplace.json",
  "plugins/foura/.claude-plugin/plugin.json", "plugins/foura/.cursor-plugin/plugin.json", "src/server.ts",
  "plugins/foura-openai/plugin.json", "plugins/foura-openai/skills/web-data/SKILL.md",
];

let client;
let texts;

before(async () => {
  client = await spawnLocalServer({
    FOURA_API_KEY: "pk_live_brand_check",
    FOURA_API_BASE: "http://127.0.0.1:9/api",
  });
  const tools = await client.listTools();
  const { LLMS_TXT } = await import(pathToFileURL(path.join(REPO, "dist/landing.js")).href);
  texts = Object.fromEntries(BRAND_FILES.map((file) => [file, read(file)]));
  texts["tools/list"] = JSON.stringify(tools);
  texts["hosted /llms.txt"] = LLMS_TXT;
});

after(async () => {
  await client?.close();
});

describe("the brand is 4A, with FourA only as its reading hint", () => {
  test("FourA appears only inside the hint 4A (FourA", () => {
    const bare = [];
    for (const [file, text] of Object.entries(texts)) {
      for (const m of text.matchAll(/(?<!4A \()FourA/g)) {
        bare.push(`${file}: ...${text.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\n/g, " ")}...`);
      }
    }
    assert.deepEqual(bare, []);
  });

  test("every text a listing or a reader starts from carries the hint once", () => {
    const missing = [...HINTED, "hosted /llms.txt"].filter((file) => !texts[file].includes("4A (FourA"));
    assert.deepEqual(missing, []);
  });

  test("the brand is written with a Latin A", () => {
    const cyrillic = [...Object.entries(texts), ["CHANGELOG.md", read("CHANGELOG.md")]]
      .filter(([, text]) => /4А/.test(text))
      .map(([file]) => file);
    assert.deepEqual(cyrillic, []);
  });

  test("the name a client or a registry shows is 4A", () => {
    assert.equal(JSON.parse(texts["server.json"]).title, "4A");
    assert.match(texts["src/server.ts"], /title: "4A",/);
    assert.equal(JSON.parse(texts["plugins/foura/.claude-plugin/plugin.json"]).displayName, "4A");
  });

  test("contract names keep foura", () => {
    assert.equal(JSON.parse(texts["package.json"]).name, "@fouradata/mcp");
    assert.equal(JSON.parse(texts["server.json"]).name, "ai.foura/mcp");
    const names = JSON.parse(texts["tools/list"]).map((t) => t.name);
    assert.ok(names.length > 0 && names.every((n) => n.startsWith("foura_")), names.join(", "));
  });
});
