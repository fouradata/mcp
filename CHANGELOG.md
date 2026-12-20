# Changelog

All notable changes to `@fouradata/mcp`. Format: [Keep a Changelog](https://keepachangelog.com); [SemVer](https://semver.org).

## [0.12.9] - 2026-12-20
### Fixed
- Over the Streamable HTTP transport (the hosted server and `node dist/http.js`), a client speaking protocol 2026-07-28 got nothing back until the tool had finished: no headers and no bytes. A call that ran longer than 60 seconds, such as `foura_auto` working through its default budget, was cut by a proxy in front of the server or by the client's own wait, and the caller saw a gateway timeout instead of the result or the reason it failed. A 2026-07-28 answer is now an event stream, as 2025-era answers already were: it opens at once, carries a keepalive comment every 15 seconds while the tool runs, and ends with the result. `FOURA_MCP_KEEPALIVE_MS` sets the interval; a value that is not a positive number keeps 15 seconds. No tool, schema or result changes.

## [0.12.8] - 2026-12-20
### Changed
- The plugins name their connector 4A, so Claude, Codex and Cursor show 4A where they showed `foura`: the Claude plugin 1.4.0, the Cursor plugin 1.2.0, the ChatGPT and Codex plugin 1.1.0. In Claude Code the tools of the plugin are now `mcp__plugin_foura_4A__*` (were `mcp__plugin_foura_foura__*`), so a permission rule written for the old names asks once more. The tools, their names inside the server and the hosted URL do not change, and a connector or `mcpServers` entry you configured yourself keeps the name you gave it.

## [0.12.7] - 2026-12-20
### Fixed
- A failed `foura_auto` or `foura_proxy` call whose pages arrived but were rejected only by your `validate.data` told you to retry with backoff, and the same call failed again. Its text now says how many times the site sent its page, quotes the attempt report, and asks for one distinctive word or no `validate.data`. The `code` does not change.
### Changed
- `validate.data` on `foura_auto`, `foura_single` and `foura_proxy` is matched against the raw response body, as before, and the tool descriptions now say what that means for a page: the HTML, not the markdown or text the tool returns, where words that look adjacent on the page are often in separate tags. They ask for one distinctive word per entry rather than a phrase. `foura_browser` `checkText` is matched the same way and says so too. `foura_auto` `validate.data.fail` says not to list a bot-check vendor's script or path names, which real pages load too. `AGENTS.md`, the skill both plugins carry and the `smart_fetch` prompt say the same.
- The plugins carry the new skill text under new versions, so an installed plugin updates: the Claude plugin 1.3.2, the Cursor plugin 1.1.1, the ChatGPT and Codex plugin 1.0.1.

## [0.12.6] - 2026-12-20
### Fixed
- Adding the `fouradata/mcp` marketplace in Claude's web app or Claude Desktop marked it "Synced with warnings": the Claude plugin's `plugin.json` carried `icon`, `documentationUrl`, `supportUrl`, `privacyPolicyUrl` and `termsOfServiceUrl`, which Claude's marketplace sync does not read and strips with a warning. The plugin (1.3.1) now carries only the keys Claude reads, keeps its icon at `.claude-plugin/icon.png`, and links its privacy policy and documentation in its README. `foura-claude-plugin.zip` carries the same files. No tool, schema or result changes.

## [0.12.5] - 2026-12-20
### Fixed
- The 0.12.4 GitHub release went out without `foura-claude-plugin.zip` and `foura-chatgpt-plugin.zip`: a published release no longer takes new files, and the zips were added after publishing. A release is now created as a draft, both zips are attached, and only then is it published. 0.12.5 is the first release that carries them. No tool, schema or result changes.

## [0.12.4] - 2026-12-20
### Added
- A plugin for ChatGPT and Codex in `plugins/foura-openai`, in the Agent Plugins format: the 4A name, short and long description, logo and composer icon, website, support, privacy and terms links, three example prompts, the same skill as the Claude plugin, and the hosted server with OAuth sign-in. `.agents/plugins/marketplace.json` lists it, so `codex plugin marketplace add fouradata/mcp` installs it in Codex and a ChatGPT Business or Enterprise workspace can import it.
- Every release carries `foura-claude-plugin.zip` and `foura-chatgpt-plugin.zip` for Upload plugin in Claude and in a ChatGPT workspace. Both are built byte for byte the same from the tagged commit.
- The README shows how to add 4A to ChatGPT on the web, to the ChatGPT desktop app and Codex, and the Claude plugin to Claude's web app, Claude Desktop, Cowork and Claude Code, with a link that opens Claude's add-connector form filled in.
### Changed
- The Claude plugin names its icon and its documentation, support and terms pages.
- The skill both plugins carry says the user is asked before `foura_send` runs, without naming one client.

## [0.12.3] - 2026-12-06
### Fixed
- The README quick start left out `foura_next_part`, and the server's `/llms.txt` said five tools and named four. Both list all seven now, and `foura_next_part` has its own section in the README.
- The README and `AGENTS.md` said every error carries `service`, `code` and `error`, with `service` one of `auto`, `single`, `proxy` or `browser`. `foura_serp` errors carry `serp`, `foura_send` errors carry `single`, and `foura_next_part` errors carry `code` and `error` only; arguments a tool's input schema rejects come back as text without an envelope. The README code table now lists `output_validation_failed`, `upstream_unknown` and the `serp` plan limit, and describes each code as the tools return it.
- `foura_proxy` `details.exitCountries` is required again when `details` is an object, as the API always sends it there.
### Changed
- The HTTP server sends a browser that opens `/mcp` to the setup page at `https://foura.ai/mcp`, as it already did for `/`. A GET that asks for an event stream, as MCP clients do, still gets 405.
- The server description in `serverInfo`, `server.json` and the npm package names Google search and sending data.
- The name shown in clients, the plugins and the registry is 4A, read FourA. Package, server, tool and environment names do not change: `@fouradata/mcp`, `ai.foura/mcp`, `foura_*`, `FOURA_API_KEY`.

## [0.12.2] - 2026-12-04
### Fixed
- A failed `foura_auto` call carried the API's `attemptReport` and, when a step on the way refused, that step's own fields, which the tool's output schema did not declare. A client that checks every result against the schema, failed ones included, as the official MCP SDK client does, refused the result, so the model never saw why the call failed. Every output schema now declares every field the API sends, at every depth: `attemptReport`, `meta.attemptsByEngine`, `meta.browserRequests`, `meta.exitClass` and the cookie fields of `session` on `foura_auto`; every field of `defense` on `foura_single`, `foura_send` and `foura_proxy`; every cookie field on `foura_browser`; the request a failed `foura_proxy` rotation returns.
- A refusal by your own plan carried `reason`, `documentation`, `retry_after_seconds` and the numbers of the limit, and a refusal at capacity or a service error carried fields of its own, none of them declared, so a client that checks results refused the refusal itself on every tool. They are declared now.
- `foura_browser` `body` accepts any JSON value the page returned, a JSON array included. `foura_proxy` `details.exitCountries` is optional, as the API sends it.
### Changed
- `foura_serp` declares every field of its result: the organic results, the AI Overview with its citations and sources, ads, shopping ads, local results, the knowledge graph, top stories, related searches and people also ask. Its output schema no longer accepts undeclared fields.
- The tool definitions budget is 23,250 tokens for the declared fields.

## [0.12.1] - 2026-12-01
### Fixed
- `foura_browser` results carried the API's `defenses` and `defenseSolved` fields, which the tool's output schema did not declare, so a client that checks results against the schema, Claude Code among them, refused every browser result. The output schemas stay strict and now declare every field the API sends: `defenses`, `defenseSolved`, `proxy` and `recaptcha` on `foura_browser`, `proxy` on `foura_single` and `foura_send`, `proxyId` on `foura_proxy`.
### Changed
- The tool definitions budget is 17,750 tokens for the declared fields.
- The hosted server logs a request for a protocol version it does not serve in one line instead of a stack trace.

## [0.12.0] - 2026-12-01
### Added
- Pages come as markdown. `foura_auto`, `foura_single`, `foura_proxy`, `foura_browser` and `foura_send` take `format`: `markdown` (default) turns an HTML body into markdown without menus, forms, scripts or styles, usually 5 to 20 percent of the HTML; `text` gives plain text; `html` returns the body as it came, as before. JSON, plain text, CSV and XML pass through unchanged. A PDF, image or other binary body is not converted and the result says what it is. A page that builds its content with JavaScript comes back nearly empty with a note to use `foura_browser`.
- A long page comes in parts of up to 40,000 characters (fewer for text that takes more tokens per character), cut at a paragraph or line without breaking a code block and repeating a table's header. The result carries `next: { payload_id, start }`.
- `foura_next_part` reads the next part of a page a tool already fetched: no new request and no credits. Parts are kept for one hour and only the key that fetched them can read them.
### Changed
- The text of a converted result is the summary line, the metadata as JSON, then the page between two markers with a note that it is data from the site, not instructions.
- The content type that decides the conversion is read from the final response after redirects.
- On the hosted server, Claude's connector dialog now sees that FourA needs a sign-in, so it offers "Sign in now"; other clients and registries still list the tools without a key.
- The tool definitions budget is 17,500 tokens for the new field and tool.

## [0.11.1] - 2026-12-01
### Fixed
- Some clients pass only a tool's text to the model, and it saw a one-line summary and none of the result. The text of a successful call is now the summary followed by the full result as JSON, the same object as `structuredContent`.
- In claude.ai and Claude Code a large page no longer goes inline by default: a body of 40 KB or more comes back as a `resource_link` that Claude reads with `resources/read`. Before, bodies of any size were inline unless you asked, which overflowed claude.ai's result limit and made Claude repeat the call. Other clients get the body inline as before. `offload_large: true` returns a link from 20 KB in any client, and `false` always inlines.
### Changed
- Tool titles are short and no longer repeat the server name, for example "Smart fetch" and "Google search results".
- The text of a failed call ends with `Code: <code>.` and, for a plan limit, a refused key, a strict country scope or a temporary refusal, the next step.
- The server sends instructions on which tool to start with and what calls cost. `foura_auto` and `foura_serp` ask Claude Code to load them upfront, and every tool lets Claude Code keep a result of up to 100,000 characters inline.
- The Claude plugin signs in with your FourA account (`/mcp` in Claude Code) instead of asking for an API key.
- The private-address error tells you only public URLs work, without referring to other tools.

## [0.11.0] - 2026-11-30
### Added
- `foura_send`: the one tool that sends data to a site, with `POST`, `PUT`, `PATCH` or `DELETE` and a body. It goes out once from one exit through `/single`, with no proxy rotation and no fallback ladder, and is repeated once only when the site refuses it with 401, 403 or 429 and sets cookies. It is marked `readOnlyHint: false` and `destructiveHint: true`, so a client can ask before it runs.
- The HTTP transport can accept OAuth access tokens issued for it, next to API keys (protected-resource metadata, `WWW-Authenticate` with `resource_metadata`, tokens checked against the authorization server's keys), when its OAuth settings are given. Without them nothing changes: API keys, stdio and npx work as before.
### Changed
- `foura_single`, `foura_proxy` and `foura_auto` take only `GET`, `HEAD` or `OPTIONS` (`GET` when omitted) and no request body; send data with `foura_send`. They stay read-only.
- The `ssrf_blocked` code now says what it asks of the caller: tell the user only public URLs work, and do not fetch the address another way.
- The tool-definition budget is 16,000 tokens for the sixth tool.

## [0.10.1] - 2026-11-30
### Fixed
- `foura_serp` failed a search whose results had no snippet, source or date (Google shows none for some results) with `output_validation_failed`, although the search had run and counted. Those fields may now be `null`, as the SERP API documents.

## [0.10.0] - 2026-11-30
### Added
- `foura_serp`: search Google and get the result page as JSON, with organic results and the addresses they lead to, Google's AI Overview, ads, related searches, people also ask and the other blocks. Inputs: `q`, `country`, `language`, `page`, `freshness`, `tbs`, `boost`, `ai_overview`, `timeout_ms` and `offload_large`. Your plan counts searches, not credits; `boost: 2` counts as two. A refusal by your plan arrives as `plan_limit_serp` with `retryAfter`.
- While a search runs, `foura_serp` sends a progress notification every 10 seconds to a client that asked for progress, so the client can keep waiting instead of giving up. It sends `timeout_ms: 85000` unless you set one.
### Changed
- `foura_browser`'s description calls it the most expensive and slowest way to fetch a page, since there are now five tools.
- The registry entry (`server.json`) now carries a title, an icon and the `Authorization` header the hosted endpoint expects, so a client that installs from the MCP Registry asks for the API key.

## [0.9.0] - 2026-11-30
### Added
- MCP protocol revision 2026-07-28 over Streamable HTTP and stdio: `server/discover`, a per-request `_meta` envelope, no `initialize` handshake. The earlier revisions (2025-11-25 back to 2024-10-07) are still served on the same endpoint and the same stdio process, so existing clients keep working unchanged.
- On 2026-07-28 the results of `server/discover`, `tools/list`, `prompts/list` and `resources/templates/list` carry `ttlMs` (one hour) and `cacheScope: public`, so a client may reuse them instead of asking again.
### Changed
- Built on the MCP TypeScript SDK v2 (`@modelcontextprotocol/server` 2.4.0) instead of `@modelcontextprotocol/sdk` 1.x.
- `tools/list` no longer carries `execution.taskSupport` on the tools. The input and output schemas are unchanged and still carry no `$schema` marker, so draft-07 and 2020-12 validators read them the same way.
- `resources/read` of a payload that does not exist, or belongs to another API key, answers JSON-RPC `-32602` with the requested `uri` in `error.data`, as the protocol specifies; it answered `-32603` before.
- A request whose `MCP-Protocol-Version` header disagrees with its body is refused with HTTP 400 and code `-32020`, and an unsupported 2026-era revision with `-32022` and the supported list in `error.data`.

## [0.8.5] - 2026-11-30
### Changed
- A failed call's text now ends with the credits it spent, the attempts it made and its request id, when the API reported them, for example `12cr · 3 attempts · request <id>`. The same values were already in the structured result; a client that shows only the text now sees them too.
- The `foura_auto` `session` description and the `smart_fetch` prompt now say to send the page URL as a `Referer` header when a follow-up call reads an API the page itself calls.
- Refreshed the locked dependencies: @modelcontextprotocol/sdk 1.32.2 and undici 8.14.0. `npm audit` reports no known vulnerabilities.
### Fixed
- `foura_single` and `foura_proxy` accepted an empty `accept` or `fail` list in `validate.status` and `validate.data`, which the API refuses. They now refuse it themselves, before any request is sent. `foura_auto` still accepts an empty list, as its API does.

## [0.8.4] - 2026-11-18
### Fixed
- `offload_large` stopped working for an API key once the folder holding its payloads was removed while the server kept running (for example by a cleanup of the system temp folder); the call answered with an internal error instead of a `resource_link`. The folder is now created again before every write.
- Reading a payload whose files are gone answers "Payload not found" instead of a file-system error.
### Security
- Refreshed the locked runtime dependencies to clear published advisories: hono 4.13.19 and @hono/node-server 2.1.9. `npm audit` reports no known vulnerabilities.

No change to the tools, their schemas or the requests they send.

## [0.8.3] - 2026-10-28
### Changed
- The Docker images built from `Dockerfile` (Streamable HTTP) and `Dockerfile.stdio` now run on Node 26, the new long-term support line. The npm package still runs on Node 22.19 and later.

No change to the tools, their schemas or the requests they send.

## [0.8.2] - 2026-10-24
### Security
- Refreshed the locked runtime dependencies to clear published advisories: express 5.3.0 with body-parser 2.4.0, undici 8.12.3, zod 4.6.7, hono 4.13.13, fast-uri 3.1.9 and ip-address 10.7.4. `npm audit` reports no known vulnerabilities.

No change to the tools, their schemas or the requests they send.

## [0.8.1] - 2026-10-09
### Fixed
- `foura_auto`'s `session.proxy` told agents to pass the id to `foura_proxy.proxy`, a field `foura_proxy` does not have. It now names `foura_single.proxy` and `foura_browser.proxy`.
- `foura_auto`'s result `exitClass` now says what `foura_proxy`'s already did: `standard` means the standard pool delivered, which is also the answer once the premium allowance is spent, and neither class is an error.
- `foura_proxy`'s result `profile` was described as a browser family. It is the catalogue profile id the rotation moved to, and the description now says to pass it back as `profile`.
- `foura_single` and `foura_browser` now say that a premium exit they replay may come from `foura_auto` as well as from `foura_proxy`.

Only descriptions changed: what each tool accepts, the request it sends and the result it returns are the same as in 0.8.0.

## [0.8.0] - 2026-10-09
### Added
- `foura_auto` accepts `exitClass`, as `foura_proxy` does. `premium` lets auto escalate to a premium exit once the standard pool cannot reach the page; it needs a plan that includes premium exits. `standard` never escalates; omitting the field leaves the choice to auto. The result reports which class delivered in `exitClass` (and in `meta.exitClass`).
### Security
- Refreshed `@modelcontextprotocol/sdk` to 1.32.1 to clear a published advisory in its OAuth client (GHSA-6qxp-vccf-f47h), which this server does not use. `npm audit` reports no known vulnerabilities.

## [0.7.3] - 2026-09-22
### Fixed
- The published tool schemas declared JSON Schema draft-07 and described `headers` in the draft-07 tuple form. A client whose validator implements only 2020-12 could not read them: it refused `foura_single`, `foura_proxy` and `foura_auto` while listing the tools, and refused `foura_browser` on its first call. The schemas no longer declare a dialect, and `headers` is now an array of two strings. What a call accepts, how it is validated, and the request sent to the API are all unchanged.

## [0.7.2] - 2026-09-17
### Changed
- README: the `exitClass` section said a request the standard pool answers first costs no premium traffic. That holds only when no premium exit was tried before it. Premium traffic is now counted per premium attempt, as it crosses the network, including an attempt that failed; an attempt still running when another exit answered is stopped and not counted. No change to the tools or their schemas.

## [0.7.1] - 2026-09-16
### Changed
- Rewrote all four tool descriptions so an agent can choose between them without trying one. Each now says what authenticates a call, what a refusal by your own plan looks like (`plan_limit_*` with `retryAfter`, not a block by the target), that the result reports the credits it spent, and how the parameters interact rather than restating the schema: how the timeouts nest, that `validate` decides what counts as success, that `maxTries` and `timeout_ms` bound each other.
- `foura_auto` now states what it cannot do, because that is the reason to reach for another tool: a strict exit country, a pinned exit and a premium exit live on `foura_proxy`; choosing which browser is presented lives on `foura_single` and `foura_proxy`; a scripted browser session lives on `foura_browser`. It could previously read as a cheaper substitute for all three.
- `foura_proxy` says plainly that it is the only tool that can scope the exit country, present a named browser family per attempt, exclude known-dead exits, and escalate to a premium exit.
- `foura_browser` names the headers, cookies and `userAgent` you can set, and what `checkStatus` and `checkText` do to a navigation that rendered the wrong page.

## [0.7.0] - 2026-09-16
### Added
- `foura_proxy` accepts `exitClass`. `premium` allows a request to escalate to a premium exit when the standard pool cannot deliver it; it is an allowance, not an instruction, and a request the standard pool answers first costs no premium traffic. The response reports which class served. `standard` forbids escalation. On a plan without premium exits the call is refused with `code: "plan_limit_premium"`.
- A failed `foura_proxy` rotation returns `attemptReport`: one `summary` sentence plus counts that separate exits that never answered, exits a bot check refused, and pages that arrived and were rejected only by your own `validate` rule. `profilesTried` lists the browsers the task sent.
- A successful `foura_proxy` response reports `profile` when the rotation moved to another browser family to get the answer, so a replay sends the request that worked rather than the one that failed.
- Every tool reports `credits` (what the call spent, on failures too) and `request_id` (quote it in a support request). `foura_single` and `foura_browser` report `exitClass` when a premium exit served the call.
### Security
- Refreshed dependencies to clear published advisories in `fast-uri`, `hono` and `qs`. `npm audit` reports no known vulnerabilities. No API change.
### Changed
- A refusal raised by your own plan keeps its reason as the error `code`: `plan_limit_credits`, `plan_limit_bandwidth`, `plan_limit_rate`, `plan_limit_concurrency`, `plan_limit_browser_daily`, `plan_limit_premium`, `plan_limit_feature`. It used to arrive as a plain `forbidden` or `rate_limited`, which reads like the target blocking the request and invites a retry through another tool that is refused as well. Where a wait clears the refusal, `retryAfter` carries it.

## [0.6.0] - 2026-08-06
### Added
- `foura_single` and `foura_proxy` accept an optional browser profile: `browser`, `os`, `version`, or an exact `profile` id. Omitting them keeps the previous behaviour, the current Chrome. The catalogue is public at https://api.foura.ai/api/profiles. A combination that does not exist returns an error listing what is available instead of sending a different browser.
- Both tools now surface `defense` when the target ran a bot check. `defense.solved: false` means the body may be a challenge page, so an agent can retry with another browser profile or escalate.
### Fixed
- The `unblocker` description on `foura_single` and `foura_proxy` said the default was off. It has always been on, so requests already carried a full browser header set. The schema text now matches the behaviour.
### Security
- Updated the MCP SDK to 1.30.0 and dependencies to clear published advisories in `undici`, `hono`, `@hono/node-server`, `fast-uri`, `ip-address` and `body-parser`. `npm audit` reports no known vulnerabilities.

## [0.5.0] - 2026-07-13
### Added
- `foura_proxy` accepts an optional `exitCountries` allowlist and returns the selected `exitCountry` on a scoped success. Unknown exits are excluded and no eligible scope is silently dropped.
### Changed
- Tool guidance now makes protected-content validation, offloaded resource reads, and strict country-scope error handling explicit.
- The minimum supported Node version is now 22.19, matching the runtime requirement of the HTTP client dependency.

## [0.4.8] - 2026-07-02
### Security
- The HTTP transport now requires credentials on each request. Stdio mode continues to read
  `FOURA_API_KEY` from the environment.
- Updated dependencies to clear a denial-of-service advisory. No API change.
- The HTTP server no longer emits the `X-Powered-By` response header.
### Changed
- Minimum supported Node is now 22 LTS (was 20, which has reached end-of-life). Node 22 and 24 are
  the active LTS lines.

## [0.4.7] - 2026-07-01
### Changed
- Completed the expanded tool-schema descriptions. No runtime change.

## [0.4.6] - 2026-07-01
### Changed
- Described the remaining `validate` config groups (status / headers / data) on `foura_single`,
  `foura_proxy` and `foura_auto`, so every tool input parameter now carries a description.

## [0.4.5] - 2026-07-01
### Changed
- Every tool input parameter now has a description (added the fine-grained timeout knobs on
  `foura_single`/`foura_proxy`, the proxy `tryJsonData`/`returnBuffer` flags, and the browser
  cookie fields).
- The server now advertises `title`, `description`, `websiteUrl` and an icon in its `initialize`
  metadata, so clients and registries can show richer listing info.

## [0.4.4] - 2026-07-01
### Changed
- Capability discovery is now public: `initialize`, `tools/list`, `prompts/list`, `prompts/get`
  and `resources/list` no longer require an API key, so any client or registry can enumerate the
  server's tools and prompts before a user provides one. `tools/call` (execution) and
  `resources/read` (a tenant's offloaded payloads) still require the key.

## [0.4.3] - 2026-07-01
### Fixed
- 401 responses now use a Bearer challenge that matches the server's API-key authentication.

## [0.4.2] - 2026-07-01
### Changed
- HTTP transport: also accept the API key as a bare `Authorization: <key>` header (in addition to
  `Authorization: Bearer <key>`), for MCP gateways that forward the raw key.

## [0.4.1] - 2026-07-01
### Added
- `mcpName` in `package.json` so `@fouradata/mcp` is discoverable in the official MCP Registry.
### Changed
- Shorter one-line description for registry listings.

## [0.4.0] - 2026-07-01
### Added
- README install badges (npm version, downloads, provenance, license) plus one-click install
  buttons ("Add to Cursor", "Install in VS Code") and per-client setup.
- `server.json` (with an `mcp-name` marker) for the official MCP registry; `smithery.yaml` and
  `.mcp.json` for registries and client config.
- Community and trust files: SECURITY, CONTRIBUTING, CODE_OF_CONDUCT, AGENTS, CLAUDE, DEVELOPMENT,
  issue and pull-request templates, and Dependabot config.
### Changed
- Fixed the npm `description` (ASCII hyphens, four tools) and updated `homepage`.
- Refreshed documentation links across the README and the other `.md` files.

## [0.3.3] - 2026-07-01
### Changed
- README: added GitHub source and npm package links.

## [0.3.2] - 2026-07-01
### Changed
- The package now builds and publishes from the public GitHub repository with npm provenance and
  verified source links. Runtime behaviour is unchanged from 0.3.1.

## [0.3.1] - 2026-07-01
### Changed
- Documentation and copy accuracy across the README and tool descriptions.

## [0.3.0] - 2026-06-30
### Added
- `foura_auto` - a smart-default tool: give it a URL and it returns the content, automatically
  choosing between a direct request, a rotating proxy, or a full browser session and getting past
  common bot challenges. Minimal input (`url` plus a few options); returns the content, a `meta`
  trace of what it did, and a reusable `session` for follow-up requests.
- `smart_fetch` prompt - one-call content fetch via `foura_auto`.
### Changed
- `foura_browser` gained an `unblocker` flag (default true) to actively solve anti-bot / captcha
  challenges; set false to render a page as-is.
- `foura_auto` and `foura_proxy` support `followRedirects`.

## [0.2.x]
Earlier releases established the three lower-level tools (`foura_single`, `foura_proxy`,
`foura_browser`), typed `structuredContent` responses, a stable error-code envelope, SSRF
protection, and the built-in workflow prompts. See the git tags for details.
