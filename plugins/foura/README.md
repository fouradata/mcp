# 4A for Claude

Live web data for Claude: read any public web page through smart HTTP, rotating proxies or a full browser, follow
the API a JavaScript page calls, and search Google, signed in with your 4A (FourA) account.

The plugin connects Claude to the hosted 4A MCP server at `https://mcp.foura.ai/mcp` and adds a skill that tells
Claude which of the seven tools to use for each kind of task.

## Install

### claude.ai, Claude Desktop and Cowork

1. In claude.ai in your browser, open Customize > Plugins and select Add > Add marketplace.
2. Enter `fouradata/mcp`, open 4A and add it.
3. On the 4A plugin page, connect 4A under Connectors and sign in to 4A in your browser.

Added from claude.ai, the plugin is on your account, so it is also in Claude Desktop, Cowork, the Claude mobile app and
Claude Code. If Claude Desktop shows 4A as Installed locally, it is on that computer only: add it once from claude.ai.

To install from a file instead, download `foura-claude-plugin.zip` from the
[latest release](https://github.com/fouradata/mcp/releases/latest) and use Add > Upload plugin.

### For a whole Team or Enterprise organization

An Owner uploads `foura-claude-plugin.zip` in Organization settings > Plugins (Add > Upload a plugin) and picks who
gets it, then adds the connector in Organization settings > Connectors (Add > Custom > Web) with the URL
`https://mcp.foura.ai/mcp`. Each member signs in to 4A with their own account the first time they use it.

### Claude Code

```
claude plugin marketplace add fouradata/mcp
claude plugin install foura@fouradata
```

Run `/mcp` in Claude Code and sign in to 4A in your browser.

When you sign in, you choose which API key the connection uses and whether Claude may send data to sites, and you can
disconnect it any time under Connected apps in the 4A dashboard. No key is pasted or stored by the plugin.

## What it sends

Each tool call sends the URL or search you asked for, and any headers, body or settings you pass, to 4A's API with
the key you chose when you signed in. 4A fetches the page or runs the search and returns the result. Calls spend credits, or searches for
`foura_serp`, from your 4A plan. Privacy policy: https://foura.ai/privacy

## Tools

`foura_auto`, `foura_single`, `foura_proxy`, `foura_browser` and `foura_serp` read; `foura_send` sends data; `foura_next_part`
reads the next part of a long page at no cost. Full reference:
https://foura.ai/docs/mcp/server
