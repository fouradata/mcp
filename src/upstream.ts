
type HeaderBag = Record<string, string | string[] | undefined>;

export interface UpstreamMeta {
  credits?: number;
  request_id?: string;
  exitClass?: "standard" | "premium";
}

function first(headers: HeaderBag, name: string): string | undefined {
  const raw = headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function readUpstreamMeta(headers: HeaderBag): UpstreamMeta {
  const meta: UpstreamMeta = {};

  const credits = first(headers, "x-foura-credits");
  if (credits !== undefined) {
    const n = Number(credits);
    if (Number.isFinite(n)) meta.credits = n;
  }

  const requestId = first(headers, "x-foura-request-id");
  if (requestId !== undefined) meta.request_id = requestId;

  const exitClass = first(headers, "x-foura-exit-class");
  if (exitClass === "standard" || exitClass === "premium") meta.exitClass = exitClass;

  return meta;
}

export function spendLabel(meta: UpstreamMeta, attempts?: unknown, bodyCredits?: unknown): string {
  const parts: string[] = [];
  const credits = meta.credits ?? (typeof bodyCredits === "number" ? bodyCredits : undefined);
  if (typeof credits === "number") parts.push(`${credits}cr`);
  if (typeof attempts === "number") parts.push(`${attempts} ${attempts === 1 ? "attempt" : "attempts"}`);
  if (meta.request_id) parts.push(`request ${meta.request_id}`);
  return parts.length > 0 ? ` · ${parts.join(" · ")}` : "";
}

export function planLimitCode(body: unknown, headers: HeaderBag): string | null {
  const reason = (body as Record<string, unknown> | null | undefined)?.reason;
  if (typeof reason === "string" && reason.startsWith("plan_limit_")) return reason;

  const header = first(headers, "x-foura-limit");
  if (header?.startsWith("plan_limit_")) return header;

  return null;
}

export function planRetryAfter(body: unknown): number | undefined {
  const seconds = (body as Record<string, unknown> | null | undefined)?.retry_after_seconds;
  return typeof seconds === "number" && Number.isFinite(seconds) ? seconds : undefined;
}
