import { request } from "undici";
import { z } from "zod";
import { DefenseSchema, refusalShape } from "../wire.js";
import type { McpServer } from "@modelcontextprotocol/server";
import { getApiKey } from "../auth.js";
import { dialectNeutral } from "../schema.js";
import { assertPublicTarget, SsrfBlockedError } from "../safe-target.js";
import { storePayload, shouldOffload } from "../resources.js";
import { FORMATS, FORMAT_DESCRIPTION, lastContentType, readableOutputShape, readableResult, type Format } from "../readable.js";
import { readUpstreamMeta, planLimitCode, planRetryAfter, spendLabel } from "../upstream.js";

function deriveCode(status: number, envelope: Record<string, unknown>): string {
  if (status === 400) return "bad_request";
  if (status === 401) return "auth_failed";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status === 503) {
    if (envelope.current) return "at_capacity";
    const err = typeof envelope.error === "string" ? envelope.error : "";
    if (err.toLowerCase().includes("disabled")) return "service_disabled";
    return "service_unavailable";
  }
  if (status >= 500) return "upstream_error";
  if (status >= 400) return "upstream_client_error";
  return "upstream_unknown";
}

const SINGLE_API_URL =
  (process.env.FOURA_API_BASE ?? "https://api.foura.ai/api") + "/single/";

const SingleValidateSchema = z
  .object({
    status: z
      .object({
        accept: z.array(z.number().int()).min(1).optional().describe("HTTP status codes to treat as success"),
        fail: z.array(z.number().int()).min(1).optional().describe("HTTP status codes to treat as failure"),
      })
      .optional()
      .describe("Status-code validation: which HTTP status codes count as success (accept) or failure (fail)."),
    headers: z
      .object({
        accept: z
          .record(z.string(), z.string())
          .optional()
          .describe("Case-insensitive header substring rules. The response passes when at least one name/value pair matches across the redirect chain."),
        fail: z
          .record(z.string(), z.string())
          .optional()
          .describe("Case-insensitive header substring rules that reject the response when any name/value pair matches."),
      })
      .optional()
      .describe("Header validation: pass when an accepted header matches, fail when a blocklisted header matches."),
    data: z
      .object({
        accept: z.array(z.string()).min(1).optional().describe("Substrings the raw response body must contain. Matched in the raw HTML, not the markdown or text you are shown: words that look adjacent on the page are often in separate tags there, so give one distinctive word per entry, not a phrase."),
        fail: z.array(z.string()).min(1).optional().describe("Substrings the raw response body must not contain"),
      })
      .optional()
      .describe("Body validation: pass when the body contains an expected substring (accept), fail when it contains a blocked one (fail)."),
  })
  .optional()
  .describe("Post-fetch response validation. When the response fails these checks the tool returns an error envelope.");

const ResponseHeadersSchema = z
  .object({
    result: z
      .object({
        version: z.string().optional(),
        code: z.number().int().optional(),
        reason: z.string().optional(),
      })
      .optional(),
  })
  .catchall(z.union([z.string(), z.array(z.string())]));

const DefenseOutputSchema = DefenseSchema
  .optional()
  .describe("Present when the target ran a bot check. When solved is false the body may be a challenge page: retry with a different browser, os, or version, or move to foura_proxy or foura_browser.");

export const singleOutputShape = {
  ...readableOutputShape,
  ...refusalShape,
  details: z.string().optional(),
  status: z.number().int().optional().describe("HTTP status code from the target. `0` indicates the request failed before any HTTP response (DNS failure, connection refused, timeout) - check the `error` field for the underlying reason."),
  headers: z
    .union([z.array(ResponseHeadersSchema), z.string(), z.record(z.string(), z.unknown())])
    .optional()
    .describe("Response headers per redirect hop, as an array of objects. Each entry has `result.{version, code, reason}` plus arbitrary header-name keys whose values are strings (or arrays of strings for multi-value headers like Set-Cookie / Link). Last array entry is the final response."),
  data: z
    .unknown()
    .optional()
    .describe("Decoded response body. String by default; object when tryJsonData=true and the body parsed as JSON; serialized Buffer JSON shape (`{type:\"Buffer\", data:[byte, ...]}`, bytes 0-255) when returnBuffer=true - reconstruct with `Buffer.from(data.data)` in Node, `new Uint8Array(data.data)` elsewhere. Omitted when offloaded."),
  total_time: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .describe("Wall-clock request duration in seconds. Number when present; string in some variants; null when the request never started."),
  defense: DefenseOutputSchema,
  proxy: z.string().optional().describe("The exit the request used, when one was given."),
  offloaded_resource_uri: z.string().optional().describe("foura-mcp://payload/<uuid>. Pass this URI to resources/read to retrieve the offloaded body."),
  size_bytes: z.number().int().optional().describe("Total offloaded body size in bytes"),
  error: z.string().optional().describe("Human-readable error message"),
  service: z.enum(["single", "proxy", "browser", "api"]).optional(),
  retryAfter: z.number().optional().describe("Seconds to wait before retrying (429/503)"),
  current: z
    .object({ concurrency: z.number().optional(), rpm: z.number().optional() })
    .optional()
    .describe("Caller's current usage at error time"),
  limits: z
    .object({ maxConcurrency: z.number().optional(), maxRpm: z.number().optional() })
    .optional()
    .describe("Per-service limits at error time"),
  exitClass: z.enum(["standard", "premium"]).optional().describe("`premium` when a premium exit served this call, which happens when `proxy` replays one from foura_proxy or foura_auto."),
  credits: z.number().optional().describe("Credits this call spent. Reported on failures too: the work was done either way."),
  request_id: z.string().optional().describe("4A's id for this call, for a support request."),
  code: z.string().optional().describe("Stable error code for retry classification. auth_failed means the 4A API key was rejected; verify that key, not target-site credentials. Other codes: ssrf_blocked (a private or reserved address: tell the user only public URLs work; this server will not fetch it), upstream_non_json, output_validation_failed, bad_request (400), forbidden (403), not_found (404), rate_limited (429), at_capacity (503), service_disabled (503), service_unavailable (503), upstream_error (>=500), upstream_client_error (other 4xx), upstream_unknown (defensive). A plan_limit_* code is the caller's own 4A plan refusing (credits, bandwidth, rate, concurrency, browser_daily, premium, feature), not the target: wait out retryAfter or change the plan, never retry the same work through another tool."),
};

export const singleRequestShape = {
  url: z.string().url().describe("Public target URL. Private or reserved targets return `ssrf_blocked`. Use {ts} in the URL to insert the current Unix timestamp. Example: https://api.example.com/v1/users."),
  headers: z
    .array(z.array(z.string()).length(2))
    .optional()
    .describe("Custom HTTP headers as [name, value] tuples. Example: [[\"Accept\", \"application/json\"], [\"Referer\", \"https://google.com/\"]]"),
  unblocker: z
    .boolean()
    .optional()
    .describe("Send a full browser header set, including User-Agent and Sec-Ch-Ua. Default true. Set false for a plain HTTP request; profile selection needs it on and errors when it is off."),
  profile: z
    .string()
    .optional()
    .describe("Exact profile id from the public catalogue at https://api.foura.ai/api/profiles. Use browser/os/version when you do not have an id."),
  browser: z
    .string()
    .optional()
    .describe("Browser to present: Chrome, Edge, Safari, Firefox, or Tor. Omit every profile field and the request presents the latest Google Chrome."),
  os: z
    .string()
    .optional()
    .describe("Operating system to present: Windows, macOS, Android, or iOS. A family name accepts any of its versions."),
  version: z
    .string()
    .optional()
    .describe("Browser version to present, as listed in the catalogue. The newest match wins when several fit. An impossible combination returns an error listing what is available; no other browser is substituted."),
  proxy: z
    .string()
    .optional()
    .describe(
      "Optional proxy. Two forms: (1) URL `http://host:port` or `socks5://host:port`; " +
      "(2) base36 ID from foura_proxy (e.g. `4DZ3VE`) to reuse the same exit. For rotation, use foura_proxy.",
    ),
  timeout_ms: z.number().int().min(0).max(120_000).optional().describe("Overall request timeout in ms (max 120000, default 15000)"),
  connect_timeout_ms: z.number().int().min(0).max(120_000).optional().describe("Timeout in ms for establishing the TCP/TLS connection (0-120000). Omit to use the default."),
  accept_timeout_ms: z.number().int().min(0).max(120_000).optional().describe("Timeout in ms to receive the first response byte after the request is sent (0-120000). Omit for the default."),
  server_response_timeout_ms: z.number().int().min(0).max(120_000).optional().describe("Timeout in ms for the server to send the complete response (0-120000). Omit for the default."),
  dns_cache_timeout_sec: z.number().int().min(0).max(240).optional().describe("How long (seconds) to cache the target's resolved DNS (0-240). Omit for the default."),
  followRedirects: z
    .number()
    .int()
    .min(0)
    .max(20)
    .optional()
    .describe("Max number of redirects to follow (0-20). Omit to disable redirect following."),
  tryJsonData: z.boolean().optional().describe("If true, attempt JSON.parse on the response body. On success, `data` is the parsed value (typically object or array). On parse failure, `data` silently stays as the original string - no error, no warning. Set false (or omit) when you need to detect parse failures explicitly."),
  returnBuffer: z.boolean().optional().describe("Return raw bytes as a serialized Buffer JSON shape (`{type:\"Buffer\", data:[byte, ...]}`, bytes 0-255) instead of decoded string. Use for binary responses (images, protobuf). Reconstruct: `Buffer.from(data.data)` in Node, `new Uint8Array(data.data)` elsewhere."),
  validate: SingleValidateSchema,
  format: z.enum(FORMATS).optional().describe(FORMAT_DESCRIPTION),
  offload_large: z
    .boolean()
    .optional()
    .describe("Claude gets a body of 40 KB+ as a resource_link (read offloaded_resource_uri via resources/read); other clients inline. true: link from 20 KB; false: inline."),
};

const singleInputShape = {
  method: z
    .enum(["GET", "HEAD", "OPTIONS"])
    .optional()
    .describe("GET (default), HEAD or OPTIONS. To send data with POST, PUT, PATCH or DELETE use foura_send."),
  ...singleRequestShape,
};

export async function guardHandler(
  service: "single" | "proxy" | "browser",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  outputSchema: z.ZodObject<any>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fn: () => Promise<any>,
  label: string = service,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  try {
    const result = await fn();
    if (result?.structuredContent) {
      const parsed = outputSchema.safeParse(result.structuredContent);
      if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 5).map((i) =>
          `${i.path.join(".") || "(root)"}: ${i.message}`,
        ).join("; ");
        return {
          isError: true,
          content: [{ type: "text", text: `4A ${label} - upstream response failed schema: ${issues}` }],
          structuredContent: {
            service,
            code: "output_validation_failed",
            error: `Upstream response did not match the expected schema: ${issues}`,
          },
        };
      }
    }
    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      isError: true,
      content: [{ type: "text", text: `4A ${label} - internal error: ${msg}` }],
      structuredContent: {
        service,
        code: "output_validation_failed",
        error: `Tool handler crashed before producing a response: ${msg}`,
      },
    };
  }
}

export async function singleRequest(
  label: "single" | "send",
  userAgent: string,
  input: { url: string; offload_large?: boolean; format?: Format } & Record<string, unknown>,
) {
  try {
    await assertPublicTarget(input.url);
  } catch (e) {
    if (e instanceof SsrfBlockedError) {
      return {
        isError: true,
        content: [{ type: "text", text: e.message }],
        structuredContent: { service: "single" as const, code: "ssrf_blocked", error: e.message },
      };
    }
    throw e;
  }

  const { offload_large, format, ...upstreamBody } = input;

  const res = await request(SINGLE_API_URL, {
    method: "POST",
    headers: {
      "X-API-Key": getApiKey(),
      "Content-Type": "application/json",
      "User-Agent": userAgent,
    },
    body: JSON.stringify(upstreamBody),
  });

  const upstreamMeta = readUpstreamMeta(res.headers);

  const text = await res.body.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `4A ${label} - non-JSON response (${res.statusCode}): ${text.slice(0, 200)}${spendLabel(upstreamMeta)}`,
        },
      ],
      structuredContent: {
        ...upstreamMeta,
        service: "single" as const,
        code: "upstream_non_json",
        status: res.statusCode,
        error: `Upstream returned non-JSON (${res.statusCode}): ${text.slice(0, 200)}`,
      },
    };
  }

  if (res.statusCode < 200 || res.statusCode >= 300) {
    const e = parsed as Record<string, unknown>;
    const errMsg = typeof e.error === "string" ? e.error : "Unknown";
    const planCode = planLimitCode(e, res.headers);
    const retryAfter = typeof e.retryAfter === "number" ? e.retryAfter : planRetryAfter(e);
    const retryStr = typeof retryAfter === "number" ? ` · retry ${retryAfter}s` : "";
    return {
      isError: true,
      content: [{ type: "text", text: `4A ${label} error ${res.statusCode}: ${errMsg}${retryStr}${spendLabel(upstreamMeta)}` }],
      structuredContent: {
        ...upstreamMeta,
        ...e,
        service: "single" as const,
        code: planCode ?? deriveCode(res.statusCode, e),
        status: typeof e.status === "number" ? e.status : res.statusCode,
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      },
    };
  }

  const parsedObj = parsed as { data?: unknown; headers?: unknown; status?: number; total_time?: unknown; error?: unknown };

  if (typeof parsedObj.error === "string" && parsedObj.error.length > 0) {
    const innerStatus = typeof parsedObj.status === "number" ? parsedObj.status : 0;
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `4A ${label} - upstream failure (status ${innerStatus}): ${parsedObj.error}${spendLabel(upstreamMeta)}`,
        },
      ],
      structuredContent: {
        ...upstreamMeta,
        ...(parsedObj as Record<string, unknown>),
        service: "single" as const,
        code: deriveCode(innerStatus, parsedObj as Record<string, unknown>),
        status: innerStatus,
      },
    };
  }

  const data = parsedObj.data;
  let bodyStr: string | null = null;
  if (typeof data === "string") bodyStr = data;
  else if (data && typeof data === "object") bodyStr = JSON.stringify(data);

  const statusLabel = parsedObj.status ?? "?";
  const timeLabel = parsedObj.total_time !== undefined && parsedObj.total_time !== null
    ? `${parsedObj.total_time}s`
    : "-";

  const readable = await readableResult({
    body: bodyStr,
    headers: parsedObj.headers,
    url: input.url,
    format,
    offload: offload_large,
    envelope: { ...upstreamMeta, ...(parsedObj as Record<string, unknown>) },
    bodyField: "data",
    label: `${statusLabel} OK · ${timeLabel}`,
  });
  if (readable) return readable;

  const offload = bodyStr
    && shouldOffload(offload_large, Buffer.byteLength(bodyStr, "utf8"));

  if (offload && bodyStr) {
    const ct = lastContentType(parsedObj.headers) ?? "text/plain";
    const stored = await storePayload(bodyStr, ct, "response-body");
    const sizeKb = (stored.size / 1024).toFixed(1);
    return {
      content: [
        { type: "text", text: `${statusLabel} · offloaded ${sizeKb} KB · ${timeLabel}` },
        { type: "resource_link", uri: stored.uri, name: stored.name, mimeType: stored.mimeType },
      ],
      structuredContent: {
        ...upstreamMeta,
        status: parsedObj.status,
        headers: parsedObj.headers,
        total_time: parsedObj.total_time as string | number | null | undefined,
        offloaded_resource_uri: stored.uri,
        size_bytes: stored.size,
      },
    };
  }

  const sizeKb = bodyStr ? (Buffer.byteLength(bodyStr, "utf8") / 1024).toFixed(1) : "0";
  return {
    content: [{ type: "text", text: `${statusLabel} OK · ${sizeKb} KB · ${timeLabel}` }],
    structuredContent: { ...upstreamMeta, ...(parsedObj as Record<string, unknown>) },
  };
}

export function registerSingleTool(server: McpServer): void {
  server.registerTool(
    "foura_single",
    {
      title: "Single HTTP request",
      description:
        "Send one HTTP request and return the response. Use it for static pages, JSON APIs, and " +
        "server-rendered HTML, with your own headers and cookies. Set browser, os, or version " +
        "when a target refuses the default Chrome. Pass a proxy id returned by foura_proxy to leave " +
        "from that same exit. validate decides what counts as success, so a response it rejects comes " +
        "back as a failure instead of as content; the timeouts nest, with timeout_ms bounding the whole " +
        "request and the connect, accept and server_response ones bounding stages inside it. Switch to " +
        "foura_proxy when the response is blocked or the exit country matters, and to foura_browser when " +
        "the page needs JavaScript. One 4A API key authenticates every call, the result reports the " +
        "credits it spent, and a refusal by your own plan arrives as a plan_limit_ code with retryAfter " +
        "rather than as a block by the target.",
      inputSchema: dialectNeutral(z.object(singleInputShape)),
      outputSchema: dialectNeutral(z.object(singleOutputShape)),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async (input) => guardHandler("single", z.object(singleOutputShape), () =>
      singleRequest("single", "foura-mcp/0.12.7 (single)", { ...input, method: input.method ?? "GET" }),
    ),
  );
}

export const __test = { deriveCode, ResponseHeadersSchema, singleInputShape, singleOutputShape, guardHandler };
