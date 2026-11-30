# FourA for Claude

Live web data for Claude: read any public web page through smart HTTP, rotating proxies or a full browser, follow
the API a JavaScript page calls, and search Google, all with one FourA API key.

The plugin connects Claude to the hosted FourA MCP server at `https://mcp.foura.ai/mcp` and adds a skill that tells
Claude which of the six tools to use for each kind of task.

## Install

```
claude plugin marketplace add fouradata/mcp
claude plugin install foura@fouradata
```

Claude Code asks for your FourA API key when the plugin is enabled and keeps it in secure storage. Create a key at
https://foura.ai/dashboard#api-keys.

## What it sends

Each tool call sends the URL or search you asked for, and any headers, body or settings you pass, to FourA's API with
your key. FourA fetches the page or runs the search and returns the result. Calls spend credits, or searches for
`foura_serp`, from your FourA plan. Privacy policy: https://foura.ai/privacy

## Tools

`foura_auto`, `foura_single`, `foura_proxy`, `foura_browser` and `foura_serp` read; `foura_send` sends data. Full reference:
https://foura.ai/docs/mcp/server
