import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { dialectNeutral } from "../schema.js";
import { readPayloadText } from "../resources.js";
import { readPart } from "../readable.js";

const nextPartInputShape = {
  payload_id: z
    .string()
    .regex(/^[0-9a-f-]{36}$/i)
    .describe("next.payload_id from the previous result."),
  start: z.number().int().min(0).describe("next.start from the previous result."),
};

const nextPartOutputShape = {
  payload_id: z.string().optional(),
  start: z.number().int().optional(),
  data: z.string().optional(),
  total_chars: z.number().int().optional(),
  next: z
    .object({ payload_id: z.string(), start: z.number().int() })
    .optional(),
  format: z.enum(["markdown", "text"]).optional(),
  code: z.string().optional(),
  error: z.string().optional(),
};

export function registerNextPartTool(server: McpServer): void {
  server.registerTool(
    "foura_next_part",
    {
      title: "Next part of a page",
      description:
        "Read the next part of a page a FourA tool already fetched: pass its next.payload_id and next.start. " +
        "Free, no new request; parts are kept one hour.",
      inputSchema: dialectNeutral(z.object(nextPartInputShape)),
      outputSchema: dialectNeutral(z.object(nextPartOutputShape)),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (input) => {
      const stored = await readPayloadText(input.payload_id);
      if (stored === null) {
        const error = "That page is no longer stored (parts last one hour) or belongs to another key. Fetch the page again.";
        return {
          isError: true,
          content: [{ type: "text", text: `FourA next part - ${error}` }],
          structuredContent: { code: "not_found", error },
        };
      }
      const part = readPart(stored.text, input.start);
      const left = part.next === null ? "last part" : `more from ${part.next}`;
      return {
        content: [{ type: "text", text: `part from ${part.start} of ${part.total} chars · ${left}` }],
        structuredContent: {
          payload_id: input.payload_id,
          start: part.start,
          data: part.text,
          total_chars: part.total,
          format: stored.mimeType === "text/markdown" ? ("markdown" as const) : ("text" as const),
          ...(part.next !== null ? { next: { payload_id: input.payload_id, start: part.next } } : {}),
        },
      };
    },
  );
}
