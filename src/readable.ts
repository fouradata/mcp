import { createRequire } from "node:module";
import { z } from "zod";
import { storePayload } from "./resources.js";

export type Format = "markdown" | "text" | "html";
export const FORMATS = ["markdown", "text", "html"] as const;
export const FORMAT_DESCRIPTION =
  "markdown (default): the page without menus or scripts, in parts of up to 40,000 characters; text; html: the raw body.";

export const PART_CHARS = 40_000;
const PART_TOKENS = 18_000;
const MAX_CONVERT_BYTES = 8 * 1024 * 1024;
const EXCLUDE = ["nav", "footer", "aside", "iframe", "button", "input", "select", "textarea", "svg", "noscript", "dialog"];

type Convert = (html: string, url: string, format: "markdown" | "text") => string;
let engine: Convert | null = null;

async function loadEngine(): Promise<Convert> {
  if (engine) return engine;
  try {
    const require = createRequire(import.meta.url);
    const native = require("mdream") as { htmlToMarkdown: (html: string, options: object) => string };
    engine = (html, url, format) => native.htmlToMarkdown(html, {
      origin: url,
      clean: true,
      frontmatter: { metaFields: ["description"] },
      filter: { exclude: EXCLUDE },
      ...(format === "text" ? { format: "text" } : {}),
    });
    process.stderr.write("[foura-mcp] page conversion: mdream native\n");
  } catch {
    const js = await import("@mdream/js") as unknown as { htmlToMarkdown: (html: string, options: object) => string };
    const plugins = await import("@mdream/js/plugins") as unknown as {
      frontmatterPlugin: () => unknown;
      filterPlugin: (o: { exclude: string[] }) => unknown;
    };
    const cleaner = await import("@mdream/js/clean") as unknown as { clean: () => unknown };
    engine = (html, url) => js.htmlToMarkdown(html, {
      origin: url,
      clean: cleaner.clean(),
      plugins: [plugins.frontmatterPlugin(), plugins.filterPlugin({ exclude: EXCLUDE })],
    });
    process.stderr.write("[foura-mcp] page conversion: mdream js\n");
  }
  return engine;
}

export type Kind = "html" | "text" | "binary";

export function classify(body: string, contentType: string | null): Kind {
  const ct = (contentType ?? "").toLowerCase();
  if (/^(image|audio|video|font)\//.test(ct) || /(pdf|zip|octet-stream|msword|officedocument|opendocument)/.test(ct)) {
    return "binary";
  }
  const head = body.slice(0, 2048);
  if (head.startsWith("%PDF-") || head.startsWith("PK\u0003\u0004") || /^�PNG|^GIF8[79]a/.test(head)) return "binary";
  const sample = body.slice(0, 65_536);
  if (sample.length > 512) {
    let bad = 0;
    for (const ch of sample) if (ch === "�" || ch === "\u0000") bad += 1;
    if (bad / sample.length > 0.02) return "binary";
  }
  if (/html|xhtml/.test(ct)) return "html";
  if (ct === "" || ct === "text/plain") {
    const t = head.trimStart().toLowerCase();
    if (t.startsWith("<!doctype html") || t.startsWith("<html") || /<body[\s>]/.test(t)) return "html";
  }
  return "text";
}

function estimateTokens(s: string): number {
  let tokens = 0;
  const encoded = s.match(/%[0-9A-Fa-f]{2}/g)?.length ?? 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x80) tokens += 0.25;
    else if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff)) tokens += 1;
    else tokens += 0.5;
  }
  return tokens + encoded * 0.75;
}

export function partBudget(text: string, start: number): number {
  const est = estimateTokens(text.slice(start, start + PART_CHARS));
  return est <= PART_TOKENS ? PART_CHARS : Math.max(4_000, Math.floor((PART_CHARS * PART_TOKENS) / est));
}

const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;

interface Fences {
  spans: Array<[number, number, string]>;
}

function fences(text: string, upTo: number): Fences {
  const spans: Array<[number, number, string]> = [];
  let open: { at: number; info: string } | null = null;
  let i = 0;
  while (i <= upTo && i < text.length) {
    const nl = text.indexOf("\n", i);
    const end = nl === -1 ? text.length : nl;
    const m = FENCE.exec(text.slice(i, end));
    if (m) {
      if (open === null) open = { at: end + 1, info: `${m[2]}${m[3] ?? ""}`.trim() };
      else {
        spans.push([open.at, i, open.info]);
        open = null;
      }
    }
    if (nl === -1) break;
    i = nl + 1;
  }
  if (open !== null) spans.push([open.at, Number.MAX_SAFE_INTEGER, open.info]);
  return { spans };
}

function fenceAt(f: Fences, pos: number): string | null {
  for (const [a, b, info] of f.spans) if (pos >= a && pos <= b) return info;
  return null;
}

function lineStartBefore(text: string, pos: number): number {
  const nl = text.lastIndexOf("\n", pos - 1);
  return nl === -1 ? 0 : nl + 1;
}

function tableHeaderBefore(text: string, pos: number): string | null {
  const prevStart = lineStartBefore(text, pos - 1);
  if (pos === 0 || !text.slice(prevStart, pos).trimStart().startsWith("|")) return null;
  if (!text.slice(pos, pos + 2).startsWith("|")) return null;
  let start = prevStart;
  while (start > 0) {
    const s = lineStartBefore(text, start - 1);
    if (!text.slice(s, start).trimStart().startsWith("|")) break;
    start = s;
  }
  const firstEnd = text.indexOf("\n", start);
  const secondEnd = firstEnd === -1 ? -1 : text.indexOf("\n", firstEnd + 1);
  if (secondEnd === -1 || secondEnd >= pos) return null;
  const header = text.slice(start, secondEnd + 1);
  return /\|\s*:?-{3,}/.test(header) ? header : null;
}

function cutPoint(text: string, f: Fences, start: number, budget: number): number {
  const end = Math.min(text.length, start + budget);
  if (end >= text.length) return text.length;
  const half = start + Math.floor(budget / 2);
  let blank = text.lastIndexOf("\n\n", end - 1);
  while (blank >= half && fenceAt(f, blank + 2) !== null) blank = text.lastIndexOf("\n\n", blank - 1);
  if (blank >= half) return blank + 2;
  const nl = text.lastIndexOf("\n", end - 1);
  if (nl >= half) return nl + 1;
  const sp = text.lastIndexOf(" ", end - 1);
  if (sp >= half) return sp + 1;
  const code = text.charCodeAt(end - 1);
  return code >= 0xd800 && code <= 0xdbff ? end - 1 : end;
}

export interface Part {
  text: string;
  start: number;
  next: number | null;
  total: number;
}

export function readPart(text: string, start: number): Part {
  const from = Math.max(0, Math.min(start, text.length));
  const budget = partBudget(text, from);
  const f = fences(text, from + budget);
  const cut = cutPoint(text, f, from, budget);
  const openAtStart = from > 0 ? fenceAt(f, from) : null;
  const header = from > 0 && openAtStart === null ? tableHeaderBefore(text, from) : null;
  const openAtCut = cut < text.length ? fenceAt(f, cut) : null;
  const prefix = openAtStart !== null ? `${openAtStart}\n` : header ?? "";
  const fence = openAtCut !== null ? (/^(`{3,}|~{3,})/.exec(openAtCut)?.[1] ?? "```") : null;
  const suffix = fence ? `${text.slice(0, cut).endsWith("\n") ? "" : "\n"}${fence}\n` : "";
  return { text: `${prefix}${text.slice(from, cut)}${suffix}`, start: from, next: cut < text.length ? cut : null, total: text.length };
}

export interface Presented {
  mode: "raw" | "readable";
  text: string;
  meta: Record<string, unknown>;
  link?: { uri: string; name: string; mimeType: string };
}

function noteFor(contentType: string | null, bytes: number): string {
  return `Binary content (${contentType ?? "unknown type"}, ${bytes} bytes): not converted. Ask for format "html" to get the body as it came.`;
}

export async function presentBody(args: {
  body: string | null;
  contentType: string | null;
  url: string;
  format: Format | undefined;
  offload: boolean | undefined;
}): Promise<Presented> {
  const format = args.format ?? "markdown";
  const body = args.body;
  if (format === "html" || body === null || body === "") return { mode: "raw", text: body ?? "", meta: {} };
  const bytes = Buffer.byteLength(body, "utf8");
  const kind = classify(body, args.contentType);
  if (kind === "binary") {
    return { mode: "readable", text: "", meta: { format, note: noteFor(args.contentType, bytes) } };
  }
  if (kind === "html" && bytes > MAX_CONVERT_BYTES) {
    return { mode: "raw", text: body, meta: { note: `HTML of ${bytes} bytes is over the 8 MB conversion limit and comes back as it is.` } };
  }
  let text = body;
  const meta: Record<string, unknown> = { format: kind === "html" ? format : "text" };
  if (kind === "html") {
    try {
      const convert = await loadEngine();
      text = convert(body, args.url, format === "text" ? "text" : "markdown");
    } catch (e) {
      return { mode: "raw", text: body, meta: { note: `The page could not be converted (${e instanceof Error ? e.message : String(e)}); here is the HTML.` } };
    }
    if (text.trim().length < 500 && bytes > 20_000) {
      meta.note = "The page builds its content with JavaScript: little text came back. foura_browser renders the page first.";
    }
  }
  meta.total_chars = text.length;
  if (args.offload === true) {
    const stored = await storePayload(text, meta.format === "markdown" ? "text/markdown" : "text/plain", "page");
    return { mode: "readable", text: "", meta: { ...meta, offloaded_resource_uri: stored.uri, size_bytes: stored.size }, link: stored };
  }
  if (args.offload === false || text.length <= partBudget(text, 0)) return { mode: "readable", text, meta };
  const stored = await storePayload(text, meta.format === "markdown" ? "text/markdown" : "text/plain", "page");
  const part = readPart(text, 0);
  const payloadId = stored.uri.slice(stored.uri.lastIndexOf("/") + 1);
  return { mode: "readable", text: part.text, meta: { ...meta, next: { payload_id: payloadId, start: part.next } } };
}

export function partLabel(meta: Record<string, unknown>, shown: number): string {
  const total = typeof meta.total_chars === "number" ? meta.total_chars : shown;
  const fmt = typeof meta.format === "string" ? meta.format : "text";
  return meta.next ? `${fmt} · ${shown} of ${total} chars, more in foura_next_part` : `${fmt} · ${total} chars`;
}

export function lastContentType(headers: unknown): string | null {
  const hops = Array.isArray(headers) ? headers : headers && typeof headers === "object" ? [headers] : [];
  let found: string | null = null;
  for (const h of hops) {
    if (!h || typeof h !== "object") continue;
    for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
      if (k.toLowerCase() !== "content-type") continue;
      const value = Array.isArray(v) ? v[v.length - 1] : v;
      if (typeof value === "string") found = value.split(";")[0]?.trim() ?? null;
    }
  }
  return found;
}

export async function readableResult(args: {
  body: string | null;
  headers: unknown;
  url: string;
  format: Format | undefined;
  offload: boolean | undefined;
  envelope: Record<string, unknown>;
  bodyField: "data" | "body";
  label: string;
}): Promise<{ content: Array<Record<string, unknown>>; structuredContent: Record<string, unknown> } | null> {
  const contentType = lastContentType(args.headers);
  const shown = await presentBody({ body: args.body, contentType, url: args.url, format: args.format, offload: args.offload });
  if (shown.mode === "raw" && !shown.meta.note) return null;
  const rest = { ...args.envelope };
  delete rest[args.bodyField];
  if (shown.mode === "raw") {
    const stored = await storePayload(shown.text, contentType ?? "text/html", "response-body");
    return {
      content: [
        { type: "text", text: `${args.label} · ${(stored.size / 1024).toFixed(1)} KB as it came, behind a link` },
        { type: "resource_link", uri: stored.uri, name: stored.name, mimeType: stored.mimeType },
      ],
      structuredContent: { ...rest, format: "html", note: shown.meta.note, offloaded_resource_uri: stored.uri, size_bytes: stored.size },
    };
  }
  return {
    content: [
      { type: "text", text: `${args.label} · ${partLabel(shown.meta, shown.text.length)}` },
      ...(shown.link ? [{ type: "resource_link", ...shown.link }] : []),
    ],
    structuredContent: { ...rest, [args.bodyField]: shown.text, ...shown.meta },
  };
}

export const readableOutputShape = {
  format: z.enum(["markdown", "text", "html"]).optional(),
  total_chars: z.number().int().optional(),
  next: z
    .object({ payload_id: z.string(), start: z.number().int() })
    .optional()
    .describe("More follows: pass to foura_next_part, free."),
  note: z.string().optional().describe("Why the body is empty or not converted."),
};
