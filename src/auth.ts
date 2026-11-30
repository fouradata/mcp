import { AsyncLocalStorage } from "node:async_hooks";

interface RequestAuth {
  key: string;
  scopes: string[] | null;
}

const authContext = new AsyncLocalStorage<RequestAuth>();

export function withApiKey<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return authContext.run({ key, scopes: null }, fn);
}

export function withOAuthGrant<T>(key: string, scopes: string[], fn: () => Promise<T>): Promise<T> {
  return authContext.run({ key, scopes }, fn);
}

export function isOAuthRequest(): boolean {
  return Array.isArray(authContext.getStore()?.scopes);
}

export function canSendData(): boolean {
  const scopes = authContext.getStore()?.scopes;
  return !Array.isArray(scopes) || scopes.includes("write");
}

export function getApiKey(): string {
  const fromContext = authContext.getStore()?.key;
  if (fromContext !== undefined) {
    if (fromContext) return fromContext;
    throw new Error(
      "No API key on this MCP request. Send 'Authorization: Bearer pk_live_...'. " +
        "Get a key at https://foura.ai/dashboard#api-keys",
    );
  }
  const fromEnv = process.env.FOURA_API_KEY;
  if (fromEnv) return fromEnv;
  throw new Error(
    "FOURA_API_KEY not provided. In stdio mode set the FOURA_API_KEY env var. " +
      "In HTTP mode send Authorization: Bearer pk_live_... Get a key at " +
      "https://foura.ai/dashboard#api-keys",
  );
}
