#!/usr/bin/env node

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildPackages } from "./build-plugin-packages.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const API_VERSION = "2022-11-28";
const REQUEST_TIMEOUT_MS = 30_000;

function requireValue(value, name) {
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractReleaseNotes(changelog, version) {
  const header = new RegExp(`^## \\[${escapeRegExp(version)}\\] - \\d{4}-\\d{2}-\\d{2}$`);
  const lines = changelog.split(/\r?\n/);
  const matches = lines.flatMap((line, index) => (header.test(line) ? [index] : []));

  if (matches.length !== 1) {
    throw new Error(`CHANGELOG.md must contain exactly one dated ${version} release header`);
  }

  const start = matches[0] + 1;
  const nextHeader = lines.findIndex((line, index) => index >= start && /^## \[/.test(line));
  const end = nextHeader === -1 ? lines.length : nextHeader;
  const notes = lines.slice(start, end).join("\n").trim();

  if (!notes) throw new Error(`CHANGELOG.md has no release notes for ${version}`);
  return notes;
}

function validateRepository(repository) {
  const parts = repository.split("/");
  if (parts.length !== 2 || parts.some((part) => !/^[A-Za-z0-9_.-]+$/.test(part))) {
    throw new Error("GITHUB_REPOSITORY must use the owner/repository format");
  }
  return parts.map(encodeURIComponent).join("/");
}

function assertRelease(release, expected) {
  const failures = [];
  if (release.tag_name !== expected.tag) failures.push("tag");
  if (release.name !== expected.tag) failures.push("name");
  if (release.target_commitish !== expected.sha) failures.push("target commit");
  if (release.body !== expected.body) failures.push("release notes");
  if (release.draft !== false) failures.push("draft state");
  if (release.prerelease !== false) failures.push("prerelease state");
  const attached = new Set((release.assets || []).map((asset) => asset.name));
  for (const asset of expected.assets) if (!attached.has(asset.name)) failures.push(`asset ${asset.name}`);
  if (failures.length > 0) {
    throw new Error(`GitHub release does not match the verified tag: ${failures.join(", ")}`);
  }
}

function assertDraft(release, expected) {
  const failures = [];
  if (release.tag_name !== expected.tag) failures.push("tag");
  if (release.target_commitish !== expected.sha) failures.push("target commit");
  if (release.draft !== true) failures.push("draft state");
  if (failures.length > 0) {
    throw new Error(`GitHub draft release does not match the verified tag: ${failures.join(", ")}`);
  }
}

async function readJson(response, action) {
  try {
    return await response.json();
  } catch {
    throw new Error(`GitHub returned an invalid response while ${action}`);
  }
}

export async function publishGitHubRelease({
  token,
  repository,
  sha,
  tag,
  version,
  changelog,
  assets = [],
  apiUrl = "https://api.github.com",
  fetchImpl = fetch,
}) {
  requireValue(token, "GITHUB_TOKEN");
  requireValue(repository, "GITHUB_REPOSITORY");
  requireValue(sha, "GITHUB_SHA");
  requireValue(tag, "release tag");
  requireValue(version, "package version");

  const expectedTag = `v${version}`;
  if (tag !== expectedTag) throw new Error(`tag ${tag} does not match ${expectedTag}`);

  const repositoryPath = validateRepository(repository);
  const body = extractReleaseNotes(changelog, version);
  const expected = { tag, sha, body, assets };
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "fouradata-mcp-release",
    "X-GitHub-Api-Version": API_VERSION,
  };
  const baseUrl = apiUrl.replace(/\/$/, "");
  const call = (url, init = {}) => fetchImpl(url, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

  const tagUrl = `${baseUrl}/repos/${repositoryPath}/releases/tags/${encodeURIComponent(tag)}`;
  const existingResponse = await call(tagUrl);

  if (existingResponse.status === 200) {
    const release = await readJson(existingResponse, "checking the existing release");
    assertRelease(release, expected);
    return { created: false, url: release.html_url };
  }
  if (existingResponse.status !== 404) {
    throw new Error(`GitHub release lookup returned HTTP ${existingResponse.status}`);
  }

  const listResponse = await call(`${baseUrl}/repos/${repositoryPath}/releases?per_page=30`);
  if (listResponse.status !== 200) {
    throw new Error(`GitHub release list returned HTTP ${listResponse.status}`);
  }
  const drafts = (await readJson(listResponse, "listing releases")).filter((r) => r.draft === true && r.tag_name === tag);
  if (drafts.length > 1) throw new Error(`more than one draft release exists for ${tag}`);

  let draft = drafts[0];
  let created = false;
  if (draft) {
    assertDraft(draft, expected);
  } else {
    const createResponse = await call(`${baseUrl}/repos/${repositoryPath}/releases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tag_name: tag,
        target_commitish: sha,
        name: tag,
        body,
        draft: true,
        prerelease: false,
        generate_release_notes: false,
      }),
    });
    if (createResponse.status !== 201) {
      throw new Error(`GitHub draft release creation returned HTTP ${createResponse.status}`);
    }
    draft = await readJson(createResponse, "creating the draft release");
    assertDraft(draft, expected);
    created = true;
  }

  const uploadBase = String(draft.upload_url || "").replace(/\{[^}]*\}$/, "");
  if (assets.length > 0 && !/^https:\/\//.test(uploadBase)) throw new Error("GitHub draft release has no upload URL");
  const present = new Set((draft.assets || []).map((asset) => asset.name));
  for (const asset of assets) {
    if (present.has(asset.name)) continue;
    const uploadResponse = await call(`${uploadBase}?name=${encodeURIComponent(asset.name)}`, {
      method: "POST",
      headers: { "Content-Type": asset.contentType || "application/zip" },
      body: asset.data,
    });
    if (uploadResponse.status !== 201) {
      throw new Error(`GitHub asset upload of ${asset.name} returned HTTP ${uploadResponse.status}`);
    }
  }

  const publishResponse = await call(`${baseUrl}/repos/${repositoryPath}/releases/${draft.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ draft: false, make_latest: "true" }),
  });
  if (publishResponse.status !== 200) {
    throw new Error(`GitHub release publication returned HTTP ${publishResponse.status}`);
  }
  const release = await readJson(publishResponse, "publishing the release");
  assertRelease(release, expected);
  return { created, url: release.html_url };
}

async function main() {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
  const changelog = readFileSync(resolve(ROOT, "CHANGELOG.md"), "utf8");
  const outDir = mkdtempSync(join(tmpdir(), "foura-release-assets-"));
  try {
    const assets = buildPackages(outDir).map((built) => ({ name: basename(built.file), data: readFileSync(built.file) }));
    const result = await publishGitHubRelease({
      token: process.env.GITHUB_TOKEN,
      repository: process.env.GITHUB_REPOSITORY,
      sha: process.env.GITHUB_SHA,
      tag: process.argv[2],
      version: pkg.version,
      changelog,
      assets,
      apiUrl: process.env.GITHUB_API_URL,
    });
    console.log(`${result.created ? "Created" : "Verified existing"} ${result.url} with ${assets.map((asset) => asset.name).join(", ")}`);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

const isDirectRun = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  main().catch((error) => {
    console.error(`GitHub release publication failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
