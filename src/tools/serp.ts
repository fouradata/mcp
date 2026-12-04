import { request } from "undici";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { getApiKey } from "../auth.js";
import { dialectNeutral } from "../schema.js";
import { refusalShape } from "../wire.js";
import { storePayload, shouldOffload } from "../resources.js";
import { readUpstreamMeta, planLimitCode, planRetryAfter, spendLabel } from "../upstream.js";

const SERP_API_URL =
  (process.env.FOURA_API_BASE ?? "https://api.foura.ai/api") + "/serp";

const DEFAULT_TIMEOUT_MS = 85_000;
const PROGRESS_INTERVAL_MS = Number(process.env.FOURA_MCP_PROGRESS_INTERVAL_MS ?? 10_000);

function deriveCode(status: number, envelope: Record<string, unknown>): string {
  if (status === 400) return "bad_request";
  if (status === 401) return "auth_failed";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 413) return "bad_request";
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

const serpInputShape = {
  q: z
    .string()
    .min(1)
    .max(2048)
    .describe("The search as you would type it into Google, operators included (site:, quotes, after:)."),
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/)
    .optional()
    .describe("Two-letter country code the search is made from, sent to Google as gl. Default us."),
  language: z
    .string()
    .regex(/^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/)
    .optional()
    .describe("Language code sent to Google as hl, such as en, de or pt-BR. Default en."),
  page: z.number().int().min(1).max(10).optional().describe("Result page, 1 to 10. Default 1."),
  freshness: z
    .enum(["hour", "day", "week", "month", "year"])
    .optional()
    .describe("Only results from the past hour, day, week, month or year."),
  tbs: z
    .string()
    .regex(/^[A-Za-z0-9_:.,/-]{1,200}$/)
    .optional()
    .describe("Google's own tbs codes, such as li:1 for the exact words or cdr:1,cd_min:1/1/2026,cd_max:1/31/2026 for a date range."),
  boost: z
    .union([z.literal(1), z.literal(2)])
    .optional()
    .describe("2 gets the result addresses faster and counts as two searches. Default 1."),
  ai_overview: z
    .boolean()
    .optional()
    .describe("Return Google's AI Overview when the page has one. Default true; false can save a few seconds."),
  timeout_ms: z
    .number()
    .int()
    .min(30_000)
    .max(170_000)
    .optional()
    .describe("Time budget for the whole search in ms, 30000 to 170000. Default 85000. Keep it under your client's tool timeout."),
  offload_large: z
    .boolean()
    .optional()
    .describe("Claude gets a result of 40 KB+ as a resource_link (read offloaded_resource_uri via resources/read); other clients inline. true: link from 20 KB; false: inline."),
};

const str = () => z.string().optional();
const nstr = () => z.string().nullable().optional();
const num = () => z.number().optional();
const bool = () => z.boolean().optional();

const OrganicResultSchema = z.object({
  position: num(),
  page_position: num(),
  title: str(),
  link: nstr().describe("Where the result leads; null when it could not be resolved."),
  redirect_link: str(),
  displayed_link: nstr(),
  source: nstr(),
  snippet: nstr(),
  date: nstr(),
  missing_terms: z.array(z.string()).optional(),
  in_scope: z.boolean().nullable().optional(),
});

const AioSourceSchema = z.object({ source: nstr(), title: nstr(), snippet: nstr(), link: nstr(), redirect_link: nstr(), cited: bool() });

const AioCitationSchema = z.object({
  source: nstr(),
  link: nstr(),
  redirect_link: nstr(),
  more_sources: num(),
  sources: z.array(AioSourceSchema).optional(),
  sources_complete: bool(),
});

const AiOverviewSchema = z
  .object({
    text_blocks: z
      .array(
        z.object({
          type: str(),
          text: str(),
          items: z.array(z.string()).optional(),
          citations: z.array(AioCitationSchema).optional(),
          item_citations: z.array(z.array(AioCitationSchema)).optional(),
        }),
      )
      .optional(),
    sources: z.array(AioSourceSchema).optional(),
    product_cards: z.array(z.object({ source: nstr(), title: nstr(), snippet: nstr() })).optional(),
    citations_complete: bool(),
    truncated: bool(),
    loaded: str(),
    links_unresolved: num(),
  })
  .describe("Google's AI Overview: text_blocks with citations, and sources.");

const serpOutputShape = {
  ...refusalShape,
  details: z.string().optional(),
  service: z.enum(["single", "proxy", "browser", "api", "serp"]).optional(),
  current: z.object({ concurrency: z.number().optional(), rpm: z.number().optional() }).optional(),
  limits: z.object({ maxConcurrency: z.number().optional(), maxRpm: z.number().optional() }).optional(),
  status: z.number().int().optional().describe("200 for an answer, otherwise the error's own status."),
  search_parameters: z
    .object({
      q: str(),
      country: str(),
      language: str(),
      page: num(),
      filter: num(),
      boost: num(),
      freshness: str(),
      verbatim: bool(),
      surface: str(),
      ai_overview: bool(),
      exitState: str(),
      exitCity: str(),
      exitAsn: str(),
      exitOs: str(),
      tbs: str(),
      udm: str(),
      google_q: str(),
    })
    .optional()
    .describe("The request as applied; boost is the value sent."),
  search_metadata: z
    .object({ id: str(), took_ms: num(), session: str(), attempts: num(), credits: num(), google_url: str() })
    .optional()
    .describe("id (the request id), took_ms and google_url."),
  search_information: z
    .object({
      organic_results_state: str(),
      next_page: z.number().int().nullable().optional().describe("Pass it as page for the next results; null when there is none."),
      google_has_next: bool(),
      end_reason: nstr(),
      omitted_similar_results: bool(),
      organic_results_tab: str(),
      links_unresolved: num(),
      ai_overview_state: str(),
      query_rewritten: bool(),
      answered_query: str(),
      site_scope: z
        .object({ sites: z.array(z.string()).optional(), in_scope: num(), out_of_scope: num(), unknown: num(), retried_on_fresh_session: bool() })
        .optional(),
    })
    .optional(),
  organic_results: z.array(OrganicResultSchema).optional().describe("The results, in Google's order."),
  rewritten_query_results: z.array(OrganicResultSchema).optional(),
  ai_overview: AiOverviewSchema.optional(),
  ads: z
    .array(
      z.object({
        position: num(),
        block: str(),
        title: str(),
        link: nstr(),
        displayed_link: nstr(),
        domain: nstr(),
        advertiser: nstr(),
        description: nstr(),
        sitelinks: z.array(z.object({ title: str(), link: nstr(), description: nstr() })).optional(),
      }),
    )
    .optional(),
  shopping_ads: z.array(z.object({ position: num(), price: nstr(), merchant: nstr(), domain: nstr() })).optional(),
  related_searches: z.array(z.string()).optional(),
  people_also_ask: z.array(z.string()).optional(),
  local_results: z
    .array(
      z.object({
        position: num(),
        title: str(),
        rating: z.number().nullable().optional(),
        reviews: nstr(),
        place_id: nstr(),
        details: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  knowledge_graph: z
    .object({
      title: str(),
      subtitle: nstr(),
      description: nstr(),
      attributes: z.array(z.object({ key: str(), label: nstr(), value: str() })).optional(),
    })
    .nullable()
    .optional(),
  top_stories: z
    .array(
      z.object({
        position: num(),
        title: str(),
        source: nstr(),
        link: nstr(),
        redirect_link: nstr(),
        published_at: z.number().nullable().optional(),
      }),
    )
    .optional(),
  html: str(),
  ai_overview_html: str(),
  error: z.string().optional(),
  credits: z.number().optional(),
  request_id: z.string().optional().describe("FourA's id for this call, for a support request."),
  code: z
    .string()
    .optional()
    .describe("Stable error code for retry classification. auth_failed means the FourA API key was rejected; verify that key, not target-site credentials. plan_limit_serp means your plan's searches are spent: wait out retryAfter or buy more. rate_limited without it means Google refused this search: retry. Others: bad_request (400), upstream_error (500, 502, 504), service_unavailable (503)."),
  retryAfter: z.number().optional(),
  offloaded_resource_uri: z.string().optional().describe("foura-mcp://payload/<uuid>. Pass this URI to resources/read to retrieve the offloaded result."),
  size_bytes: z.number().int().optional(),
};

async function guardHandler(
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
          content: [{ type: "text", text: `FourA serp - upstream response failed schema: ${issues}` }],
          structuredContent: {
            service: "serp",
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
      content: [{ type: "text", text: `FourA serp - internal error: ${msg}` }],
      structuredContent: {
        service: "serp",
        code: "output_validation_failed",
        error: `Tool handler crashed before producing a response: ${msg}`,
      },
    };
  }
}

export function registerSerpTool(server: McpServer): void {
  server.registerTool(
    "foura_serp",
    {
      title: "Google search results",
      description:
        "Search Google and get the result page as JSON: organic results with the addresses they lead " +
        "to, Google's AI Overview, ads, related searches, people also ask and the other blocks. Use it " +
        "to find pages, then read a page with foura_auto. country and language set where and in which " +
        "language Google searches, freshness or tbs narrow by date, and page walks the results " +
        "(search_information.next_page names the next one). A search takes tens of seconds, often 30 " +
        "to 90: keep timeout_ms under your client's tool timeout, because a search your client " +
        "abandons after it reached Google still counts. Your plan counts searches, not credits; boost 2 " +
        "gets result addresses faster and counts as two. A failed search counts nothing, and a refusal " +
        "by your own plan arrives as plan_limit_serp with retryAfter.",
      inputSchema: dialectNeutral(z.object(serpInputShape)),
      outputSchema: dialectNeutral(z.object(serpOutputShape)),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async (input, ctx) => guardHandler(z.object(serpOutputShape), async () => {
      const { offload_large, ...rest } = input;
      const upstreamBody = { ...rest, timeout_ms: rest.timeout_ms ?? DEFAULT_TIMEOUT_MS };

      const progressToken = ctx.mcpReq._meta?.progressToken;
      const started = Date.now();
      let tick = 0;
      const progress = progressToken === undefined
        ? undefined
        : setInterval(() => {
            tick += 1;
            const seconds = Math.round((Date.now() - started) / 1000);
            ctx.mcpReq
              .notify({
                method: "notifications/progress",
                params: { progressToken, progress: tick, message: `Searching Google, ${seconds} s` },
              })
              .catch(() => {});
          }, PROGRESS_INTERVAL_MS);

      try {
        const res = await request(SERP_API_URL, {
          method: "POST",
          headers: {
            "X-API-Key": getApiKey(),
            "Content-Type": "application/json",
            "User-Agent": "foura-mcp/0.12.2 (serp)",
          },
          body: JSON.stringify(upstreamBody),
          headersTimeout: upstreamBody.timeout_ms + 15_000,
          bodyTimeout: upstreamBody.timeout_ms + 15_000,
          signal: ctx.mcpReq.signal,
        });

        const upstreamMeta = readUpstreamMeta(res.headers);
        const text = await res.body.text();
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `FourA serp - non-JSON response (${res.statusCode}): ${text.slice(0, 200)}${spendLabel(upstreamMeta)}`,
              },
            ],
            structuredContent: {
              ...upstreamMeta,
              service: "serp" as const,
              code: res.statusCode === 413 ? "bad_request" : "upstream_non_json",
              status: res.statusCode,
              error: `Upstream returned non-JSON (${res.statusCode}): ${text.slice(0, 200)}`,
            },
          };
        }

        if (res.statusCode < 200 || res.statusCode >= 300) {
          const errMsg = typeof parsed.error === "string" ? parsed.error : "Unknown";
          const planCode = planLimitCode(parsed, res.headers);
          const retryAfter = typeof parsed.retryAfter === "number" ? parsed.retryAfter : planRetryAfter(parsed);
          const retryStr = typeof retryAfter === "number" ? ` · retry ${retryAfter}s` : "";
          return {
            isError: true,
            content: [{ type: "text", text: `FourA serp error ${res.statusCode}: ${errMsg}${retryStr}${spendLabel(upstreamMeta)}` }],
            structuredContent: {
              ...upstreamMeta,
              ...parsed,
              service: "serp" as const,
              code: planCode ?? deriveCode(res.statusCode, parsed),
              status: typeof parsed.status === "number" ? parsed.status : res.statusCode,
              ...(retryAfter !== undefined ? { retryAfter } : {}),
            },
          };
        }

        const organic = Array.isArray(parsed.organic_results) ? parsed.organic_results.length : 0;
        const info = (parsed.search_information ?? {}) as { next_page?: unknown; ai_overview_state?: unknown };
        const meta = (parsed.search_metadata ?? {}) as { took_ms?: unknown };
        const tookLabel = typeof meta.took_ms === "number" ? ` · ${(meta.took_ms / 1000).toFixed(1)}s` : "";
        const overviewLabel = info.ai_overview_state === "present" ? " · AI Overview" : "";
        const nextLabel = typeof info.next_page === "number" ? ` · next page ${info.next_page}` : "";
        const sizeBytes = Buffer.byteLength(text, "utf8");
        const sizeKb = (sizeBytes / 1024).toFixed(1);
        const summary = `200 OK · ${organic} results${overviewLabel}${nextLabel} · ${sizeKb} KB${tookLabel}`;

        if (shouldOffload(offload_large, sizeBytes)) {
          const stored = await storePayload(text, "application/json", "serp-result");
          return {
            content: [
              { type: "text", text: `${summary} · offloaded` },
              { type: "resource_link", uri: stored.uri, name: stored.name, mimeType: stored.mimeType },
            ],
            structuredContent: {
              ...upstreamMeta,
              status: parsed.status,
              search_parameters: parsed.search_parameters,
              search_metadata: parsed.search_metadata,
              search_information: parsed.search_information,
              offloaded_resource_uri: stored.uri,
              size_bytes: stored.size,
            },
          };
        }

        return {
          content: [{ type: "text", text: summary }],
          structuredContent: { ...upstreamMeta, ...parsed },
        };
      } finally {
        if (progress) clearInterval(progress);
      }
    }),
  );
}

export const __test = { deriveCode, serpInputShape, serpOutputShape, guardHandler, SERP_API_URL, DEFAULT_TIMEOUT_MS };
