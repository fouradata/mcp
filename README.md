<!-- mcp-name: ai.foura/mcp -->
<p align="center">
  <a href="https://foura.ai/mcp"><img src="https://foura.ai/logo/avatars/4a-transparent-indigo-512.png" width="96" alt="4A (FourA)"></a>
</p>

<h1 align="center">4A MCP</h1>

<p align="center"><strong>Reliable web access for AI agents.</strong></p>

<p align="center">
  Give your agent a public URL. 4A (FourA) returns the content, whether the page needs a fast HTTP request,
  proxy rotation, or a full browser session.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@fouradata/mcp"><img src="https://img.shields.io/npm/v/@fouradata/mcp?logo=npm&color=cb3837" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@fouradata/mcp"><img src="https://img.shields.io/badge/supply_chain-provenance_signed-2ea44f?logo=npm" alt="npm provenance"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/npm/l/@fouradata/mcp?color=2ea44f" alt="MIT license"></a>
  <a href="https://glama.ai/mcp/servers/fouradata/mcp"><img src="https://glama.ai/mcp/servers/fouradata/mcp/badges/score.svg" alt="4A MCP score on Glama"></a>
  <a href="https://tdqs.dev/reports/nrei3xf9rx"><img src="https://tdqs.dev/reports/nrei3xf9rx/badge.svg" alt="Tool Definition Quality Score for 4A MCP"></a>
  <a href="https://smithery.ai/servers/foura/mcp"><img src="https://img.shields.io/badge/Smithery-listed-6e56cf" alt="4A on Smithery"></a>
  <a href="https://mcpservers.org/servers/fouradata/mcp"><img src="https://mcpservers.org/badge.svg" alt="Listed on mcpservers.org"></a>
</p>

Start with `foura_auto`: one URL in, typed content out. It chooses the appropriate fetch method and handles common blocks for you. Use `foura_single`, `foura_proxy`, or `foura_browser` when you want explicit control over the request path.

| Start simple | Reach difficult pages | Build predictable agent flows |
|---|---|---|
| One default tool for most URLs | HTTP, proxy rotation, and full-browser rendering | Typed outputs, stable error codes, and six ready-made prompts |

The included workflows cover product extraction, article cleanup, price monitoring, endpoint checks, and bulk URL fetching.

Use it from ChatGPT, Codex, claude.ai, Claude Desktop, Claude Code, Cursor, Windsurf, VS Code, or any MCP client. Run the npm package locally or connect to the hosted Streamable HTTP endpoint with the same 4A API key. Both speak MCP protocol revision 2026-07-28 and the earlier revisions back to 2024-10-07, so newer and older clients connect the same way.

**[Get an API key](https://foura.ai/dashboard/#api-keys) | [Read the MCP docs](https://foura.ai/docs/mcp/server) | [See the package on npm](https://www.npmjs.com/package/@fouradata/mcp)**

**One-click install:**

[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](cursor://anysphere.cursor-deeplink/mcp/install?name=foura&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBmb3VyYWRhdGEvbWNwIl0sImVudiI6eyJGT1VSQV9BUElfS0VZIjoiWU9VUl9GT1VSQV9BUElfS0VZIn19)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_Server-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522foura%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540fouradata%252Fmcp%2522%255D%252C%2522env%2522%253A%257B%2522FOURA_API_KEY%2522%253A%2522YOUR_FOURA_API_KEY%2522%257D%257D)

Both buttons pre-fill the config with a `YOUR_FOURA_API_KEY` placeholder - replace it with your key. Or by hand: `claude mcp add foura -- npx -y @fouradata/mcp` (set `FOURA_API_KEY` in env first). Full per-client setup below.

## Quick Start - local stdio (recommended for Claude Desktop)

Create or reveal an API key at [foura.ai/dashboard/#api-keys](https://foura.ai/dashboard/#api-keys) (format `pk_live_...`). Then drop this into your MCP client's config:

```json
{
  "mcpServers": {
    "foura": {
      "command": "npx",
      "args": ["-y", "@fouradata/mcp"],
      "env": {
        "FOURA_API_KEY": "pk_live_..."
      }
    }
  }
}
```

> **Claude Desktop gotcha:** fully quit Claude Desktop (`Cmd+Q` on macOS) **before** editing the config file. If the app is still running, it will overwrite your edits with its in-memory config on exit.

The npx command downloads the package on first launch and runs it as a subprocess of your MCP client. No global install needed. The same JSON works across MCP clients; only the config-file location changes:

| Client | Where the config lives |
|---|---|
| Claude Desktop (macOS) | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Claude Desktop (Windows) | `%APPDATA%\Claude\claude_desktop_config.json` |
| Claude Code | `claude mcp add foura -- npx -y @fouradata/mcp` (set `FOURA_API_KEY` in env first) |
| Cursor | `~/.cursor/mcp.json` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| VS Code (MCP extension) | `.vscode/mcp.json` in your workspace |

Restart the client and `foura_auto`, `foura_single`, `foura_proxy`, `foura_browser`, `foura_serp`, `foura_send` and `foura_next_part` show up in your tool list, plus six prompts under `/prompts`.

## Quick Start - claude.ai, Claude Desktop and Claude mobile (sign in, no key to paste)

1. In claude.ai, add a custom connector (Customize > Connectors > Add custom connector) with the URL `https://mcp.foura.ai/mcp`.
2. Under Authentication choose **Sign in now**, and under OAuth client **Use Claude's published identity**.
3. Sign in to 4A, choose the API key the connector uses and whether Claude may send data to sites, then **Allow**.

This link opens the same form with the name and URL filled in: [add 4A to Claude](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=4A&connectorUrl=https%3A%2F%2Fmcp.foura.ai%2Fmcp).

The connector then works in claude.ai, Claude Desktop and the Claude mobile app. You can disconnect it any time under Connected apps in the 4A dashboard. In Claude Code, `claude mcp add --transport http foura https://mcp.foura.ai/mcp` and then `/mcp` signs in the same way.

## Quick Start - the 4A plugin for Claude

The plugin adds the same connector plus a skill that tells Claude which tool fits each task.

- **claude.ai, Claude Desktop and Cowork:** in claude.ai in your browser, Customize > Plugins > Add > Add marketplace, enter `fouradata/mcp`, add 4A, then connect 4A under Connectors on the plugin page and sign in. Added from claude.ai, the plugin is on your account in every Claude app; if Claude Desktop shows it as Installed locally, add it once from claude.ai.
- **A whole Team or Enterprise organization:** an Owner uploads `foura-claude-plugin.zip` from the [latest release](https://github.com/fouradata/mcp/releases/latest) in Organization settings > Plugins, and adds the connector in Organization settings > Connectors with the URL `https://mcp.foura.ai/mcp`.
- **Claude Code:** `claude plugin marketplace add fouradata/mcp`, then `claude plugin install foura@fouradata`, then `/mcp` to sign in.

Details: [plugins/foura/README.md](./plugins/foura/README.md).

## Quick Start - ChatGPT and Codex

**ChatGPT on the web** (Business, Enterprise and Edu workspaces, where admins and owners add custom servers):

1. Open [chatgpt.com/plugins](https://chatgpt.com/plugins), select **+** and then **Add custom MCP server**.
2. Name: `4A`. Description: `Live web data for AI agents: read any public page, follow its API, search Google, and send data.`
3. Connection: `https://mcp.foura.ai/mcp`. Authentication: **OAuth**, with the client ID and secret left empty.
4. Select **I understand and want to continue**, then **Create as a plugin**.
5. Sign in to 4A, choose the API key the connection uses and whether ChatGPT may send data to sites, then **Allow**.

In a new chat, type `@` and pick 4A. ChatGPT asks before it runs `foura_send`, the one tool that sends data.

**ChatGPT desktop app and Codex** (the 4A plugin, with its logo and a skill):

- **Codex:** `codex plugin marketplace add fouradata/mcp`, then open `/plugins` and install 4A. You sign in to 4A when you install it.
- **A ChatGPT Business or Enterprise workspace:** an admin opens Admin console > the workspace > Plugins > Add > Import marketplace with the source `https://github.com/fouradata/mcp`, or uploads `foura-chatgpt-plugin.zip` from the [latest release](https://github.com/fouradata/mcp/releases/latest) with Add > Upload plugin. Each member installs 4A and signs in with their own 4A account. ChatGPT marks plugins added this way **Desktop only**: they run in the ChatGPT desktop app and in Codex, and on the web you use the custom server above.

## Quick Start - hosted (Streamable HTTP)

If your client supports the Streamable HTTP transport, point it at the hosted endpoint instead of running a local subprocess:

```json
{
  "mcpServers": {
    "foura": {
      "url": "https://mcp.foura.ai/mcp",
      "headers": {
        "Authorization": "Bearer pk_live_..."
      }
    }
  }
}
```

For Claude Desktop, use the stdio config above. You can also bridge the hosted endpoint through `mcp-remote`:

```json
{
  "mcpServers": {
    "foura": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://mcp.foura.ai/mcp", "--header", "Authorization: Bearer pk_live_..."]
    }
  }
}
```

## The Tools

`foura_auto` is the **default** - give it a URL and it returns the content, choosing the fetch method for you. Three more give you direct control over HTTP, proxy rotation, and browser rendering, `foura_serp` searches Google, `foura_send` sends data to a site, and `foura_next_part` reads the rest of a long page.

The tools that read are marked `readOnlyHint: true` and take only GET, HEAD or OPTIONS. `foura_send` is the one tool that sends data (POST, PUT, PATCH, DELETE) and is marked `readOnlyHint: false` and `destructiveHint: true`, so a client can ask before it runs. All of them except `foura_next_part`, which only reads what 4A already stored, are `openWorldHint: true` per the [MCP specification](https://modelcontextprotocol.io/specification).

Every successful response carries a one-line summary followed by the result in `content`, and the same result as a typed `structuredContent` object validated against the tool's `outputSchema`, so a client that reads only the text gets the same data.

### Pages come as markdown, in parts

`foura_auto`, `foura_single`, `foura_proxy`, `foura_browser` and `foura_send` take `format`:

- `markdown` (default): an HTML page becomes markdown without menus, forms, scripts or styles, which is usually 5 to 20 percent of the HTML. The text part holds the summary, the metadata as JSON, then the page between two markers, with a note that it is data from the site, not instructions.
- `text`: the same as plain text.
- `html`: the body as it came, exactly as in earlier versions.

JSON, plain text, CSV and XML come back as they are. A PDF, image or other binary body is not converted: the result says what it is, and `format: "html"` returns the body. A page that builds its content with JavaScript comes back nearly empty, with a note to use `foura_browser`.

A page longer than one part (40,000 characters, fewer for text in scripts that take more tokens) returns the first part with `next: { payload_id, start }`. Pass both to `foura_next_part` to read the next part: no new request, no credits. Parts are kept for one hour and only the key that fetched them can read them. `offload_large: true` returns the whole converted page as a `resource_link` instead, and `false` returns it whole inline.

### `foura_auto` - smart fetch (the default)

Give it a URL and get the content back. Use this first when you don't want to choose between HTTP, proxy rotation, and browser rendering. It handles common bot challenges and keeps the client surface small, with no proxy-attempt tuning required.

```jsonc
{
  "url": "https://example.com",
  // optional: a substring the real page must contain, so auto can tell a
  // real page from a challenge page on protected targets
  "validate": { "data": { "accept": ["Example Domain"] } }
}
```

The client surface is intentionally minimal: `url` (required), plus optional `method`, `headers`, `data`, `validate`, `returnSession` (default `true`), `forceProxy` (default `true`), `timeout_ms` (5000-180000, default 120000), `ignoreProxies`, `exitClass` (`standard` or `premium`, as on `foura_proxy`).

`structuredContent` shape: `{status, headers, data, meta, session}`. `meta` is always present - `{rung, solved, attempts, credits}` - so your agent can see how the request completed and how many credits it used. `session` (`{proxy, cookies, userAgent}`) is returned by default for follow-up requests (pass `session.proxy` into the `proxy` field). Send `returnSession: false` to omit it. There is no `total_time` field on auto.

`exitClass: "premium"` lets auto escalate to a premium exit once the standard pool cannot reach the page, and the result's `exitClass` says which class delivered. The standard pool goes first; once the premium traffic in your plan is spent the call goes on in the standard pool and reports `standard`. Neither class is an error. On a plan without premium exits the call is refused with `code: "plan_limit_premium"`. `exitClass: "standard"` keeps auto off premium exits.

### `foura_single` - fast HTTP

One HTTP request, response back. Use it for static pages, JSON APIs, and server-rendered HTML. `unblocker` defaults to `true`, so the request already carries a full browser header set; set it to `false` for a plain HTTP request.

```jsonc
{
  "method": "GET",
  "url": "https://example.com"
}
```

Supports custom headers, a body, per-stage timeouts, redirect controls, JSON auto-parse, a binary-buffer mode, and built-in response validation (`validate.status.accept`, `validate.data.fail`, and so on). If `foura_single` comes back blocked - status 403/429, a captcha page, challenge response headers, or a known challenge title - try a different browser profile (below), then escalate to `foura_proxy`. Start with `maxTries: 5`; protected targets may need `25-30`. If the page also needs JavaScript to render, pass `foura_proxy`'s returned `proxy` ID to `foura_browser.proxy`.

`structuredContent` shape: `{status, headers, data, total_time, ...}`. When the target ran a bot check, the response also carries `defense`; `defense.solved: false` means the body may be a challenge page rather than the content you asked for.

#### Choosing which browser you present

By default a request presents the latest Google Chrome. Some targets accept one browser and refuse another, so `foura_single` and `foura_proxy` let you pick:

```jsonc
{
  "method": "GET",
  "url": "https://example.com",
  "browser": "Firefox",
  "os": "Windows"
}
```

- `browser` - `Chrome`, `Edge`, `Safari`, `Firefox`, or `Tor`.
- `os` - `Windows`, `macOS`, `Android`, or `iOS`. A family name accepts any of its versions; the exact labels in the catalogue narrow further.
- `version` - any version the catalogue lists for that browser. The newest match wins when several fit.
- `profile` - an exact id from the catalogue, when you already have one.

The full catalogue is public at [api.foura.ai/api/profiles](https://api.foura.ai/api/profiles), no key required, and its `default` field names the profile a request gets when you ask for nothing. Selection needs `unblocker` on, which is the default. A combination that does not exist returns an error listing what is available, so a request is never quietly sent as a browser you did not choose.

### `foura_proxy` - rotating proxies with retry

Same target shape as `foura_single`, but routed through rotating proxies with automatic retry on failure. Use it when a direct request is blocked or when the target requires a specific exit country.

```jsonc
{
  "maxTries": 5,
  "exitCountries": ["CZ", "GB"],
  "request": {
    "method": "GET",
    "url": "https://example.com/pricing",
    "browser": "Chrome",
    "os": "Windows"
  }
}
```

`structuredContent` adds `proxy` (the encoded ID of the proxy that succeeded) and `total` (outer timing including selection and retries). When the rotation had to move to another browser to get an answer, `profile` names the catalogue profile it settled on; pass it as `profile` to present the same browser on the next call. `exitCountries` is optional: values are trimmed, uppercased, and deduplicated; proxies with unknown exits are excluded; the request never falls back to an unrequested country. Selection uses the latest available country metadata, normally updated within ten minutes, and a scoped success returns that value as `exitCountry`. If no eligible proxy matches, the result uses `code: "no_eligible_proxy"`.

The inner `request` takes the same browser-profile fields as `foura_single`: `browser`, `os`, `version`, or an exact `profile`.

**`exitClass` - for a target the standard pool cannot reach.** Set `exitClass: "premium"` and the request may escalate to a premium exit instead of only rotating within the standard pool. It is an allowance, not an instruction: the standard pool still races for the answer and usually wins, and a request it answers before any premium exit is tried costs no premium traffic. Once a premium exit has been tried, the traffic it carried counts toward your premium allowance even if that attempt failed; an attempt still running when another exit answered is stopped and not counted. The response reports `exitClass` back, `premium` or `standard`, so you can see per request which one served you. `standard` is also the answer once the premium traffic in your plan is spent, and it is a normal result, not an error. `exitClass: "standard"` forbids escalation outright. On a plan without premium exits the call is refused with `code: "plan_limit_premium"`.

**`attemptReport` - why a rotation ran out of tries.** Every failed `foura_proxy` result carries it beside the error. `summary` is one sentence; the counts underneath separate causes with opposite fixes: `noResponse` (the exit never answered), `defense` (a bot check was recognised, named in `vendors`), `contentRejected` (HTTP 200, no bot check, rejected only by your own `validate.data`), `statusRejected`, and `other`. `profilesTried` lists the browsers the task sent, in first-use order, with `default` meaning the request went out exactly as written. A high `contentRejected` means the pages arrived and your own rule threw them away: fetch one with `foura_single` and no `validate`, look at it, and rewrite the rule.

For difficult WAF challenges, use `maxTries: 25-30`. For a country allowlist, set `exitCountries` instead of increasing attempts. If the target needs JavaScript rendering, pass the returned `proxy` ID to `foura_browser.proxy`.

### `foura_browser` - full browser session

A real browser session. JavaScript runs, the DOM finishes rendering, cookies come back with the response. Use it when the page is a single-page app, when content lazy-loads after first paint, or when there's an anti-bot challenge that needs a real browser to clear.

```jsonc
{
  "url": "https://example.com/spa",
  "timeout_ms": 15000,
  "checkText": "data-table"
}
```

Use this when an HTTP response isn't enough. `checkText` validates the rendered HTML once navigation completes; it doesn't wait or poll. If the substring is missing, the call fails with an error envelope. This catches pages that return 200 without the content you need. `unblocker` defaults to `true` and handles supported anti-bot or captcha challenges along the way. Set it to `false` to return the page exactly as it loads, challenge included.

`structuredContent` shape is intentionally different from single/proxy: `{status, headers (object, not array), body (not data), cookies (full browser cookie shape), userAgent}`.

### `foura_serp` - Google search results

Search Google and get the result page as JSON: organic results with the addresses they lead to, Google's AI Overview, ads, related searches, people also ask and the other blocks on the page. Use it to find pages, then read one with `foura_auto`.

```jsonc
{
  "q": "coffee grinder",
  "country": "us",
  "language": "en",
  "freshness": "month"
}
```

A search takes tens of seconds, often 30 to 90. The tool sends `timeout_ms: 85000` unless you set it, and reports progress every 10 seconds to clients that ask for it. Keep your client's tool timeout above `timeout_ms`: a search your client abandons after it reached Google still counts. Your plan counts searches, not credits, and `boost: 2` gets the result addresses faster and counts as two searches. `search_information.next_page` names the next page to ask for. Every field is described in the [SERP API docs](https://foura.ai/docs/api/serp).

### `foura_send` - send data to a site

Post a form, call an API that takes a JSON body, update or delete. The read tools take only GET, HEAD and OPTIONS; anything that sends data goes through this tool.

```jsonc
{
  "method": "POST",
  "url": "https://api.example.com/v1/search",
  "headers": [["Content-Type", "application/json"]],
  "data": { "query": "coffee grinder" }
}
```

The request leaves from one exit, with no proxy rotation and no fallback ladder, so a request that places an order or posts a message is not sent through several exits. It is repeated once only when the site refuses it with 401, 403 or 429 and sets cookies, and then with those cookies. Pass a proxy ID from `foura_proxy` to send from the exit that already opened the site.

### `foura_next_part` - the rest of a long page

Reads the next part of a page that another tool returned in parts. Pass the `payload_id` and `start` from that result's `next`:

```jsonc
{
  "payload_id": "<next.payload_id from the previous result>",
  "start": 40000
}
```

It sends no request to the site and spends no credits. A part that is not the last carries its own `next`. Parts are kept for one hour and only the key that fetched the page can read them; after that the call returns `code: "not_found"`, and the page has to be fetched again with the tool that got it.

## Built-in Prompts

Six workflow templates surfaced under `/prompts` in your MCP client. They orchestrate one or more tools without you spelling out the steps.

| Prompt | Arguments | What it does |
|---|---|---|
| `smart_fetch` | `url, must_contain?, extract?` | Pick the method, handle bot protection, and return or extract content |
| `scrape_product_page` | `url` | Extract title, price, image, stock, and SKU as JSON in a browser session |
| `extract_article` | `url` | Fetch an article, retry through a proxy if needed, and remove page chrome |
| `monitor_pricing` | `url, target_price?` | Fetch the current price and compare it with a target |
| `check_endpoint_health` | `url, expected_text?` | Validate reachability, status, content, and timing |
| `bulk_fetch_urls` | `urls` (comma-separated) | Fetch URLs in parallel, retry blocked ones, and return metadata |

Each prompt arrives as a templated user message your LLM executes with the right tools. The full prompt text enters the context only when you invoke it.

Full recipe text + manual fallback prompts: [foura.ai/docs/mcp/recipes](https://foura.ai/docs/mcp/recipes). For the full error code list, see [foura.ai/docs/mcp/errors](https://foura.ai/docs/mcp/errors).

## Authentication

Use `FOURA_API_KEY` in stdio mode or an `Authorization: Bearer pk_live_...` header with the hosted endpoint. One key authenticates every tool.

Keys are managed in the [dashboard](https://foura.ai/dashboard/#api-keys), where you can create, reveal, rotate, or deactivate them. See [foura.ai/docs/getting-started/authentication](https://foura.ai/docs/getting-started/authentication) for the full key-management walkthrough.

## Error envelope - typed contract for agent retries

Every error a tool returns itself (`isError: true`) carries a `structuredContent` envelope with at least `code` and `error`, and `service` on every tool except `foura_next_part`:

```jsonc
{
  "service": "single" | "proxy" | "browser" | "auto" | "serp",
  "code": "ssrf_blocked" | "auth_failed" | "rate_limited" | ...,
  "error": "Human-readable message"
}
```

`service` is the 4A service that handled the call: the tool's name without `foura_`, and `single` on `foura_send`. `foura_next_part` only reads what 4A already stored, so its errors carry `code` and `error` alone. Arguments that a tool's own input schema rejects are the one exception to the envelope: they come back as text only, starting `Input validation error`, with no `code`.

Where the upstream returned a status, you also get `status` (HTTP code) and on rate-limit / capacity errors the 4A API envelope adds `retryAfter`, `current.{concurrency, rpm}`, `limits.{maxConcurrency, maxRpm}`.

The text of a failed call ends with a line `Code: <code>.` and, for a plan limit, a refused key, a strict country scope or a temporary refusal, one sentence on what to do next, so a client that shows the model only the text still gets the code.

| `code` | When | Retry safe? |
|---|---|---|
| `ssrf_blocked` | The target is a private or reserved address, the URL is not http(s), or its host name did not resolve | No - only public URLs work |
| `upstream_non_json` | 4A's API answered with a body that is not JSON | Maybe - investigate |
| `output_validation_failed` | The response did not match the tool's `outputSchema`, or the call could not run at all (no API key configured, API unreachable) | Maybe - check the setup, then report |
| `bad_request` (400) | 4A's API rejected the arguments, the URL points at 4A's own API, the URL has an unencoded space, or `proxy` names an exit the call cannot use. Nothing is fetched or charged | No - fix the arguments |
| `auth_failed` (401) | The 4A API key is missing, invalid, or deactivated (not the target site's credentials) | No - fix the 4A key |
| `forbidden` (403) | The target answered 403 and your `validate` rejected it | No, or switch to `foura_proxy` |
| `not_found` (404) | The target or endpoint does not exist; on `foura_next_part`, the page is no longer stored | No |
| `rate_limited` (429) | The platform's shared per-minute allowance, or a 429 from the target that your `validate` rejected | Yes - wait `retryAfter`, otherwise back off |
| `at_capacity` (503) | The concurrency cap, or the service is switched off for maintenance | Yes - wait `retryAfter` |
| `service_disabled` (503) | Reserved: maintenance arrives as `at_capacity`, a tool your plan lacks as `plan_limit_feature` | Contact support |
| `service_unavailable` (503) | Another 503 from upstream | Yes - short backoff |
| `upstream_error` (`>=500` or 0) | The target answered with a server error or never answered, or 4A's service did not answer in time | Yes - exponential backoff |
| `upstream_client_error` (4xx) | Another 4xx | Usually no |
| `upstream_unknown` | The request ran but produced no accepted answer: on `foura_single` the target never answered; on any tool your `validate` rejected a 2xx or 3xx | Investigate `status` and `error` |
| `no_eligible_proxy` | No proxy matches the strict `exitCountries` scope | Retry later; change the scope only on purpose |
| `plan_limit_*` (403/429) | Your own 4A plan refused the call, not the target | Only `retryAfter` clears it - see below |

A `plan_limit_` code names which of your plan's limits refused the call: `credits`, `bandwidth`, `rate`, `concurrency`, `browser_daily`, `premium`, `feature`, or `serp` (searches). It is not the target blocking you, so retrying the same work through another tool spends the rest of the allowance for nothing. Wait out `retryAfter` where there is one, or change the plan.

LLM agents can read `code` directly for retry logic without parsing prose. Every case in full: [foura.ai/docs/mcp/errors](https://foura.ai/docs/mcp/errors). The same envelope at the REST API layer: [foura.ai/docs/api/errors](https://foura.ai/docs/api/errors).

### What every result carries

Beside the tool's own fields, each result reports what the call cost and how to trace it:

- `credits` - credits this call spent, on failures as well, because the work was done either way;
- `request_id` - 4A's id for the call. Quote it in a support request;
- `exitClass` - `premium` when a premium exit served the call. On `foura_single` and `foura_browser` that happens when `proxy` replays a premium exit that `foura_proxy` or `foura_auto` found; on `foura_proxy` and `foura_auto` it is reported whenever the request named an `exitClass`.

## Combining the tools - reuse the same exit

The lower-level tools compose. `foura_proxy` returns the base36 ID of the exit it used. Pass that ID into `foura_single.proxy` or `foura_browser.proxy` to reuse the same exit for the next request.

```jsonc
// 1. Find a working exit. Difficult protected targets may need maxTries:25-30.
const r = await foura_proxy({
  maxTries: 30,
  request: { method: "GET", url: "https://probe.example.com" }
});
// Returns { status: 200, proxy: "4DZ3VE", ... }

// 2. Reuse it for follow-up HTTP
await foura_single({ method: "GET", url: "https://target/api", proxy: r.proxy });

// 3. Or render JavaScript through the same exit.
await foura_browser({ url: "https://target/spa", proxy: r.proxy });
```

For a protected JavaScript page, find a working route with `foura_proxy` before calling `foura_browser`. Starting in the browser can return the challenge page before the real content loads.

To choose a different proxy on the next `foura_proxy` call, pass the previous ID as `ignoreProxies: ["4DZ3VE"]`. The `proxy` field on `foura_single` and `foura_browser` also accepts raw URLs (`http://host:port`, `socks5://...`) if you have your own list.

## Large responses - `offload_large`

This section is about `format: "html"`; markdown and text come in parts, as above.

For clients that read MCP resources (claude.ai, Claude Desktop through claude.ai, and Claude Code), a body of 40 KB or more is returned as a `resource_link`, so a large page does not overflow the tool-result limit (the body is in the result twice, as text and as `structuredContent`, and claude.ai caps one result at about 150,000 characters). The client reads the body with `resources/read` when it needs it. The resource remains available for one hour. Other clients get the body inline, as before.

- `offload_large: true` returns a body of 20 KB or more as a `resource_link` in any client.
- `offload_large: false` always returns the body inline, whatever its size. Use it if your client cannot read `resource_link` blocks.

```jsonc
{
  "method": "GET",
  "url": "https://en.wikipedia.org/wiki/Web_scraping",
  "offload_large": false   // always inline
}
```

Only the API key that created an offloaded resource can read it back.

## Limits and responsible use

- **Private targets are refused.** Requests to private or reserved addresses are blocked at the MCP layer. Only public-internet hosts are forwarded.
- **Rate limits** are enforced by the 4A API per service. Concurrency + RPM. Details at [foura.ai/docs/api/rate-limits](https://foura.ai/docs/api/rate-limits).

Use 4A only for public content you are authorized to access and in accordance with the target site's terms and applicable law.

## Run it yourself

Run the stdio server directly from npm with `npx -y @fouradata/mcp`, or build the included [`Dockerfile`](./Dockerfile) for the Streamable HTTP transport.

Configurable environment:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3076` | HTTP listen port |
| `FOURA_API_BASE` | `https://api.foura.ai/api` | Upstream 4A REST base URL |
| `FOURA_MCP_PAYLOADS_DIR` | `/data/payloads` | Where offloaded responses are cached on disk |
| `FOURA_MCP_KEEPALIVE_MS` | `15000` | HTTP transport: interval of the keepalive comments on an answer stream while a tool runs |

See [DEVELOPMENT.md](./DEVELOPMENT.md) for the local build and test workflow.

## License

MIT. See [`LICENSE`](./LICENSE).

## Links

- 4A (web scraping API): <https://foura.ai>
- MCP server page: <https://foura.ai/mcp>
- Source (GitHub): <https://github.com/fouradata/mcp>
- npm package: <https://www.npmjs.com/package/@fouradata/mcp>
- API documentation: <https://foura.ai/docs>
- MCP server reference: <https://foura.ai/docs/mcp/server>
- MCP error codes: <https://foura.ai/docs/mcp/errors>
- MCP recipes: <https://foura.ai/docs/mcp/recipes>
- REST API errors: <https://foura.ai/docs/api/errors>
- MCP specification: <https://modelcontextprotocol.io>
- Get a key: <https://foura.ai/dashboard/#api-keys>
