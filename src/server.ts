import { McpServer } from "@modelcontextprotocol/server";
import { registerSingleTool } from "./tools/single.js";
import { registerProxyTool } from "./tools/proxy.js";
import { registerBrowserTool } from "./tools/browser.js";
import { registerAutoTool } from "./tools/auto.js";
import { registerSerpTool } from "./tools/serp.js";
import { registerSendTool } from "./tools/send.js";
import { registerResourceHandler } from "./resources.js";
import { registerPrompts } from "./prompts.js";

const SHARED_LIST_CACHE = { ttlMs: 3_600_000, cacheScope: "public" } as const;

export function createServer(): McpServer {
  const server = new McpServer({
    name: "foura-mcp",
    title: "FourA",
    version: "0.10.1",
    description:
      "Reliable web access for AI agents: smart HTTP, rotating proxies, and full-browser rendering.",
    websiteUrl: "https://foura.ai/mcp",
    icons: [
      {
        src: "https://foura.ai/logo/avatars/4a-transparent-indigo-512.png",
        mimeType: "image/png",
        sizes: ["512x512"],
      },
    ],
  }, {
    cacheHints: {
      "server/discover": SHARED_LIST_CACHE,
      "tools/list": SHARED_LIST_CACHE,
      "prompts/list": SHARED_LIST_CACHE,
      "resources/templates/list": SHARED_LIST_CACHE,
    },
  });

  registerSingleTool(server);
  registerProxyTool(server);
  registerBrowserTool(server);
  registerAutoTool(server);
  registerSerpTool(server);
  registerSendTool(server);
  registerResourceHandler(server);
  registerPrompts(server);

  return server;
}
