import { mkdir, writeFile, readFile } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import { tmpdir } from "node:os";
import { McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { clientReadsResourceLinks, getApiKey } from "./auth.js";

export const THRESHOLD_BYTES = 20_000;
export const INLINE_LIMIT_BYTES = 40_000;

export function shouldOffload(choice: boolean | undefined, sizeBytes: number, readsLinks: boolean = clientReadsResourceLinks()): boolean {
  if (choice === false) return false;
  if (choice === true) return sizeBytes >= THRESHOLD_BYTES;
  return readsLinks && sizeBytes >= INLINE_LIMIT_BYTES;
}

export const PAYLOADS_DIR =
  process.env.FOURA_MCP_PAYLOADS_DIR ?? path.join(tmpdir(), "foura-mcp-payloads");

const URI_PREFIX = "foura-mcp://payload/";

interface PayloadMeta {
  mimeType: string;
  originalName: string;
  size: number;
  storedAt: string;
  binary: boolean;
  keyhash: string;
}

export interface StoredPayload {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex").slice(0, 16);
}

const SAFE_UUID = /^[0-9a-f-]{36}$/i;
const SAFE_KEYHASH = /^[0-9a-f]{16}$/;

async function ensureTenantDir(keyhash: string): Promise<string> {
  const dir = path.join(PAYLOADS_DIR, keyhash);
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function storePayload(
  data: Buffer | string,
  mimeType: string,
  suggestedName: string,
): Promise<StoredPayload> {
  const keyhash = hashApiKey(getApiKey());
  const dir = await ensureTenantDir(keyhash);

  const uuid = randomUUID();
  const isBinary = Buffer.isBuffer(data);
  const buf = isBinary ? data : Buffer.from(data, "utf8");

  const dataPath = path.join(dir, `${uuid}.bin`);
  const metaPath = path.join(dir, `${uuid}.meta.json`);
  const meta: PayloadMeta = {
    mimeType,
    originalName: suggestedName,
    size: buf.byteLength,
    storedAt: new Date().toISOString(),
    binary: isBinary,
    keyhash,
  };

  await Promise.all([
    writeFile(dataPath, buf),
    writeFile(metaPath, JSON.stringify(meta), { encoding: "utf8" }),
  ]);

  return {
    uri: `${URI_PREFIX}${uuid}`,
    name: suggestedName,
    mimeType,
    size: buf.byteLength,
  };
}

export async function readPayloadText(uuid: string): Promise<{ text: string; mimeType: string } | null> {
  if (!SAFE_UUID.test(uuid)) return null;
  const keyhash = hashApiKey(getApiKey());
  if (!SAFE_KEYHASH.test(keyhash)) return null;
  const dir = path.join(PAYLOADS_DIR, keyhash);
  try {
    const meta = JSON.parse(await readFile(path.join(dir, `${uuid}.meta.json`), "utf8")) as PayloadMeta;
    if (meta.keyhash !== keyhash || meta.binary) return null;
    return { text: (await readFile(path.join(dir, `${uuid}.bin`))).toString("utf8"), mimeType: meta.mimeType };
  } catch {
    return null;
  }
}

export function registerResourceHandler(server: McpServer): void {
  server.registerResource(
    "payload",
    new ResourceTemplate(`${URI_PREFIX}{uuid}`, { list: undefined }),
    {
      title: "Cached foura-mcp response payload",
      description:
        "A large response body returned by an earlier foura-mcp tool call, " +
        "available for follow-up reads instead of inlined into context. " +
        "Only the API key that created the resource can read it.",
    },
    async (uri, { uuid }) => {
      const uuidStr = Array.isArray(uuid) ? uuid[0] : uuid;
      if (!uuidStr || !SAFE_UUID.test(uuidStr)) {
        throw new ResourceNotFoundError(uri.href, "Payload not found");
      }

      const keyhash = hashApiKey(getApiKey());
      if (!SAFE_KEYHASH.test(keyhash)) {
        throw new ResourceNotFoundError(uri.href, "Payload not found");
      }
      const dir = path.join(PAYLOADS_DIR, keyhash);
      const metaPath = path.join(dir, `${uuidStr}.meta.json`);
      const dataPath = path.join(dir, `${uuidStr}.bin`);

      let metaRaw: string;
      try {
        metaRaw = await readFile(metaPath, "utf8");
      } catch {
        throw new ResourceNotFoundError(uri.href, "Payload not found");
      }
      const meta = JSON.parse(metaRaw) as PayloadMeta;
      if (meta.keyhash !== keyhash) {
        throw new ResourceNotFoundError(uri.href, "Payload not found");
      }
      let buf: Buffer;
      try {
        buf = await readFile(dataPath);
      } catch {
        throw new ResourceNotFoundError(uri.href, "Payload not found");
      }

      return {
        contents: [
          meta.binary
            ? {
                uri: uri.href,
                mimeType: meta.mimeType,
                blob: buf.toString("base64"),
              }
            : {
                uri: uri.href,
                mimeType: meta.mimeType,
                text: buf.toString("utf8"),
              },
        ],
      };
    },
  );
}
