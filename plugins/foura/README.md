# FourA for Claude

Live web data for Claude: read any public web page through smart HTTP, rotating proxies or a full browser, follow
the API a JavaScript page calls, and search Google, signed in with your FourA account.

The plugin connects Claude to the hosted FourA MCP server at `https://mcp.foura.ai/mcp` and adds a skill that tells
Claude which of the seven tools to use for each kind of task.

## Install

```
claude plugin marketplace add fouradata/mcp
claude plugin install foura@fouradata
```

Run `/mcp` in Claude Code and sign in to FourA in your browser. You choose which API key the connection uses and
whether Claude may send data to sites, and you can disconnect it any time under Connected apps in the FourA dashboard.
No key is pasted or stored by the plugin.

## What it sends

Each tool call sends the URL or search you asked for, and any headers, body or settings you pass, to FourA's API with
the key you chose when you signed in. FourA fetches the page or runs the search and returns the result. Calls spend credits, or searches for
`foura_serp`, from your FourA plan. Privacy policy: https://foura.ai/privacy

## Tools

`foura_auto`, `foura_single`, `foura_proxy`, `foura_browser` and `foura_serp` read; `foura_send` sends data; `foura_next_part`
reads the next part of a long page at no cost. Full reference:
https://foura.ai/docs/mcp/server
