import { request } from "undici";
import { z } from "zod";
import { AutoAttemptReportSchema, CookieSchema, DefenseSchema, DefensesSchema, ProxyErrorDetailsSchema, ProxyRequestEchoSchema, RecaptchaSchema, refusalShape } from "../wire.js";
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

const AUTO_API_URL =
  (process.env.FOURA_API_BASE ?? "https://api.foura.ai/api") + "/auto";

const AutoValidateSchema = z
  .object({
    status: z
      .object({
        accept: z.array(z.number().int()).optional().describe("HTTP status codes to treat as success"),
        fail: z.array(z.number().int()).optional().describe("HTTP status codes to treat as failure"),
      })
      .optional()
      .describe("Status-code validation: which HTTP status codes count as success (accept) or failure (fail)."),
    headers: z
      .object({
        accept: z
          .record(z.string(), z.string())
          .optional()
          .describe("Case-insensitive header substring rules. The response passes when at least one name/value pair matches."),
        fail: z
          .record(z.string(), z.string())
          .optional()
          .describe("Case-insensitive header substring rules that reject the response when any name/value pair matches."),
      })
      .optional()
      .describe("Header validation: pass when an accepted header matches, fail when a blocklisted header matches."),
    data: z
      .object({
        accept: z.array(z.string()).optional().describe("Case-sensitive substrings the final raw body must contain. Matched in the raw HTML, not the markdown or text you are shown: words that look adjacent on the page are often in separate tags there, so give one distinctive word per entry, not a phrase. Use this on protected targets to distinguish the real page from a challenge page."),
        fail: z.array(z.string()).optional().describe("Substrings the final raw body must not contain. Auto already turns away the challenge pages it recognizes; do not list a vendor's script or path names here, as real pages load them too."),
      })
      .optional()
      .describe("Body validation: pass when the body contains an expected substring (accept), fail when it contains a blocked one (fail)."),
  })
  .optional()
  .describe("Post-fetch response validation. When the response fails these checks foura_auto returns an error envelope.");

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

const AutoMetaSchema = z
  .object({
    rung: z.string().optional().describe("Which method delivered the content (e.g. probe / proxy / browser / cache). `cache` means a reusable session was used."),
    solved: z.boolean().optional().describe("True when a bot-defense was actively solved on the way to the content (vs. the target being open)."),
    attempts: z.number().optional().describe("Total fetch attempts made for this request."),
    credits: z.number().optional().describe("Total credits spent across all attempts."),
    attemptsByEngine: z.object({ single: z.number().optional(), proxy: z.number().optional(), browser: z.number().optional() }).optional(),
    browserRequests: z.number().optional(),
    exitClass: z.enum(["standard", "premium"]).optional(),
  });

const AutoSessionSchema = z
  .object({
    proxy: z.string().optional().describe("Opaque base36 exit id of the session (e.g. `4DZ3VE`) - pass it to foura_single.proxy or foura_browser.proxy to replay through the same exit. Never a raw IP."),
    cookies: z.array(CookieSchema).optional().describe("Cookie objects accumulated by the winning session. For foura_single, serialize their name/value pairs into a Cookie header; pass the array directly to foura_browser.cookies."),
    userAgent: z.string().optional().describe("User-Agent used by the winning session. Send it as a User-Agent header to foura_single or as foura_browser.userAgent."),
  });

const autoOutputShape = {
  ...readableOutputShape,
  ...refusalShape,
  status: z
    .number()
    .int()
    .optional()
    .describe("HTTP status code from the request that delivered the content. `0` means no HTTP response was received; check `error`."),
  headers: z
    .union([z.array(ResponseHeadersSchema), z.string(), z.record(z.string(), z.unknown())])
    .optional()
    .describe("Response headers from the successful request, as an array of objects. Each entry has `result.{version, code, reason}` plus header-name keys. The last entry is the final response."),
  data: z
    .unknown()
    .optional()
    .describe("Decoded response body of the delivered page. String by default; object when the body parsed as JSON. Omitted when offloaded."),
  meta: AutoMetaSchema.optional().describe("Completion details: rung, solved, attempts, and credits. Always present."),
  exitClass: z.enum(["standard", "premium"]).optional().describe("Which class of exit delivered, when the request named exitClass: premium or standard. `standard` means the standard pool delivered, which is also the answer once the premium allowance is spent. Neither is an error."),
  session: AutoSessionSchema.optional().describe("Reusable {proxy, cookies, userAgent} values for follow-up calls. For plain HTTP, call foura_single with session.proxy as proxy, session.userAgent as a User-Agent header, and session.cookies serialized as a Cookie header. To read an API the page itself calls, also send the page URL as a Referer header. For JavaScript, pass the three values to foura_browser fields. Present by default; send returnSession:false to omit."),
  offloaded_resource_uri: z.string().optional().describe("foura-mcp://payload/<uuid>. Pass this URI to resources/read to retrieve the offloaded body."),
  size_bytes: z.number().int().optional().describe("Total offloaded body size in bytes"),
  error: z.string().optional().describe("Human-readable error message when the request could not deliver content within the budget."),
  attempts: z.number().optional().describe("Total attempts when the request failed (also present inside `meta`)."),
  attemptReport: AutoAttemptReportSchema.optional(),
  body: z.unknown().optional(),
  cookies: z.array(CookieSchema).optional(),
  userAgent: z.string().optional(),
  defense: DefenseSchema.optional(),
  defenses: DefensesSchema.optional(),
  defenseSolved: z.boolean().optional(),
  recaptcha: RecaptchaSchema.optional(),
  proxy: z.string().optional(),
  total_time: z.union([z.number(), z.string(), z.null()]).optional(),
  total: z.number().optional(),
  request: ProxyRequestEchoSchema.optional(),
  details: z.union([ProxyErrorDetailsSchema, z.string()]).optional(),
  service: z.enum(["single", "proxy", "browser", "api", "auto"]).optional(),
  retryAfter: z.number().optional().describe("Seconds to wait before retrying a 429 or 503 response"),
  current: z
    .object({ concurrency: z.number().optional(), rpm: z.number().optional() })
    .optional()
    .describe("Caller's current usage at error time"),
  limits: z
    .object({ maxConcurrency: z.number().optional(), maxRpm: z.number().optional() })
    .optional()
    .describe("Per-service limits at error time"),
  credits: z.number().optional().describe("Credits this call spent. Reported on failures too: the work was done either way."),
  request_id: z.string().optional().describe("4A's id for this call, for a support request."),
  code: z
    .string()
    .optional()
    .describe("Stable error code for retry classification. auth_failed means the 4A API key was rejected; verify that key, not target-site credentials. Other codes: ssrf_blocked (a private or reserved address: tell the user only public URLs work; this server will not fetch it), upstream_non_json, output_validation_failed, bad_request (400), forbidden (403), not_found (404), rate_limited (429), at_capacity (503), service_disabled (503), service_unavailable (503), upstream_error (>=500), upstream_client_error (other 4xx), upstream_unknown (defensive). A plan_limit_* code is the caller's own 4A plan refusing (credits, bandwidth, rate, concurrency, browser_daily, premium, feature), not the target: wait out retryAfter or change the plan, never retry the same work through another tool."),
};

const autoInputShape = {
  url: z
    .string()
    .url()
    .describe("Public target URL. Private or reserved targets return `ssrf_blocked`. Use {ts} in the URL to insert the current Unix timestamp. Example: https://example.com/page."),
  method: z
    .enum(["GET", "HEAD", "OPTIONS"])
    .optional()
    .describe("GET (default), HEAD or OPTIONS. To send data with POST, PUT, PATCH or DELETE use foura_send."),
  headers: z
    .array(z.array(z.string()).length(2))
    .optional()
    .describe("Custom HTTP headers as [name, value] tuples. Example: [[\"Accept\", \"application/json\"], [\"Authorization\", \"Bearer ...\"]]"),
  validate: AutoValidateSchema,
  returnSession: z
    .boolean()
    .optional()
    .describe("Return reusable {proxy, cookies, userAgent} values for follow-up calls. Default true. Send false for a leaner response when you only need the content."),
  forceProxy: z
    .boolean()
    .optional()
    .describe("Require proxy routing for every target request. Default true. Send false to allow direct HTTP when suitable."),
  timeout_ms: z
    .number()
    .int()
    .min(5_000)
    .max(180_000)
    .optional()
    .describe("Total time budget in ms for the whole operation. Every attempt must fit inside it. Default 120000, max 180000."),
  ignoreProxies: z
    .array(z.string())
    .optional()
    .describe("Exits to avoid - base36 proxy IDs (like \"4DZ3VE\") or proxy URLs. Use this to rotate away from an exit that was just blocked."),
  followRedirects: z
    .number()
    .int()
    .min(0)
    .max(20)
    .optional()
    .describe("Follow up to N redirects for HTTP and proxy requests. Default 5; 0 means don't follow. Browser navigation handles redirects itself."),
  exitClass: z
    .enum(["standard", "premium"])
    .optional()
    .describe("Exit class the call may use, as on foura_proxy. premium lets auto escalate to a premium exit once the standard pool cannot reach the page; it needs a plan with premium exits, and the result's exitClass says which class delivered. standard never escalates; omit for no preference."),
  format: z.enum(FORMATS).optional().describe(FORMAT_DESCRIPTION),
  offload_large: z
    .boolean()
    .optional()
    .describe("Claude gets a body of 40 KB+ as a resource_link (read offloaded_resource_uri via resources/read); other clients inline. true: link from 20 KB; false: inline."),
};

async function guardHandler(
  service: "auto",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  outputSchema: z.ZodObject<any>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fn: () => Promise<any>,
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
          content: [{ type: "text", text: `4A ${service} - upstream response failed schema: ${issues}` }],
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
      content: [{ type: "text", text: `4A ${service} - internal error: ${msg}` }],
      structuredContent: {
        service,
        code: "output_validation_failed",
        error: `Tool handler crashed before producing a response: ${msg}`,
      },
    };
  }
}

export function registerAutoTool(server: McpServer): void {
  server.registerTool(
    "foura_auto",
    {
      title: "Smart fetch",
      description:
        "Give it a public URL and get the content back. Use it when only the content matters and not how " +
        "it is fetched: it escalates from a direct request to a rotating proxy to a full browser only as " +
        "far as the target forces, and returns the session that worked so the next call can replay it. " +
        "On protected targets, or whenever HTTP 200 may still be a challenge or an incomplete page, pass " +
        "validate.data.accept with a word unique to the real content, as it appears in the raw HTML; auto makes bounded attempts and " +
        "returns either validated content or a failure, and cannot guarantee a match. It owns its own " +
        "retry settings, so there is no maxTries here, and timeout_ms is the budget for every attempt " +
        "together rather than for one. What it cannot do is the reason to reach for another tool: a strict " +
        "exit country and a pinned exit live on foura_proxy (auto can only avoid exits, through " +
        "ignoreProxies, or escalate to a premium exit with exitClass); choosing which browser is presented to the target lives on foura_single " +
        "and foura_proxy; a scripted browser session lives on foura_browser. A request that names any of " +
        "those belongs there rather than here. One 4A API key authenticates every call, the result " +
        "reports the credits it spent, which is the sum of the attempts it made, and a refusal by your own " +
        "plan arrives as a plan_limit_ code with retryAfter rather than as a block by the target.",
      inputSchema: dialectNeutral(z.object(autoInputShape)),
      outputSchema: dialectNeutral(z.object(autoOutputShape)),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async (input) => guardHandler("auto", z.object(autoOutputShape), async () => {
      try {
        await assertPublicTarget(input.url);
      } catch (e) {
        if (e instanceof SsrfBlockedError) {
          return {
            isError: true,
            content: [{ type: "text", text: e.message }],
            structuredContent: { service: "auto" as const, code: "ssrf_blocked", error: e.message },
          };
        }
        throw e;
      }

      const { offload_large, format, ...rest } = input;
      const upstreamBody = { ...rest, method: rest.method ?? "GET" };

      const res = await request(AUTO_API_URL, {
        method: "POST",
        headers: {
          "X-API-Key": getApiKey(),
          "Content-Type": "application/json",
          "User-Agent": "foura-mcp/0.12.6 (auto)",
        },
        body: JSON.stringify(upstreamBody),
        headersTimeout: 200_000,
        bodyTimeout: 200_000,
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
              text: `4A auto - non-JSON response (${res.statusCode}): ${text.slice(0, 200)}${spendLabel(upstreamMeta)}`,
            },
          ],
          structuredContent: {
            ...upstreamMeta,
            service: "auto" as const,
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
          content: [{ type: "text", text: `4A auto error ${res.statusCode}: ${errMsg}${retryStr}${spendLabel(upstreamMeta)}` }],
          structuredContent: {
            ...upstreamMeta,
            ...e,
            service: "auto" as const,
            code: planCode ?? deriveCode(res.statusCode, e),
            status: typeof e.status === "number" ? e.status : res.statusCode,
            ...(retryAfter !== undefined ? { retryAfter } : {}),
          },
        };
      }

      const parsedObj = parsed as {
        status?: number;
        data?: unknown;
        headers?: unknown;
        meta?: unknown;
        session?: unknown;
        error?: unknown;
        attempts?: number;
      };

      if (typeof parsedObj.error === "string" && parsedObj.error.length > 0) {
        const innerStatus = typeof parsedObj.status === "number" ? parsedObj.status : 0;
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `4A auto - could not deliver content (status ${innerStatus}): ${parsedObj.error}${spendLabel(upstreamMeta, parsedObj.attempts ?? (parsedObj.meta as { attempts?: unknown } | undefined)?.attempts, (parsedObj.meta as { credits?: unknown } | undefined)?.credits)}`,
            },
          ],
          structuredContent: {
            ...upstreamMeta,
            ...(parsedObj as Record<string, unknown>),
            service: "auto" as const,
            code: innerStatus > 0 ? deriveCode(innerStatus, parsedObj as Record<string, unknown>) : "upstream_error",
            status: innerStatus,
          },
        };
      }

      const data = parsedObj.data;
      let bodyStr: string | null = null;
      if (typeof data === "string") bodyStr = data;
      else if (data && typeof data === "object") bodyStr = JSON.stringify(data);

      const statusLabel = parsedObj.status ?? "?";
      const meta = (parsedObj.meta ?? {}) as { rung?: string; credits?: number };
      const rungLabel = meta.rung ? ` · ${meta.rung}` : "";
      const creditLabel = typeof meta.credits === "number" ? ` · ${meta.credits}cr` : "";

      const readable = await readableResult({
        body: bodyStr,
        headers: parsedObj.headers,
        url: input.url,
        format: format as Format | undefined,
        offload: offload_large,
        envelope: { ...upstreamMeta, ...(parsedObj as Record<string, unknown>) },
        bodyField: "data",
        label: `${statusLabel} OK${rungLabel}${creditLabel}`,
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
            { type: "text", text: `${statusLabel} · offloaded ${sizeKb} KB${rungLabel}${creditLabel}` },
            { type: "resource_link", uri: stored.uri, name: stored.name, mimeType: stored.mimeType },
          ],
          structuredContent: {
            ...upstreamMeta,
            status: parsedObj.status,
            headers: parsedObj.headers,
            meta: parsedObj.meta,
            session: parsedObj.session,
            offloaded_resource_uri: stored.uri,
            size_bytes: stored.size,
          },
        };
      }

      const sizeKb = bodyStr ? (Buffer.byteLength(bodyStr, "utf8") / 1024).toFixed(1) : "0";
      return {
        content: [{ type: "text", text: `${statusLabel} OK · ${sizeKb} KB${rungLabel}${creditLabel}` }],
        structuredContent: { ...upstreamMeta, ...(parsedObj as Record<string, unknown>) },
      };
    }),
  );
}

export const __test = { deriveCode, ResponseHeadersSchema, AutoValidateSchema, autoInputShape, autoOutputShape, guardHandler, AUTO_API_URL };
