import { z } from "zod";

export const DefenseSchema = z.object({
  vendor: z.string().optional(),
  solved: z.boolean().optional().describe("True when the check was met and `data` is the real page."),
  retry: z.string().optional(),
  present: z.array(z.string()).optional(),
  cookie: z.string().optional(),
  ms: z.number().optional(),
  hashes: z.number().optional(),
  complexity: z.number().optional(),
  answers: z.number().optional(),
});

export const CookieSchema = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string().optional(),
  path: z.string().optional(),
  expires: z.number().optional(),
  size: z.number().optional(),
  httpOnly: z.boolean().optional(),
  secure: z.boolean().optional(),
  session: z.boolean().optional(),
  sameSite: z.string().optional(),
  priority: z.string().optional(),
  sourceScheme: z.string().optional(),
  sourcePort: z.number().optional(),
  partitionKey: z.object({ topLevelSite: z.string().optional(), hasCrossSiteAncestor: z.boolean().optional() }).optional(),
  partitionKeyOpaque: z.boolean().optional(),
});

const ValidateEchoSchema = z.object({
  status: z.object({ accept: z.array(z.number()).optional(), fail: z.array(z.number()).optional() }).optional(),
  headers: z
    .object({ accept: z.record(z.string(), z.string()).optional(), fail: z.record(z.string(), z.string()).optional() })
    .optional(),
  data: z.object({ accept: z.array(z.string()).optional(), fail: z.array(z.string()).optional() }).optional(),
});

const RequestEchoSchema = z.object({
  url: z.string().optional(),
  method: z.string().optional(),
  headers: z.array(z.array(z.string())).optional(),
  data: z.unknown().optional(),
  proxy: z.string().optional(),
  proxyId: z.number().optional(),
  timeout_ms: z.number().optional(),
  connect_timeout_ms: z.number().optional(),
  accept_timeout_ms: z.number().optional(),
  server_response_timeout_ms: z.number().optional(),
  dns_cache_timeout_sec: z.number().optional(),
  followRedirects: z.number().optional(),
  tryJsonData: z.boolean().optional(),
  returnBuffer: z.boolean().optional(),
  chromeHeaders: z.boolean().optional(),
  unblocker: z.boolean().optional(),
  browser: z.string().optional(),
  os: z.string().optional(),
  version: z.string().optional(),
  profile: z.string().optional(),
  validate: ValidateEchoSchema.optional(),
});

export const ProxyRequestEchoSchema = z
  .object({
    request: RequestEchoSchema.optional(),
    maxTries: z.number().optional(),
    timeout_ms: z.number().optional(),
    exitCountries: z.array(z.string()).optional(),
    exitClass: z.string().optional(),
    exitState: z.string().optional(),
    exitCity: z.string().optional(),
    exitAsn: z.string().optional(),
    exitOs: z.string().optional(),
    exitLifetimeMin: z.number().optional(),
    ignoreProxies: z.array(z.string()).optional(),
  })
  .describe("The request as the rotation received it, on a failed call.");

export const ProxyErrorDetailsSchema = z
  .object({
    exitCountries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).optional(),
  })
  .describe("Structured no_eligible_proxy context containing the normalized requested country scope. Preserve this scope and retry later. Do not propose or perform an unscoped fallback; change it only after the user explicitly changes the requirement.");

const attemptCounts = {
  total: z.number().optional(),
  noResponse: z.number().optional(),
  defense: z.number().optional(),
  contentRejected: z.number().optional(),
  statusRejected: z.number().optional(),
  other: z.number().optional(),
  vendors: z.array(z.string()).optional(),
  summary: z.string().optional(),
};

export const ProxyAttemptReportSchema = z.object({ ...attemptCounts, profilesTried: z.array(z.string()).optional() });

export const AutoAttemptReportSchema = z
  .object(attemptCounts)
  .describe("Why a failed call ran out of tries. Read `summary` first. Counts over `total` engine requests: noResponse, defense (a bot check, named in `vendors`), contentRejected (rejected only by your validate.data), statusRejected (by your validate.status), other.");

export const DefensesSchema = z.object({ present: z.array(z.string()), cleared: z.array(z.string()) });

export const RecaptchaSchema = z.object({
  variant: z.string().optional(),
  outcome: z.string().optional(),
  ms: z.number().optional(),
  captchas: z
    .array(
      z.object({
        outcome: z.string().optional(),
        ms: z.number().optional(),
        presses: z.number().optional(),
        audio_rounds: z.number().optional(),
        more_asked: z.number().optional(),
        os_presses: z.number().optional(),
      }),
    )
    .optional(),
});

export const refusalShape = {
  reason: z.string().optional().describe("The plan limit that refused the call, the same value as code."),
  documentation: z.string().optional(),
  used: z.number().optional(),
  allowance: z.number().optional(),
  retry_after_seconds: z.number().optional(),
  resets_at: z.string().optional(),
  limit: z.number().optional(),
  in_flight: z.number().optional(),
  limit_per_minute: z.number().optional(),
  current_rate: z.number().optional(),
  refused_last_minute: z.number().optional(),
  cooldown: z.boolean().optional(),
  limit_per_day: z.number().optional(),
  used_today: z.number().nullable().optional(),
  hard_stop: z.number().optional(),
  used_bytes: z.number().optional(),
  limit_bytes: z.number().optional(),
  backend_status: z.number().optional(),
  detail: z.string().optional(),
};
