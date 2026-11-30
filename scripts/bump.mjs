#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const kind = process.argv[2];
if (!["patch", "minor", "major"].includes(kind)) {
  console.error("Usage: node scripts/bump.mjs <patch|minor|major>");
  process.exit(2);
}

const gitStatus = execSync("git status --porcelain", { cwd: ROOT, encoding: "utf8" }).trim();
if (gitStatus) {
  console.error("git tree is dirty - commit or stash first.\n" + gitStatus);
  process.exit(3);
}

const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
const lockPath = resolve(ROOT, "package-lock.json");
const lock = JSON.parse(readFileSync(lockPath, "utf8"));
const current = pkg.version;
console.log(`current version: ${current}`);

if (lock.version !== current || lock.packages?.[""]?.version !== current) {
  console.error(`package-lock.json versions must both equal package.json ${current}`);
  process.exit(4);
}

const ANCHORS = [
  { file: "package.json",         pattern: `"version": "${current}"`,       replacement: (v) => `"version": "${v}"` },
  { file: "src/http.ts",          pattern: `SERVER_VERSION = "${current}"`, replacement: (v) => `SERVER_VERSION = "${v}"` },
  { file: "src/server.ts",        pattern: `version: "${current}"`,         replacement: (v) => `version: "${v}"` },
  { file: "src/tools/single.ts",  pattern: `foura-mcp/${current} (single)`,  replacement: (v) => `foura-mcp/${v} (single)` },
  { file: "src/tools/proxy.ts",   pattern: `foura-mcp/${current} (proxy)`,   replacement: (v) => `foura-mcp/${v} (proxy)` },
  { file: "src/tools/browser.ts", pattern: `foura-mcp/${current} (browser)`, replacement: (v) => `foura-mcp/${v} (browser)` },
  { file: "src/tools/auto.ts",    pattern: `foura-mcp/${current} (auto)`,    replacement: (v) => `foura-mcp/${v} (auto)` },
  { file: "src/tools/serp.ts",    pattern: `foura-mcp/${current} (serp)`,    replacement: (v) => `foura-mcp/${v} (serp)` },
  { file: "src/tools/send.ts",    pattern: `foura-mcp/${current} (send)`,    replacement: (v) => `foura-mcp/${v} (send)` },
  { file: "server.json",          pattern: `"version": "${current}"`,        replacement: (v) => `"version": "${v}"`, all: true },
  { file: "gemini-extension.json", pattern: `"version": "${current}"`,       replacement: (v) => `"version": "${v}"` },
];

const missing = [];
for (const a of ANCHORS) {
  const text = readFileSync(resolve(ROOT, a.file), "utf8");
  if (!text.includes(a.pattern)) missing.push(a);
}
if (missing.length) {
  console.error(`\nVersion anchors out of sync - these files don't contain the expected "${current}" pattern:`);
  for (const a of missing) console.error(`  ${a.file}  expected:  ${a.pattern}`);
  console.error("\nFix by hand to match package.json, commit, then re-run bump.");
  process.exit(4);
}

const [maj, min, pat] = current.split(".").map(Number);
let next;
if (kind === "patch") next = `${maj}.${min}.${pat + 1}`;
if (kind === "minor") next = `${maj}.${min + 1}.0`;
if (kind === "major") next = `${maj + 1}.0.0`;
console.log(`bumping ${kind}: ${current} -> ${next}\n`);

for (const a of ANCHORS) {
  const path = resolve(ROOT, a.file);
  const text = readFileSync(path, "utf8");
  const next_text = a.all
    ? text.replaceAll(a.pattern, a.replacement(next))
    : text.replace(a.pattern, a.replacement(next));
  writeFileSync(path, next_text);
  console.log(`  [ok] ${a.file}`);
}

lock.version = next;
lock.packages[""].version = next;
writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
console.log("  [ok] package-lock.json");

let stale;
try {
  stale = execSync(
    `grep -rFln "${current}" src/ package.json server.json 2>/dev/null || true`,
    { cwd: ROOT, encoding: "utf8" },
  ).trim().split("\n").filter(Boolean);
} catch {
  stale = [];
}
if (stale.length) {
  console.log(`\nWARNING: Stale "${current}" references still in:`);
  for (const f of stale) console.log(`  ${f}`);
  console.log("  Inspect every match before preparing the release PR.");
}

console.log(`\nNext steps:`);
console.log(`  1. Add a [${next}] entry to CHANGELOG.md`);
console.log(`  2. npm run test:ci`);
console.log(`  3. Review every changed and untracked file explicitly`);
console.log(`  4. Open the protected public PR and wait for required CI`);
console.log(`  5. Preflight the exact squash-merged main SHA before tagging`);
console.log(`  6. Push v${next}; GitHub Actions publishes to npm with provenance`);
