import type { McpServer } from "@modelcontextprotocol/server";

type ToolResult = {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: unknown;
};

export function withResultText<T>(result: T): T {
  const r = result as ToolResult;
  if (!r || r.isError === true || r.structuredContent === undefined || !Array.isArray(r.content)) return result;
  const at = r.content.findIndex((c) => c.type === "text");
  const first = r.content[at];
  if (!first) return result;
  const content = r.content.slice();
  content[at] = { ...first, text: `${first.text ?? ""}\n\n${JSON.stringify(r.structuredContent)}` };
  return { ...r, content } as T;
}

export function textMirroredTools(server: McpServer): McpServer {
  const register = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  const wrapped = (name: unknown, config: unknown, cb: (...args: unknown[]) => unknown) =>
    register(name, config, async (...args: unknown[]) => withResultText(await cb(...args)));
  server.registerTool = wrapped as unknown as McpServer["registerTool"];
  return server;
}
