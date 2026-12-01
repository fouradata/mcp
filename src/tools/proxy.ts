import { request } from "undici";
import { z } from "zod";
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

async function guardHandler(
  service: "single" | "proxy" | "browser",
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
          content: [{ type: "text", text: `FourA ${service} - upstream response failed schema: ${issues}` }],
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
      content: [{ type: "text", text: `FourA ${service} - internal error: ${msg}` }],
      structuredContent: {
        service,
        code: "output_validation_failed",
        error: `Tool handler crashed before producing a response: ${msg}`,
      },
    };
  }
}

const PROXY_API_URL =
  (process.env.FOURA_API_BASE ?? "https://api.foura.ai/api") + "/proxy/";

const ProxyValidateSchema = z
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
        accept: z.array(z.string()).min(1).optional().describe("Substrings the response body must contain to pass."),
        fail: z.array(z.string()).min(1).optional().describe("Substrings that, if present in the body, mark the response as failed."),
      })
      .optional()
      .describe("Body validation: pass when the body contains an expected substring (accept), fail when it contains a blocked one (fail)."),
  })
  .optional()
  .describe("Per-attempt response validation. A proxy attempt that fails these checks is treated as failed and the next proxy is tried.");

const ProxyInnerRequestSchema = z
  .object({
    method: z
      .enum(["GET", "HEAD", "OPTIONS"])
      .optional()
      .describe("GET (default), HEAD or OPTIONS. To send data with POST, PUT, PATCH or DELETE use foura_send."),
    url: z
      .string()
      .url()
      .describe("Public target URL. Private or reserved targets return `ssrf_blocked`. Use {ts} in the URL to insert the current Unix timestamp. Example: https://shop.example.com/pricing."),
    headers: z
      .array(z.array(z.string()).length(2))
      .optional()
      .describe("Custom HTTP headers as [name, value] tuples. Example: [[\"Accept\", \"application/json\"]]"),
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
    timeout_ms: z.number().int().min(0).max(120_000).optional().describe("Per-attempt timeout in ms"),
    connect_timeout_ms: z.number().int().min(0).max(120_000).optional().describe("Timeout in ms for establishing the connection to the target through the proxy (0-120000). Omit for the default."),
    accept_timeout_ms: z.number().int().min(0).max(120_000).optional().describe("Timeout in ms to receive the first response byte after the request is sent (0-120000). Omit for the default."),
    server_response_timeout_ms: z.number().int().min(0).max(120_000).optional().describe("Timeout in ms for the server to send the complete response (0-120000). Omit for the default."),
    dns_cache_timeout_sec: z.number().int().min(0).max(240).optional().describe("How long (seconds) to cache the target's resolved DNS (0-240). Omit for the default."),
    followRedirects: z.number().int().min(0).max(20).optional().describe("Max number of redirects to follow (0-20). Omit to disable redirect following."),
    tryJsonData: z.boolean().optional().describe("If true, attempt JSON.parse on the response body; on success `data` is the parsed value, otherwise it stays the original string. Omit to keep the body as-is."),
    returnBuffer: z.boolean().optional().describe("Return raw bytes as a serialized Buffer JSON shape ({type:\"Buffer\", data:[byte, ...]}) instead of a decoded string. Use for binary responses (images, protobuf)."),
    validate: ProxyValidateSchema,
  })
  .describe(
    "The inner HTTP request to send through each proxy attempt. Validation rules here determine when a proxy is treated as failed and retried.",
  );

const ProxyResponseHeadersSchema = z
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

const DefenseSchema = z
  .object({
    solved: z.boolean().optional().describe("True when the check was met and `data` is the real page."),
  })
  .catchall(z.unknown())
  .optional()
  .describe("Present when the target ran a bot check. When solved is false the body may be a challenge page: retry with a different browser, os, or version, or move to foura_browser.");

const AttemptReportSchema = z
  .object({
    total: z.number().int().optional(),
    noResponse: z.number().int().optional(),
    defense: z.number().int().optional(),
    contentRejected: z.number().int().optional(),
    statusRejected: z.number().int().optional(),
    other: z.number().int().optional(),
    vendors: z.array(z.string()).optional(),
    profilesTried: z.array(z.string()).optional(),
    summary: z.string().optional(),
  })
  .optional()
  .describe("Why a failed rotation ran out of tries. Read `summary` first. Counts over `total` attempts: noResponse (the exit never answered), defense (a bot check was recognised, named in `vendors`), contentRejected (HTTP 200, no bot check, rejected only by your validate.data), statusRejected (rejected by your validate.status), other. `profilesTried` lists the browsers sent, `default` meaning the request went out as written. High contentRejected means the pages arrived and your own rule threw them away: fetch once with foura_single and no validate, then rewrite it.");

const proxyOutputShape = {
  ...readableOutputShape,
  status: z.number().int().optional().describe("HTTP status code from the target (from the succeeding proxy attempt). `0` indicates every attempt failed before any HTTP response (DNS / connection refused / timeout) - check the `error` field for the underlying reason."),
  headers: z
    .union([z.array(ProxyResponseHeadersSchema), z.string(), z.record(z.string(), z.unknown())])
    .optional()
    .describe("Response headers per redirect hop, as an array of objects. Each entry has `result.{version, code, reason}` plus arbitrary header-name keys whose values are strings (or arrays of strings for multi-value headers like Set-Cookie / Link)."),
  data: z.unknown().optional().describe("Decoded response body. Omitted when offloaded."),
  total_time: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .describe("Per-attempt wall-clock duration of the succeeding inner request"),
  defense: DefenseSchema,
  proxy: z
    .string()
    .optional()
    .describe(
      "Base36 ID of the exit that succeeded (e.g. `4DZ3VE`). Pass it to " +
      "foura_single.proxy or foura_browser.proxy to reuse that exit, or to " +
      "foura_proxy.ignoreProxies to skip it on future rotations.",
    ),
  proxyId: z.number().optional().describe("Numeric id of the same exit."),
  exitCountry: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional()
    .describe("Latest available two-letter target-visible exit-country code used for selection. Present on successful requests that use exitCountries."),
  profile: z
    .string()
    .optional()
    .describe("The catalogue profile id the rotation moved to after the target refused the browser this request sent. Absent means it went out as written; when present, pass it as `profile` to present the same browser on the next call."),
  exitClass: z
    .enum(["standard", "premium"])
    .optional()
    .describe("Which class delivered, when the request named exitClass. `standard` means the standard pool answered first, which is also the answer once the premium allowance is spent. Neither is an error."),
  attemptReport: AttemptReportSchema,
  total: z
    .number()
    .optional()
    .describe("Outer total time in seconds (proxy selection + retries + the successful inner attempt). Float."),
  offloaded_resource_uri: z.string().optional().describe("foura-mcp://payload/<uuid>. Pass this URI to resources/read to retrieve the offloaded body."),
  size_bytes: z.number().int().optional().describe("Total offloaded body size in bytes"),
  error: z.string().optional().describe("Human-readable error message"),
  service: z.enum(["single", "proxy", "browser", "api"]).optional(),
  retryAfter: z.number().optional(),
  current: z
    .object({ concurrency: z.number().optional(), rpm: z.number().optional() })
    .optional(),
  limits: z
    .object({ maxConcurrency: z.number().optional(), maxRpm: z.number().optional() })
    .optional(),
  request: z.unknown().optional().describe("Echoed PrRequest from upstream PrResponseError"),
  details: z
    .object({
      exitCountries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
    })
    .optional()
    .describe("Structured no_eligible_proxy context containing the normalized requested country scope. Preserve this scope and retry later. Do not propose or perform an unscoped fallback; change it only after the user explicitly changes the requirement."),
  credits: z.number().optional().describe("Credits this call spent. Reported on failures too: the work was done either way."),
  request_id: z.string().optional().describe("FourA's id for this call, for a support request."),
  code: z.string().optional().describe("Stable error code for retry classification. auth_failed means the FourA API key was rejected; verify that key, not target-site credentials. no_eligible_proxy means the strict exitCountries scope had no match. Keep that scope and retry later; do not propose or perform an unscoped fallback. A plan_limit_* code is the caller's own FourA plan refusing (credits, bandwidth, rate, concurrency, browser_daily, premium, feature), not the target: wait out retryAfter or change the plan, never retry the same work through another tool."),
};

const proxyInputShape = {
  request: ProxyInnerRequestSchema,
  maxTries: z
    .number()
    .int()
    .min(1)
    .max(90)
    .optional()
    .describe("Maximum rotation attempts before giving up (default 5, max 90). Difficult protected targets may need 25-30. Use exitCountries for country scope."),
  timeout_ms: z
    .number()
    .int()
    .positive()
    .max(120_000)
    .optional()
    .describe("Overall timeout across all rotation attempts in ms (default 45000, max 120000). Must be positive."),
  ignoreProxies: z
    .array(z.string())
    .optional()
    .describe("Encoded proxy IDs (base36 strings like \"4DZ3VE\") or proxy URLs to exclude from rotation."),
  exitCountries: z
    .array(
      z.string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{2}$/, "Expected a two-letter exit-country code"),
    )
    .min(1)
    .transform((countries) => [...new Set(countries)])
    .optional()
    .describe("Optional target-visible proxy countries as two-letter provider codes, for example [\"CZ\", \"GB\"]. Use codes supplied by the user or target requirements. When geography matters, do not guess codes or substitute unscoped rotation. Values are trimmed, uppercased, and deduplicated. Unknown exits are excluded and the request never falls back to another country."),
  exitClass: z
    .enum(["standard", "premium"])
    .optional()
    .describe("Allow escalation to a premium exit for a target the standard pool cannot deliver. An allowance, not an instruction: the pool still races and usually wins, and the response reports which class served. `standard` forbids escalation. Without premium exits in the plan the call is refused with code plan_limit_premium."),
  format: z.enum(FORMATS).optional().describe(FORMAT_DESCRIPTION),
  offload_large: z
    .boolean()
    .optional()
    .describe("Claude gets a body of 40 KB+ as a resource_link (read offloaded_resource_uri via resources/read); other clients inline. true: link from 20 KB; false: inline."),
};

export function registerProxyTool(server: McpServer): void {
  server.registerTool(
    "foura_proxy",
    {
      title: "Request via rotating proxies",
      description:
        "Route an HTTP request through rotating proxies, retrying on another exit until one delivers. " +
        "Use it when foura_single is blocked, and whenever the exit itself matters: this is the only tool " +
        "that takes a strict exit-country allowlist (exitCountries, which never falls back to another " +
        "country), presents a named browser family per attempt, excludes exits you already know are dead " +
        "(ignoreProxies), and may escalate to a premium exit (exitClass, an allowance rather than an " +
        "instruction). maxTries bounds how many exits are tried and timeout_ms bounds the whole rotation, " +
        "so a short timeout can end it before maxTries is reached; protected targets often need 25 to 30. " +
        "validate decides what counts as delivered, and an attempt it rejects is retried on the next exit. " +
        "The response returns the id of the exit that succeeded: pass that returned id to " +
        "foura_single.proxy or foura_browser.proxy to send the next request from the same exit. A " +
        "failed rotation returns attemptReport, which separates exits that never answered from exits a bot " +
        "check refused from pages your own rule threw away. Use foura_browser when the page needs " +
        "JavaScript. Rotation costs several times a single request. One FourA API key authenticates every " +
        "call, the result reports the credits it spent, and a refusal by your own plan arrives as a " +
        "plan_limit_ code with retryAfter rather than as a block by the target.",
      inputSchema: dialectNeutral(z.object(proxyInputShape)),
      outputSchema: dialectNeutral(z.object(proxyOutputShape)),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async (input) => guardHandler("proxy", z.object(proxyOutputShape), async () => {
      try {
        await assertPublicTarget(input.request.url);
      } catch (e) {
        if (e instanceof SsrfBlockedError) {
          return {
            isError: true,
            content: [{ type: "text", text: e.message }],
            structuredContent: { service: "proxy" as const, code: "ssrf_blocked", error: e.message },
          };
        }
        throw e;
      }

      const { offload_large, format, ...rest } = input;
      const upstreamBody = { ...rest, request: { ...rest.request, method: rest.request.method ?? "GET" } };

      const res = await request(PROXY_API_URL, {
        method: "POST",
        headers: {
          "X-API-Key": getApiKey(),
          "Content-Type": "application/json",
          "User-Agent": "foura-mcp/0.12.1 (proxy)",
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
              text: `FourA proxy - non-JSON response (${res.statusCode}): ${text.slice(0, 200)}${spendLabel(upstreamMeta)}`,
            },
          ],
          structuredContent: {
            ...upstreamMeta,
            service: "proxy" as const,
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
          content: [{ type: "text", text: `FourA proxy error ${res.statusCode}: ${errMsg}${retryStr}${spendLabel(upstreamMeta)}` }],
          structuredContent: {
            ...upstreamMeta,
            ...e,
            service: "proxy" as const,
            code: planCode ?? deriveCode(res.statusCode, e),
            status: typeof e.status === "number" ? e.status : res.statusCode,
            ...(retryAfter !== undefined ? { retryAfter } : {}),
          },
        };
      }

      const parsedObj = parsed as {
        data?: unknown;
        headers?: unknown;
        status?: number;
        total_time?: unknown;
        total?: number;
        proxy?: string;
        exitCountry?: string;
        exitClass?: "standard" | "premium";
        error?: unknown;
        code?: unknown;
        request?: unknown;
      };

      if (typeof parsedObj.error === "string" && parsedObj.error.length > 0) {
        const innerStatus = typeof parsedObj.status === "number" ? parsedObj.status : 0;
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `FourA proxy - all attempts failed: ${parsedObj.error}${spendLabel(upstreamMeta, (parsedObj as { attemptReport?: { total?: unknown } }).attemptReport?.total)}`,
            },
          ],
          structuredContent: {
            ...upstreamMeta,
            ...(parsedObj as Record<string, unknown>),
            service: "proxy" as const,
            code: typeof parsedObj.code === "string"
              ? parsedObj.code
              : innerStatus > 0
                ? deriveCode(innerStatus, parsedObj as Record<string, unknown>)
                : "upstream_error",
            status: innerStatus,
          },
        };
      }

      const data = parsedObj.data;
      let bodyStr: string | null = null;
      if (typeof data === "string") bodyStr = data;
      else if (data && typeof data === "object") bodyStr = JSON.stringify(data);

      const statusLabel = parsedObj.status ?? "?";
      const proxyLabel = parsedObj.proxy ? ` · via ${parsedObj.proxy}` : "";
      const countryLabel = parsedObj.exitCountry ? ` · exit ${parsedObj.exitCountry}` : "";
      const classLabel = parsedObj.exitClass === "premium" ? " · premium" : "";

      const readable = await readableResult({
        body: bodyStr,
        headers: parsedObj.headers,
        url: input.request.url,
        format: format as Format | undefined,
        offload: offload_large,
        envelope: { ...upstreamMeta, ...(parsedObj as Record<string, unknown>) },
        bodyField: "data",
        label: `${statusLabel} OK${proxyLabel}${countryLabel}${classLabel}`,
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
            { type: "text", text: `${statusLabel} · offloaded ${sizeKb} KB${proxyLabel}${countryLabel}${classLabel}` },
            { type: "resource_link", uri: stored.uri, name: stored.name, mimeType: stored.mimeType },
          ],
          structuredContent: {
            ...upstreamMeta,
            status: parsedObj.status,
            headers: parsedObj.headers,
            total_time: parsedObj.total_time as string | number | null | undefined,
            proxy: parsedObj.proxy,
            exitCountry: parsedObj.exitCountry,
            exitClass: parsedObj.exitClass,
            total: parsedObj.total,
            offloaded_resource_uri: stored.uri,
            size_bytes: stored.size,
          },
        };
      }

      const sizeKb = bodyStr ? (Buffer.byteLength(bodyStr, "utf8") / 1024).toFixed(1) : "0";
      return {
        content: [{ type: "text", text: `${statusLabel} OK · ${sizeKb} KB${proxyLabel}${countryLabel}${classLabel}` }],
        structuredContent: { ...upstreamMeta, ...(parsedObj as Record<string, unknown>) },
      };
    }),
  );
}

export const __test = { deriveCode, ProxyResponseHeadersSchema, ProxyInnerRequestSchema, proxyInputShape, proxyOutputShape };
