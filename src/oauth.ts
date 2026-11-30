import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

export const READ_SCOPE = "read";
export const WRITE_SCOPE = "write";
const CACHE_MS = 60_000;
const DOOR_TIMEOUT_MS = 5_000;

export interface OAuthConfig {
  issuer: string;
  resource: string;
  jwksUrl: string;
  keyDoorUrl: string;
  metadataUrl: string;
}

export function oauthConfigFromEnv(env: NodeJS.ProcessEnv = process.env): OAuthConfig | null {
  const issuer = env.FOURA_MCP_OAUTH_ISSUER?.trim();
  const keyDoorUrl = env.FOURA_MCP_KEY_DOOR_URL?.trim();
  if (!issuer || !keyDoorUrl) return null;
  const resource = env.FOURA_MCP_RESOURCE?.trim() || "https://mcp.foura.ai/mcp";
  const resourceUrl = new URL(resource);
  return {
    issuer,
    resource,
    jwksUrl: env.FOURA_MCP_OAUTH_JWKS_URL?.trim() || `${issuer.replace(/\/$/, "")}/jwks`,
    keyDoorUrl,
    metadataUrl: `${resourceUrl.origin}/.well-known/oauth-protected-resource${resourceUrl.pathname === "/" ? "" : resourceUrl.pathname}`,
  };
}

export function protectedResourceMetadata(cfg: OAuthConfig) {
  return {
    resource: cfg.resource,
    authorization_servers: [cfg.issuer],
    scopes_supported: [READ_SCOPE, WRITE_SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "FourA",
    resource_documentation: "https://foura.ai/docs/mcp/server",
  };
}

export function wwwAuthenticate(cfg: OAuthConfig | null, error?: "invalid_token"): string {
  if (!cfg) return 'Bearer realm="foura-mcp"';
  const parts = [`resource_metadata="${cfg.metadataUrl}"`, `scope="${READ_SCOPE} ${WRITE_SCOPE}"`];
  if (error) parts.unshift(`error="${error}"`);
  return `Bearer ${parts.join(", ")}`;
}

export function looksLikeJwt(token: string): boolean {
  return /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}

export interface OAuthGrant {
  key: string;
  scopes: string[];
  connectionId: string;
}

export type OAuthResolution = { ok: true; grant: OAuthGrant } | { ok: false; reason: "invalid_token" | "unavailable" };

type Cached = { grant: OAuthGrant; until: number };

export function oauthResolver(cfg: OAuthConfig, fetchImpl: typeof fetch = fetch) {
  const jwks = createRemoteJWKSet(new URL(cfg.jwksUrl));
  const cache = new Map<string, Cached>();

  return async function resolve(token: string): Promise<OAuthResolution> {
    const id = createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    const hit = cache.get(id);
    if (hit && hit.until > now) return { ok: true, grant: hit.grant };
    if (hit) cache.delete(id);

    let exp: number;
    try {
      const { payload } = await jwtVerify(token, jwks, { issuer: cfg.issuer, audience: cfg.resource, algorithms: ["RS256"] });
      exp = (payload.exp ?? 0) * 1000;
    } catch (err) {
      const code = String((err as { code?: string }).code ?? "");
      const verdictOnToken = /^ERR_(JWT|JWS|JWK|JOSE_ALG|JOSE_NOT_SUPPORTED)/.test(code) && code !== "ERR_JWKS_TIMEOUT" && code !== "ERR_JWKS_INVALID";
      return { ok: false, reason: verdictOnToken ? "invalid_token" : "unavailable" };
    }

    let res: Response;
    try {
      res = await fetchImpl(cfg.keyDoorUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
        signal: AbortSignal.timeout(DOOR_TIMEOUT_MS),
      });
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "invalid_token" };
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const body = (await res.json()) as Partial<OAuthGrant>;
    if (typeof body.key !== "string" || !body.key) return { ok: false, reason: "unavailable" };
    const grant: OAuthGrant = {
      key: body.key,
      scopes: Array.isArray(body.scopes) ? body.scopes.filter((s): s is string => typeof s === "string") : [],
      connectionId: String(body.connectionId ?? ""),
    };
    if (cache.size > 10_000) cache.clear();
    cache.set(id, { grant, until: Math.min(now + CACHE_MS, exp) });
    return { ok: true, grant };
  };
}
