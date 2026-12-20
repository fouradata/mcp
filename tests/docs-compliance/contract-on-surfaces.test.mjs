import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { spawnLocalServer } from "../helpers/stdio-client.mjs";

const REPO = path.resolve(fileURLToPath(import.meta.url), "../../..");
const read = (file) => readFileSync(path.join(REPO, file), "utf8");

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const PASSED_THROUGH_CODES = ["no_eligible_proxy"];

let client;
let tools;
let names;
let surfaces;

function toolNamesIn(text) {
  return new Set([...text.matchAll(/\bfoura_[a-z]+(?:_[a-z]+)*/g)].map((m) => m[0]));
}

function section(text, heading) {
  const start = text.indexOf(heading);
  assert.ok(start >= 0, `heading not found: ${heading}`);
  const level = heading.match(/^#+/)[0];
  const rest = text.slice(start + heading.length);
  const next = rest.search(new RegExp(`\\n${level} `));
  return next < 0 ? rest : rest.slice(0, next);
}

function sorted(values) {
  return [...values].sort();
}

function emittedServices() {
  const found = new Set();
  for (const file of readdirSync(path.join(REPO, "src/tools"))) {
    const source = read(`src/tools/${file}`);
    for (const m of source.matchAll(/service: "([a-z]+)"/g)) found.add(m[1]);
    for (const m of source.matchAll(/guardHandler\(\s*"([a-z]+)"/g)) found.add(m[1]);
  }
  return found;
}

function emittedCodes() {
  const found = new Set();
  for (const file of readdirSync(path.join(REPO, "src/tools"))) {
    const source = read(`src/tools/${file}`);
    for (const fn of source.matchAll(/function deriveCode\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)) {
      for (const m of fn[1].matchAll(/return "([a-z_]+)"/g)) found.add(m[1]);
    }
    for (const m of source.matchAll(/code:\s*(?:[^,\n]*\?\s*)?"([a-z_]+)"(?:\s*:\s*"([a-z_]+)")?/g)) {
      found.add(m[1]);
      if (m[2]) found.add(m[2]);
    }
  }
  return found;
}

function declaredPlanLimits() {
  const found = new Set();
  const definitions = JSON.stringify(tools);
  for (const m of definitions.matchAll(/plan_limit_([a-z]+(?:_[a-z]+)*)/g)) found.add(m[1]);
  for (const m of definitions.matchAll(/plan_limit_\* code is the caller's own 4A plan refusing \(([^)]*)\)/g)) {
    for (const name of m[1].split(",")) found.add(name.trim());
  }
  return found;
}

before(async () => {
  client = await spawnLocalServer({
    FOURA_API_KEY: "pk_live_contract_on_surfaces",
    FOURA_API_BASE: "http://127.0.0.1:9/api",
  });
  tools = await client.listTools();
  names = new Set(tools.map((t) => t.name));
  const { LLMS_TXT } = await import(pathToFileURL(path.join(REPO, "dist/landing.js")).href);
  surfaces = {
    "README.md": read("README.md"),
    "AGENTS.md": read("AGENTS.md"),
    "CLAUDE.md": read("CLAUDE.md"),
    "CONTRIBUTING.md": read("CONTRIBUTING.md"),
    "plugins/foura/README.md": read("plugins/foura/README.md"),
    "plugins/foura/skills/web-data/SKILL.md": read("plugins/foura/skills/web-data/SKILL.md"),
    "plugins/foura-openai/skills/web-data/SKILL.md": read("plugins/foura-openai/skills/web-data/SKILL.md"),
    "hosted /llms.txt": LLMS_TXT,
  };
});

after(async () => {
  await client?.close();
});

describe("public texts state the contract the server publishes", () => {
  test("the server registers tools to compare against", () => {
    assert.ok(names.size >= 7, `tools/list returned ${names.size} tools`);
  });

  test("no text names a tool the server does not register", () => {
    const ghosts = [];
    for (const [file, text] of Object.entries(surfaces)) {
      for (const name of toolNamesIn(text)) if (!names.has(name)) ghosts.push(`${file}: ${name}`);
    }
    assert.deepEqual(ghosts, []);
  });

  test("every tool count in the texts is the registered count", () => {
    const wrong = [];
    const re = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\s+(?:MCP\s+)?tools\b/gi;
    for (const [file, text] of Object.entries(surfaces)) {
      for (const m of text.matchAll(re)) {
        const word = m[1].toLowerCase();
        const value = /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS.indexOf(word);
        if (value !== names.size) wrong.push(`${file}: "${m[0]}"`);
      }
    }
    assert.deepEqual(wrong, [], `the server registers ${names.size} tools`);
  });

  test("every text that presents the tool set names every tool", () => {
    const missing = [];
    for (const file of ["README.md", "AGENTS.md", "CLAUDE.md", "plugins/foura/README.md", "plugins/foura/skills/web-data/SKILL.md", "plugins/foura-openai/skills/web-data/SKILL.md", "hosted /llms.txt"]) {
      const present = toolNamesIn(surfaces[file]);
      for (const name of names) if (!present.has(name)) missing.push(`${file}: ${name}`);
    }
    assert.deepEqual(missing, []);
  });

  test("README has one section per tool", () => {
    const headed = new Set([...surfaces["README.md"].matchAll(/^### `(foura_[a-z_]+)`/gm)].map((m) => m[1]));
    assert.deepEqual(sorted(headed), sorted(names));
  });

  test("the README quick start lists every tool that shows up", () => {
    const line = surfaces["README.md"].split("\n").find((l) => l.includes("show up in your tool list"));
    assert.ok(line, "the quick start line that lists the tools is gone");
    assert.deepEqual(sorted(toolNamesIn(line)), sorted(names));
  });

  test("AGENTS.md has one entry per tool", () => {
    const listed = new Set([...surfaces["AGENTS.md"].matchAll(/^- \*\*`(foura_[a-z_]+)`\*\*/gm)].map((m) => m[1]));
    assert.deepEqual(sorted(listed), sorted(names));
  });

  test("the hosted /llms.txt lists exactly the registered tools", () => {
    const tools = section(surfaces["hosted /llms.txt"], "## Tools");
    const listed = new Set([...tools.matchAll(/^- (foura_[a-z_]+):/gm)].map((m) => m[1]));
    assert.deepEqual(sorted(listed), sorted(names));
  });

  test("the server description is the same in server.json and in the server itself", () => {
    const registry = JSON.parse(read("server.json")).description;
    const m = read("src/server.ts").match(/description:\s*"([^"]+)"/);
    assert.ok(m, "description not found in src/server.ts");
    assert.equal(m[1], registry);
    assert.ok(registry.length <= 100, "the Official Registry allows 100 characters");
  });
});

describe("the error envelope the texts describe is the one the tools return", () => {
  test("every tool declares code and error", () => {
    const missing = [];
    for (const t of tools) {
      const props = t.outputSchema?.properties ?? {};
      for (const field of ["code", "error"]) if (!props[field]) missing.push(`${t.name}.${field}`);
    }
    assert.deepEqual(missing, []);
  });

  test("README names exactly the service values the tools send, each one declared", () => {
    const envelope = section(surfaces["README.md"], "## Error envelope");
    const line = envelope.split("\n").find((l) => l.trim().startsWith('"service":'));
    assert.ok(line, "the envelope block lost its service line");
    const documented = new Set([...line.slice(line.indexOf(":") + 1).matchAll(/"([a-z]+)"/g)].map((m) => m[1]));
    assert.deepEqual(sorted(documented), sorted(emittedServices()));
    const declared = new Set(tools.flatMap((t) => t.outputSchema?.properties?.service?.enum ?? []));
    for (const value of documented) assert.ok(declared.has(value), `service "${value}" is not in any outputSchema`);
  });

  test("a tool whose errors carry no service is named where the texts describe the envelope", () => {
    const without = tools.filter((t) => !t.outputSchema?.properties?.service).map((t) => t.name);
    const texts = {
      "README.md": section(surfaces["README.md"], "## Error envelope"),
      "AGENTS.md": section(surfaces["AGENTS.md"], "## Errors"),
    };
    const unnamed = [];
    for (const [file, text] of Object.entries(texts)) {
      for (const name of without) if (!text.includes(name)) unnamed.push(`${file}: ${name}`);
    }
    assert.deepEqual(unnamed, []);
  });

  test("the README code table lists every code a tool can return, and nothing else", () => {
    const lines = section(surfaces["README.md"], "## Error envelope").split("\n");
    const rows = new Set(lines
      .map((line, i) => ({ m: line.match(/^\| `([a-z_*]+)`/), header: /^\|\s*-{3}/.test(lines[i + 1] ?? "") }))
      .filter(({ m, header }) => m && !header)
      .map(({ m }) => m[1]));
    const emitted = emittedCodes();
    assert.ok(emitted.size >= 10, `only ${emitted.size} codes found in src/tools`);
    const missing = [...emitted, ...PASSED_THROUGH_CODES].filter((c) => !rows.has(c));
    const extra = [...rows].filter((c) => c !== "plan_limit_*" && !emitted.has(c) && !PASSED_THROUGH_CODES.includes(c));
    assert.deepEqual({ missing, extra }, { missing: [], extra: [] });
  });

  test("the README plan limits are the ones the tool definitions declare", () => {
    const envelope = section(surfaces["README.md"], "## Error envelope");
    const sentence = envelope.split("\n").find((l) => l.startsWith("A `plan_limit_` code names"));
    assert.ok(sentence, "the plan limit sentence is gone");
    const documented = new Set([...sentence.split(" It is ")[0].matchAll(/`([a-z_]+)`/g)].map((m) => m[1]).filter((v) => v !== "plan_limit_"));
    const declared = declaredPlanLimits();
    assert.ok(declared.size >= 7, `only ${declared.size} plan limits found in the tool definitions`);
    assert.deepEqual(sorted(documented), sorted(declared));
  });
});
