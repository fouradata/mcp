import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ListToolsResult } from "@modelcontextprotocol/sdk/types.js";
import { registerSingleTool } from "./tools/single.js";
import { registerProxyTool } from "./tools/proxy.js";
import { registerBrowserTool } from "./tools/browser.js";
import { registerAutoTool } from "./tools/auto.js";
import { registerResourceHandler } from "./resources.js";
import { registerPrompts } from "./prompts.js";

type RawRequestHandler = (request: unknown, extra: unknown) => Promise<unknown>;

function withoutDialectMarker<T>(schema: T): T {
  if (Array.isArray(schema)) {
    return schema.map((entry) => withoutDialectMarker(entry)) as unknown as T;
  }
  if (schema !== null && typeof schema === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(schema)) {
      if (key === "$schema") continue;
      cleaned[key] = withoutDialectMarker(value);
    }
    return cleaned as T;
  }
  return schema;
}

function publishDialectNeutralToolSchemas(server: McpServer): void {
  const handlers = (server.server as unknown as {
    _requestHandlers: Map<string, RawRequestHandler>;
  })._requestHandlers;
  const listTools = handlers.get("tools/list");
  if (!listTools) {
    throw new Error("tools/list has no handler to wrap: tool registration changed shape");
  }

  server.server.setRequestHandler(ListToolsRequestSchema, async (request, extra) => {
    const result = (await listTools(request, extra)) as ListToolsResult;
    return {
      ...result,
      tools: result.tools.map((tool) => ({
        ...tool,
        inputSchema: withoutDialectMarker(tool.inputSchema),
        ...(tool.outputSchema ? { outputSchema: withoutDialectMarker(tool.outputSchema) } : {}),
      })),
    };
  });
}

export function createServer(): McpServer {
  const server = new McpServer({
    name: "foura-mcp",
    title: "FourA",
    version: "0.8.4",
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
  });

  registerSingleTool(server);
  registerProxyTool(server);
  registerBrowserTool(server);
  registerAutoTool(server);
  registerResourceHandler(server);
  registerPrompts(server);
  publishDialectNeutralToolSchemas(server);

  return server;
}
