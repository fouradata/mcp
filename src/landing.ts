export const LANDING_REDIRECT = "https://foura.ai/mcp";

export const LLMS_TXT = `# 4A MCP server

> Live web data for AI agents from 4A (FourA, foura.ai): read any public page through smart HTTP, rotating proxies or a full browser, follow a page's API, search Google, and send data with a separate tool. Seven tools, six prompts, one API key. Hosted at https://mcp.foura.ai/mcp (Streamable HTTP) and on npm as @fouradata/mcp (local stdio).

## Connect
- Hosted (Streamable HTTP): https://mcp.foura.ai/mcp. Sign in with your 4A account (claude.ai, Claude Desktop, Claude mobile, Claude Code), or send the header "Authorization: Bearer pk_live_..."
- Local (stdio): npx -y @fouradata/mcp with env FOURA_API_KEY
- Get an API key: https://foura.ai/dashboard#api-keys
- Setup for each client: https://foura.ai/mcp

## Tools
- foura_auto: the default. Give it a URL; it picks plain HTTP, rotating proxies or a full browser and returns the page
- foura_single: one fast HTTP request (static pages, JSON APIs)
- foura_proxy: rotating proxies with retry, for blocked or country-specific pages
- foura_browser: a full browser session with JavaScript rendering
- foura_serp: Google search results as JSON
- foura_send: sends data to a site (POST, PUT, PATCH, DELETE), the only tool that changes something
- foura_next_part: the next part of a long page another tool returned, at no cost

## Prompts
smart_fetch, scrape_product_page, extract_article, monitor_pricing, check_endpoint_health, bulk_fetch_urls

## Docs
- MCP server reference: https://foura.ai/docs/mcp/server
- Recipes: https://foura.ai/docs/mcp/recipes
- Error codes: https://foura.ai/docs/mcp/errors
- Source (GitHub, MIT): https://github.com/fouradata/mcp
- npm package: https://www.npmjs.com/package/@fouradata/mcp
`;
