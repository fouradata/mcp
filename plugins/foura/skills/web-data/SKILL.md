---
name: web-data
description: Read a public web page, follow the API a page calls, or search Google through the 4A (FourA) tools. Use it whenever a task needs live web content, including pages that need a browser, pages behind a bot check, and Google results.
---

# Live web data with 4A

4A (FourA) gives you seven tools that share one 4A account. Pick by what you already know about the task.

## Pick the tool

- **You have a URL and want its content:** `foura_auto`. It tries a direct request, then rotating proxies, then a
  browser, only as far as the page needs. Put text that only the real page contains in `validate.data.accept`, so a
  challenge page or an empty shell comes back as a failure instead of as content. It is matched against the raw HTML,
  not the markdown you read, where words that look adjacent are often in separate tags: give one distinctive word, not a phrase.
- **You have no URL yet:** `foura_serp`. Search Google with `q`, and set `country`, `language` and `freshness` when
  they matter. Then read the best result with `foura_auto`. Do not fetch a google.com results page with another tool.
- **A plain page or a JSON API, with your own headers:** `foura_single`.
- **You must send data (a form post, an API that takes a body, an update or a delete):** `foura_send`, with
  `method` and `data`. It is the only tool that sends POST, PUT, PATCH or DELETE, and the user is asked before it runs.
- **The site blocks you, or the exit country matters:** `foura_proxy`, with `exitCountries` when the country must be
  exact. Reuse the returned `proxy` id in `foura_single.proxy` or `foura_browser.proxy` to stay on the same exit.
- **The content appears only after JavaScript runs:** `foura_browser`. Use `checkText` to fail fast on the wrong page.

## Read the data behind a JavaScript page

Many pages load their data from their own API. Call `foura_auto` on the page first; its result carries `session`
(`cookies`, `proxy`, `userAgent`). Then call the API with the session cookies as a `Cookie` header and the page URL as
`Referer`, through `foura_auto` or `foura_single` with `session.proxy`. An API like that usually refuses a request
that lacks either one.

## Searches

A search takes tens of seconds, often 30 to 90. `foura_serp` sends progress while it works, and a search the client
abandons after it reached Google still counts, so keep the client's tool timeout above `timeout_ms` (85000 by
default). `search_information.next_page` names the next page. `boost: 2` returns result addresses faster and counts as
two searches.

## Costs and errors

- Every result reports `credits` (or, for searches, counts against the plan's searches) and a `request_id`. A failed
  call's text ends with what it spent.
- A `plan_limit_` code is your own plan, not the target: wait out `retryAfter` or change the plan. Do not retry the
  same work through another tool.
- `auth_failed` means the 4A API key was rejected, not the site's credentials.
- `rate_limited`, `at_capacity`, `service_unavailable` and `upstream_error` can be retried with backoff.

## Large results

Pages come as markdown. A long page comes in parts: when a result has `next`, call `foura_next_part` with it to read on, at no cost. Ask for `format: "html"` only when you need the markup itself. With html, a body of 40 KB or more comes back as a `resource_link` in Claude; read it with `resources/read` when you need it.
`offload_large: true` does it from 20 KB, which keeps large pages out of the conversation until they are useful;
`offload_large: false` always inlines.

Docs: https://foura.ai/docs/mcp/server
