import express, { type Request, type Response, type NextFunction } from "express";
import { createMcpHandler, UnsupportedProtocolVersionError } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createServer } from "./server.js";
import { withApiKey, withOAuthGrant } from "./auth.js";
import { looksLikeJwt, oauthConfigFromEnv, oauthResolver, protectedResourceMetadata, wwwAuthenticate } from "./oauth.js";
import { LANDING_REDIRECT, LLMS_TXT } from "./landing.js";

const PORT = Number(process.env.PORT ?? 3076);
const SERVER_VERSION = "0.12.9";
const KEEPALIVE_MS = Number(process.env.FOURA_MCP_KEEPALIVE_MS) > 0 ? Number(process.env.FOURA_MCP_KEEPALIVE_MS) : 15_000;

function parseList(env: string | undefined, defaults: string[]): string[] {
  const raw = (env ?? "").trim();
  if (!raw) return defaults;
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

const ALLOWED_HOSTS = new Set(parseList(
  process.env.FOURA_MCP_ALLOWED_HOSTS,
  ["mcp.foura.ai", "localhost", "127.0.0.1", "[::1]"],
));
const ALLOWED_ORIGINS = new Set(parseList(
  process.env.FOURA_MCP_ALLOWED_ORIGINS,
  [
    "https://mcp.foura.ai",
    "https://claude.ai",
    "https://app.cursor.sh",
    "https://app.cursor.com",
  ],
));

const app = express();

app.disable("x-powered-by");

app.use(express.json({ limit: "256kb" }));

function jsonRpcError(res: Response, status: number, code: number, message: string, extraHeaders?: Record<string, string>) {
  if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.status(status).json({
    jsonrpc: "2.0",
    error: { code, message },
    id: null,
  });
}

function validateOriginAndHost(req: Request, res: Response, next: NextFunction): void {
  const hostHeader = (req.headers.host ?? "").toString();
  if (!hostHeader) {
    jsonRpcError(res, 403, -32000, "Missing Host header");
    return;
  }
  let hostname: string;
  try {
    hostname = new URL(`http://${hostHeader}`).hostname;
  } catch {
    jsonRpcError(res, 403, -32000, `Invalid Host header: ${hostHeader}`);
    return;
  }
  const normalizedHost = hostname.includes(":") ? `[${hostname}]` : hostname;
  if (!ALLOWED_HOSTS.has(hostname) && !ALLOWED_HOSTS.has(normalizedHost)) {
    jsonRpcError(res, 403, -32000, `Host ${hostname} is not in the allowlist`);
    return;
  }

  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.length > 0) {
    if (!ALLOWED_ORIGINS.has(origin)) {
      jsonRpcError(res, 403, -32000, `Origin ${origin} is not in the allowlist`);
      return;
    }
  }

  next();
}

app.get("/healthz", (_req, res) => {
  res.json({ ok: true, name: "foura-mcp", version: SERVER_VERSION });
});

app.get("/", (_req, res) => {
  res.redirect(301, LANDING_REDIRECT);
});
app.get("/llms.txt", (_req, res) => {
  res.type("text/plain").send(LLMS_TXT);
});

function extractBearer(req: Request): string | null {
  const auth = req.header("authorization");
  if (auth) {
    return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : auth.trim();
  }
  const xKey = req.header("x-api-key");
  if (xKey) return xKey.trim();
  return null;
}

const OAUTH = oauthConfigFromEnv();
const resolveOAuth = OAUTH ? oauthResolver(OAUTH) : null;
const WWW_AUTHENTICATE = wwwAuthenticate(OAUTH);

if (OAUTH) {
  const metadata = protectedResourceMetadata(OAUTH);
  app.get(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], (_req, res) => {
    res.set("Access-Control-Allow-Origin", "*").set("Cache-Control", "public, max-age=3600").json(metadata);
  });
}

const KEY_REQUIRED_METHODS = new Set(["tools/call", "resources/read"]);
const SIGN_IN_FIRST = [{ net: 0xa04f6800, bits: 21 }];

function signInFirst(req: Request): boolean {
  if (!OAUTH) return false;
  const ip = (req.get("x-real-ip") ?? req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  const n = ((Number(m[1]) << 24) | (Number(m[2]) << 16) | (Number(m[3]) << 8) | Number(m[4])) >>> 0;
  return SIGN_IN_FIRST.some(({ net, bits }) => n >>> (32 - bits) === net >>> (32 - bits));
}


const logHandlerError = (err: Error) => {
  if (err instanceof UnsupportedProtocolVersionError) {
    console.error(`[foura-mcp] /mcp client asked an unsupported protocol version: ${err.message}`);
    return;
  }
  console.error("[foura-mcp] /mcp handler error:", err);
};

const mcpHandler = toNodeHandler(
  createMcpHandler(() => createServer(), { legacy: "stateless", responseMode: "sse", keepAliveMs: KEEPALIVE_MS, onerror: logHandlerError }),
  { onerror: logHandlerError },
);

app.post(
  "/mcp",
  validateOriginAndHost,
  async (req: Request, res: Response) => {
    const apiKey = extractBearer(req);
    if (apiKey && resolveOAuth && looksLikeJwt(apiKey)) {
      const resolved = await resolveOAuth(apiKey);
      if (!resolved.ok) {
        if (resolved.reason === "invalid_token") {
          jsonRpcError(res, 401, -32001, "This 4A connection is no longer valid. Connect 4A again.", {
            "WWW-Authenticate": wwwAuthenticate(OAUTH, "invalid_token"),
          });
        } else {
          jsonRpcError(res, 503, -32000, "4A could not check this connection right now. Try again in a few seconds.", { "Retry-After": "5" });
        }
        return;
      }
      try {
        await withOAuthGrant(resolved.grant.key, resolved.grant.scopes, () => mcpHandler(req, res, req.body), req.get("user-agent"));
      } catch (err) {
        logHandlerError(err as Error);
        if (!res.headersSent) jsonRpcError(res, 500, -32603, "Internal server error");
      }
      return;
    }
    const calls = Array.isArray(req.body) ? req.body : [req.body];
    const needsKey = signInFirst(req) || calls.some(
      (c) => c && typeof c.method === "string" && KEY_REQUIRED_METHODS.has(c.method),
    );
    if (needsKey && !apiKey) {
      jsonRpcError(
        res,
        401,
        -32001,
        "Missing API key. Send 'Authorization: Bearer pk_live_...' with each request. " +
          "Get a key at https://foura.ai/dashboard#api-keys",
        { "WWW-Authenticate": WWW_AUTHENTICATE },
      );
      return;
    }

    try {
      await withApiKey(apiKey ?? "", () => mcpHandler(req, res, req.body), req.get("user-agent"));
    } catch (err) {
      logHandlerError(err as Error);
      if (!res.headersSent) {
        jsonRpcError(res, 500, -32603, "Internal server error");
      }
    }
  },
);

const methodNotAllowed = (_req: Request, res: Response) => {
  jsonRpcError(res, 405, -32000, "Method not allowed in stateless mode. Use POST /mcp.");
};

function openedInBrowser(req: Request): boolean {
  const accept = req.get("accept") ?? "";
  return accept.includes("text/html") && !accept.includes("text/event-stream");
}

app.get("/mcp", (req: Request, res: Response) => {
  res.vary("Accept");
  if (openedInBrowser(req)) {
    res.redirect(302, LANDING_REDIRECT);
    return;
  }
  methodNotAllowed(req, res);
});
app.delete("/mcp", methodNotAllowed);

const server = app.listen(PORT, "0.0.0.0", () => {
  console.error(`[foura-mcp] HTTP listening on :${PORT}`);
});

server.setTimeout(60_000);
server.requestTimeout = 30_000;

function shutdown(signal: string): void {
  console.error(`[foura-mcp] received ${signal}, draining...`);
  server.close((err) => {
    if (err) {
      console.error("[foura-mcp] error during shutdown:", err);
      process.exit(1);
    }
    process.exit(0);
  });
  setTimeout(() => {
    console.error("[foura-mcp] shutdown grace period exceeded, forcing exit");
    process.exit(1);
  }, 30_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
