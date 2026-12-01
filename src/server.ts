import { McpServer } from "@modelcontextprotocol/server";
import { registerSingleTool } from "./tools/single.js";
import { registerProxyTool } from "./tools/proxy.js";
import { registerBrowserTool } from "./tools/browser.js";
import { registerAutoTool } from "./tools/auto.js";
import { registerSerpTool } from "./tools/serp.js";
import { registerSendTool } from "./tools/send.js";
import { canSendData, isOAuthRequest } from "./auth.js";
import { registerResourceHandler } from "./resources.js";
import { registerPrompts } from "./prompts.js";
import { textMirroredTools } from "./result.js";

const SHARED_LIST_CACHE = { ttlMs: 3_600_000, cacheScope: "public" } as const;
const PRIVATE_LIST_CACHE = { ttlMs: 3_600_000, cacheScope: "private" } as const;

export function createServer(): McpServer {
  const listCache = isOAuthRequest() ? PRIVATE_LIST_CACHE : SHARED_LIST_CACHE;
  const server = new McpServer({
    name: "foura-mcp",
    title: "FourA",
    version: "0.11.0",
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
      "server/discover": listCache,
      "tools/list": listCache,
      "prompts/list": listCache,
      "resources/templates/list": listCache,
    },
  });

  textMirroredTools(server);
  registerSingleTool(server);
  registerProxyTool(server);
  registerBrowserTool(server);
  registerAutoTool(server);
  registerSerpTool(server);
  if (canSendData()) registerSendTool(server);
  registerResourceHandler(server);
  registerPrompts(server);

  return server;
}
