import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { dialectNeutral } from "../schema.js";
import { guardHandler, singleOutputShape, singleRequest, singleRequestShape } from "./single.js";

const sendInputShape = {
  method: z
    .enum(["POST", "PUT", "PATCH", "DELETE"])
    .describe("POST, PUT, PATCH or DELETE. To read a page use foura_single, foura_proxy or foura_auto."),
  url: singleRequestShape.url,
  headers: singleRequestShape.headers,
  data: z
    .union([z.string(), z.record(z.string(), z.unknown())])
    .optional()
    .describe("Request body. Strings sent as-is; objects auto-serialized to JSON. Example: {\"query\": \"hello\"}."),
  unblocker: singleRequestShape.unblocker,
  browser: singleRequestShape.browser,
  proxy: singleRequestShape.proxy,
  timeout_ms: singleRequestShape.timeout_ms,
  followRedirects: singleRequestShape.followRedirects,
  tryJsonData: singleRequestShape.tryJsonData,
  format: singleRequestShape.format,
  offload_large: singleRequestShape.offload_large,
};

export function registerSendTool(server: McpServer): void {
  server.registerTool(
    "foura_send",
    {
      title: "Send data to a site",
      description:
        "Send one HTTP request that carries data or changes something on the target: a form post, an API " +
        "that takes a JSON body, an update or a delete. Put the body in data and your headers and cookies " +
        "in headers, and pass a proxy id returned by foura_proxy to send from that same exit. The request " +
        "leaves from one exit with no rotation and no fallback ladder; it is repeated once only when the " +
        "target refuses it with 401, 403 or 429 and sets cookies, and then with those cookies. To read a " +
        "page use foura_single, foura_proxy or foura_auto instead. One FourA API key authenticates every " +
        "call, the result reports the credits it spent, and a refusal by your own plan arrives as a " +
        "plan_limit_ code with retryAfter rather than as a block by the target.",
      inputSchema: dialectNeutral(z.object(sendInputShape)),
      outputSchema: dialectNeutral(z.object(singleOutputShape)),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (input) => guardHandler(
      "single",
      z.object(singleOutputShape),
      () => singleRequest("send", "foura-mcp/0.12.3 (send)", input),
      "send",
    ),
  );
}

export const __test = { sendInputShape };
