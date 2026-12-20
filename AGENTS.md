# AGENTS.md

Agent-facing reference for the 4A (FourA) MCP server (`@fouradata/mcp`). If you are an AI agent
deciding whether and how to use this server, read this.

## What this server does

Fetches arbitrary **public** web pages for you: static pages, JSON APIs, JavaScript-rendered
SPAs, and anti-bot-protected targets. It wraps the 4A web scraping API. The tools that fetch
read only (`readOnlyHint: true`, GET, HEAD or OPTIONS); `foura_send` sends data and is marked `readOnlyHint: false`
and `destructiveHint: true`. Pages come as markdown by default (`format`: markdown, text or html); a long
page comes in parts of up to 40,000 characters, and `foura_next_part` reads the next part from what 4A
already stored, at no cost.

## Tools (seven)

- **`foura_auto`** - the default. Give it a `url`; it returns the content and picks the fetch
  method for you. Use this first unless you need explicit control. Optional
  `validate.data.accept` lets it tell a real page from a challenge page. It is matched against the
  raw HTML, not the markdown you read, where words that look adjacent are often in separate tags,
  so give one distinctive word, not a phrase.
- **`foura_single`** - one fast HTTP request. Static pages and JSON APIs. A full browser header
  set is sent by default (`unblocker`); set `browser`, `os`, or `version` when a target refuses
  the default Chrome.
- **`foura_proxy`** - the same request through a rotating proxy pool with retry. Use when a
  direct request is blocked; difficult protected targets may need `maxTries: 25-30`. The inner
  `request` takes the same browser-profile fields. `exitClass: "premium"` allows escalation to a
  premium exit for a target the standard pool cannot reach, and the response says which class
  served. A failed rotation returns `attemptReport`, which separates blocked exits from dead ones
  from pages your own `validate` rule rejected.
- **`foura_browser`** - a real browser session; JavaScript runs and the DOM finishes rendering.
  Use for SPAs and lazy-loaded content.
- **`foura_serp`** - a Google search, returned as JSON: organic results with the addresses they
  lead to, the AI Overview and the other blocks. A search takes tens of seconds; the plan counts
  searches, not credits, and `boost: 2` counts as two.
- **`foura_send`** - sends data: POST, PUT, PATCH or DELETE with a body (form posts, JSON APIs,
  updates, deletes). One exit, no rotation and no fallback ladder; repeated once only when the site
  refuses with 401, 403 or 429 and sets cookies. The read tools take GET, HEAD or OPTIONS only.
- **`foura_next_part`** - the next part of a long page another tool already fetched: pass the
  `next.payload_id` and `next.start` of the previous result. No new request, no credits; parts are
  kept for one hour.

The primitives compose: `foura_proxy` returns a base36 proxy ID; pass it into
`foura_single.proxy` or `foura_browser.proxy` to reuse the same exit.

## Prompts (six)

`smart_fetch`, `scrape_product_page`, `extract_article`, `monitor_pricing`,
`check_endpoint_health`, `bulk_fetch_urls`. Each expands into a templated task that orchestrates
the tools for you.

## Errors

Every error a tool returns itself carries a `structuredContent` envelope with `code` and `error`,
`service` on every tool except `foura_next_part`, and, where relevant, `status` / `retryAfter`.
Arguments that a tool's input schema rejects come back as text only, starting
`Input validation error`. Read `code` for retry logic: `rate_limited`, `at_capacity`,
`service_unavailable`, `upstream_error` are retry-safe (respect `retryAfter`); `auth_failed`,
`bad_request`, `not_found`, `ssrf_blocked` are not. A code starting with `plan_limit_` is the
caller's own 4A plan refusing the call rather than the target: the same work through another
tool is refused as well, so wait out `retryAfter` or change the plan. The text of a failed call ends with
`Code: <code>.` and, where there is one, the next step. Full list:
https://foura.ai/docs/mcp/errors.

## What a result reports back

Every result carries `credits` (what the call spent, on failures too) and `request_id` (quote it
in a support request). `exitClass` appears when a premium exit served the call.

## Auth

One API key (`FOURA_API_KEY` in stdio, or `Authorization: Bearer` on the hosted endpoint). Keys
can be created or revealed at https://foura.ai/dashboard/#api-keys.

## Limits

Public hosts only - private and reserved IP ranges are refused (`ssrf_blocked`). Rate and
concurrency limits are enforced per service. See https://foura.ai/docs/mcp/server.

---

4A: https://foura.ai | MCP server: https://foura.ai/mcp | Docs: https://foura.ai/docs/mcp/server
