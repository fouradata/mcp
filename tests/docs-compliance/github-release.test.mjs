import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  extractReleaseNotes,
  publishGitHubRelease,
} from "../../scripts/publish-github-release.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CHANGELOG = readFileSync(resolve(ROOT, "CHANGELOG.md"), "utf8");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/publish.yml"), "utf8");
const CURRENT_VERSION = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")).version;
const VERSION = "1.2.3";
const TAG = `v${VERSION}`;
const SHA = "0123456789abcdef0123456789abcdef01234567";
const NOTES = `### Added
- First release note.
### Changed
- Second release note.`;
const FIXTURE_CHANGELOG = `# Changelog

## [${VERSION}] - 2026-07-13
${NOTES}

## [1.2.2] - 2026-07-12
### Fixed
- Older release note.
`;

function release(overrides = {}) {
  return {
    tag_name: TAG,
    name: TAG,
    target_commitish: SHA,
    body: NOTES,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/fouradata/mcp/releases/tag/${TAG}`,
    id: 7,
    upload_url: "https://uploads.github.com/repos/fouradata/mcp/releases/7/assets{?name,label}",
    assets: [],
    ...overrides,
  };
}

const ASSETS = [
  { name: "foura-claude-plugin.zip", data: Buffer.from("claude") },
  { name: "foura-chatgpt-plugin.zip", data: Buffer.from("chatgpt") },
];
const attached = (names) => names.map((name) => ({ name, state: "uploaded" }));

const options = {
  token: "test-token",
  repository: "fouradata/mcp",
  sha: SHA,
  tag: TAG,
  version: VERSION,
  changelog: FIXTURE_CHANGELOG,
};

describe("GitHub release publication", () => {
  test("extracts only the matching release section", () => {
    assert.equal(extractReleaseNotes(FIXTURE_CHANGELOG, VERSION), NOTES);
    assert.doesNotMatch(extractReleaseNotes(FIXTURE_CHANGELOG, VERSION), /Older release note/);
    assert.doesNotThrow(() => extractReleaseNotes(CHANGELOG, CURRENT_VERSION));
  });

  test("rejects a missing or duplicate release section", () => {
    assert.throws(() => extractReleaseNotes(FIXTURE_CHANGELOG, "9.9.9"), /exactly one/);
    assert.throws(() => extractReleaseNotes(`${FIXTURE_CHANGELOG}\n## [${VERSION}] - 2026-07-14\nDuplicate`, VERSION), /exactly one/);
  });

  test("accepts an exact existing release without creating another", async () => {
    const requests = [];
    const result = await publishGitHubRelease({
      ...options,
      fetchImpl: async (url, init) => {
        requests.push({ url, init });
        return Response.json(release());
      },
    });

    assert.deepEqual(result, { created: false, url: release().html_url });
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /\/releases\/tags\/v1\.2\.3$/);
    assert.equal(requests[0].init.headers.Authorization, "Bearer test-token");
  });

  test("creates a draft, attaches every package, and only then publishes the release", async () => {
    const requests = [];
    const result = await publishGitHubRelease({
      ...options,
      assets: ASSETS,
      fetchImpl: async (url, init) => {
        requests.push({ url, init });
        if (/\/releases\/tags\//.test(url)) return new Response(null, { status: 404 });
        if (/\/releases\?per_page=/.test(url)) return Response.json([]);
        if (init.method === "POST" && /\/releases$/.test(url)) return Response.json(release({ draft: true }), { status: 201 });
        if (/uploads\.github\.com/.test(url)) return Response.json({ name: new URL(url).searchParams.get("name") }, { status: 201 });
        if (init.method === "PATCH") return Response.json(release({ assets: attached(ASSETS.map((a) => a.name)) }));
        return new Response(null, { status: 500 });
      },
    });

    assert.deepEqual(result, { created: true, url: release().html_url });
    const create = requests.find((r) => r.init.method === "POST" && /\/releases$/.test(r.url));
    assert.deepEqual(JSON.parse(create.init.body), {
      tag_name: TAG,
      target_commitish: SHA,
      name: TAG,
      body: NOTES,
      draft: true,
      prerelease: false,
      generate_release_notes: false,
    });
    const uploads = requests.filter((r) => /uploads\.github\.com/.test(r.url));
    assert.deepEqual(uploads.map((r) => new URL(r.url).searchParams.get("name")), ASSETS.map((a) => a.name));
    assert.equal(uploads[0].url, "https://uploads.github.com/repos/fouradata/mcp/releases/7/assets?name=foura-claude-plugin.zip");
    assert.equal(uploads[0].init.headers["Content-Type"], "application/zip");
    const publish = requests.findIndex((r) => r.init.method === "PATCH");
    assert.ok(publish > requests.indexOf(uploads.at(-1)), "the release is published after the last upload");
    assert.match(requests[publish].url, /\/releases\/7$/);
    assert.deepEqual(JSON.parse(requests[publish].init.body), { draft: false, make_latest: "true" });
  });

  test("resumes a draft a failed run left, uploading only what it lacks", async () => {
    const requests = [];
    await publishGitHubRelease({
      ...options,
      assets: ASSETS,
      fetchImpl: async (url, init) => {
        requests.push({ url, init });
        if (/\/releases\/tags\//.test(url)) return new Response(null, { status: 404 });
        if (/\/releases\?per_page=/.test(url)) return Response.json([release({ draft: true, assets: attached([ASSETS[0].name]) })]);
        if (/uploads\.github\.com/.test(url)) return Response.json({}, { status: 201 });
        if (init.method === "PATCH") return Response.json(release({ assets: attached(ASSETS.map((a) => a.name)) }));
        return new Response(null, { status: 500 });
      },
    });
    assert.equal(requests.filter((r) => r.init.method === "POST" && /\/releases$/.test(r.url)).length, 0);
    const uploads = requests.filter((r) => /uploads\.github\.com/.test(r.url));
    assert.deepEqual(uploads.map((r) => new URL(r.url).searchParams.get("name")), [ASSETS[1].name]);
  });

  test("fails closed on a published release that lacks a package, since it cannot take one any more", async () => {
    await assert.rejects(
      publishGitHubRelease({
        ...options,
        assets: ASSETS,
        fetchImpl: async () => Response.json(release({ assets: attached([ASSETS[0].name]) })),
      }),
      /asset foura-chatgpt-plugin\.zip/,
    );
  });

  test("fails closed when an upload is refused, and never publishes", async () => {
    const methods = [];
    await assert.rejects(
      publishGitHubRelease({
        ...options,
        assets: ASSETS,
        fetchImpl: async (url, init) => {
          methods.push(init.method || "GET");
          if (/\/releases\/tags\//.test(url)) return new Response(null, { status: 404 });
          if (/\/releases\?per_page=/.test(url)) return Response.json([]);
          if (init.method === "POST" && /\/releases$/.test(url)) return Response.json(release({ draft: true }), { status: 201 });
          return new Response(null, { status: 422 });
        },
      }),
      /upload of foura-claude-plugin\.zip returned HTTP 422/,
    );
    assert.ok(!methods.includes("PATCH"));
  });

  test("fails closed when an existing release differs", async () => {
    await assert.rejects(
      publishGitHubRelease({
        ...options,
        fetchImpl: async () => Response.json(release({ prerelease: true })),
      }),
      /prerelease state/,
    );
  });

  test("publishes only after npm with a minimal write permission", () => {
    assert.match(WORKFLOW, /github-release:\n\s+needs: publish/);
    assert.match(WORKFLOW, /github-release:[\s\S]*?permissions:\n\s+contents: write/);
    assert.match(WORKFLOW, /node scripts\/publish-github-release\.mjs "\$GITHUB_REF_NAME"/);
    assert.match(WORKFLOW, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  });
});
