# Using the FourA MCP with Claude

Setup notes specific to Claude Desktop, Claude Code, and the Claude API. For the full tool and
prompt reference see [README.md](./README.md) and [AGENTS.md](./AGENTS.md).

## Claude Code

```bash
export FOURA_API_KEY=pk_live_...
claude mcp add foura -- npx -y @fouradata/mcp
```

Or connect to the hosted endpoint (Streamable HTTP):

```bash
claude mcp add --transport http foura https://mcp.foura.ai/mcp --header "Authorization: Bearer pk_live_..."
```

## claude.ai, Claude Desktop and Claude mobile

Add a custom connector in claude.ai (Customize > Connectors > Add custom connector) with the URL
`https://mcp.foura.ai/mcp`. Choose **Sign in now** and **Use Claude's published identity**, sign in
to FourA, pick the API key and whether Claude may send data, then Allow. The connector is then
available in claude.ai, Claude Desktop and the Claude mobile app. In Claude Code the same sign-in
works with `claude mcp add --transport http foura https://mcp.foura.ai/mcp` and then `/mcp`.

## Claude Desktop with a local server

Add this to `claude_desktop_config.json` (Settings -> Developer -> Edit Config):

```json
{
  "mcpServers": {
    "foura": {
      "command": "npx",
      "args": ["-y", "@fouradata/mcp"],
      "env": { "FOURA_API_KEY": "pk_live_..." }
    }
  }
}
```

**Gotcha:** fully quit Claude Desktop (`Cmd+Q` on macOS) before editing the config. If it is
still running, it overwrites your edits with its in-memory config on exit.

Pages come as markdown by default; a long one comes in parts of up to 40,000 characters, and `foura_next_part` reads the next part at no cost. With `format: "html"`, claude.ai and Claude Code get a body of 40 KB or more as a `resource_link` that Claude reads with `resources/read`.
Pass `offload_large: false` to always get it inline.

## What you get

Seven tools (`foura_auto`, `foura_single`, `foura_proxy`, `foura_browser`, `foura_serp`, `foura_send`, `foura_next_part`) and six
prompts under `/prompts`. The five that read are read-only, so Claude clients that auto-approve trusted
read-only tools call them without a per-request confirmation prompt; `foura_send`, which sends data, asks
first. Start with `foura_auto` - give it a URL and
it returns the page, choosing the fetch method for you.

---

FourA: https://foura.ai | MCP server: https://foura.ai/mcp | Docs: https://foura.ai/docs/mcp/server
