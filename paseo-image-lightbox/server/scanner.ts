import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, open, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { RpcInput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type {
  LightboxImage,
  listAgentImagesRpc,
  readLightboxImageRpc,
} from "../shared/lightbox";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

const EXT = "png|jpe?g|gif|webp|bmp|svg|avif";
const EXT_RE = new RegExp(`\\.(?:${EXT})$`, "i");
const PAGE_SIZE = 500;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_MD_BYTES = 512 * 1024;
const MAX_MD_FILES_PER_MESSAGE = 8;
const MAX_INLINE_CACHE = 160;

/**
 * Filter out tiny UI sprites/icons/slices (e.g. 32x32, 64x64, 128x128 button assets).
 * An image must be at least MIN_LONG_SIDE on its longer edge AND MIN_SHORT_SIDE on its shorter edge.
 */
const MIN_LONG_SIDE = 180;
const MIN_SHORT_SIDE = 64;

const BT = "`";
// Markdown images and links: ![alt](target) or [label](target)
const MD_LINK_RE = /(!?)\[([^\]]*)\]\(\s*<?([^)\r\n>]+?)>?(?:\s+"[^"]*")?\s*\)/g;
// file:// URIs ending in an image extension
const FILE_URI_RE = new RegExp(
  String.raw`file://[^\s"'${BT}<>()\[\]{}|*]+?\.(?:${EXT})(?:\?[^\s"'${BT}<>()\[\]]*)?`,
  "gi",
);
// Quoted paths (allows spaces inside quotes/backticks)
const QUOTED_PATH_RE = new RegExp(
  String.raw`["'${BT}]((?:file://|~/|/)[^"'${BT}\r\n]{1,1024}?\.(?:${EXT}))["'${BT}]`,
  "gi",
);
// Unquoted absolute or ~ paths
const BARE_PATH_RE = new RegExp(
  String.raw`(?:~/|/)[^\s"'${BT}<>()\[\]{},;|*]+?\.(?:${EXT})(?=[\s"'${BT}<>()\[\]{},;|*]|$)`,
  "gi",
);
// http(s) image URLs
const HTTP_URL_RE = new RegExp(
  String.raw`https?://[^\s"'${BT}<>()\[\]]+?\.(?:${EXT})(?:\?[^\s"'${BT}<>()\[\]]*)?(?=[\s"'${BT}<>()\[\]]|$)`,
  "gi",
);
// Data URIs embedded directly in reply text
const DATA_URI_RE = /data:(image\/(?:png|jpe?g|gif|webp|bmp|svg\+xml|avif));base64,([A-Za-z0-9+/=\r\n]{32,})/gi;

type StoredEntry =
  | { kind: "file"; path: string; mimeType: string }
  | { kind: "inline"; mimeType: string; base64: string };

interface FileMeta {
  size: number;
  mtimeMs: number;
  hash: string;
  width?: number;
  height?: number;
}

const storedEntries = new Map<string, StoredEntry>();
const fileMetaCache = new Map<string, FileMeta>();

function rememberEntry(id: string, entry: StoredEntry): void {
  if (entry.kind === "inline" && storedEntries.size > MAX_INLINE_CACHE * 2) {
    let removed = 0;
    for (const [key, value] of storedEntries) {
      if (value.kind === "inline") {
        storedEntries.delete(key);
        removed += 1;
        if (removed >= 40) break;
      }
    }
  }
  storedEntries.set(id, entry);
}

function sha1(input: Buffer | string): string {
  return createHash("sha1").update(input).digest("hex");
}

function sanitizeRawRef(raw: string): string {
  return raw.trim().replace(/[.:,;]+$/, "");
}

// ---------------------------------------------------------------------------
// Fast header-only image dimension parsing (no subprocess spawning)

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseGifDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 10) return null;
  const sig = buf.toString("ascii", 0, 6);
  if (sig !== "GIF87a" && sig !== "GIF89a") return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseBmpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 26) return null;
  if (buf[0] !== 0x42 || buf[1] !== 0x4d) return null;
  const width = buf.readInt32LE(18);
  const height = Math.abs(buf.readInt32LE(22));
  return width > 0 && height > 0 ? { width, height } : null;
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") return null;
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8 " && buf.length >= 30) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8L" && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8X" && buf.length >= 30) {
    const width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16));
    const height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 8 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;
    const marker = buf[offset]!;
    offset += 1;
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > buf.length) break;
    const len = buf.readUInt16BE(offset);
    if (len < 2 || offset + len > buf.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 7 < buf.length) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += len;
  }
  return null;
}

function parseSvgDimensions(text: string): { width: number; height: number } | null {
  const tag = text.match(/<svg\b[^>]*>/i)?.[0];
  if (!tag) return null;
  const vb = tag.match(/viewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
  if (vb) {
    const w = Math.round(Number(vb[1]));
    const h = Math.round(Number(vb[2]));
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  const wMatch = tag.match(/\bwidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
  const hMatch = tag.match(/\bheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i);
  if (wMatch && hMatch) {
    const w = Math.round(Number(wMatch[1]));
    const h = Math.round(Number(hMatch[1]));
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  return null;
}

function parseBufferDimensions(buf: Buffer, mimeType: string): { width: number; height: number } | null {
  if (mimeType === "image/png") return parsePngDimensions(buf);
  if (mimeType === "image/jpeg") return parseJpegDimensions(buf);
  if (mimeType === "image/gif") return parseGifDimensions(buf);
  if (mimeType === "image/webp") return parseWebpDimensions(buf);
  if (mimeType === "image/bmp") return parseBmpDimensions(buf);
  if (mimeType === "image/svg+xml") return parseSvgDimensions(buf.toString("utf8", 0, Math.min(buf.length, 4096)));
  return (
    parsePngDimensions(buf) ??
    parseJpegDimensions(buf) ??
    parseWebpDimensions(buf) ??
    parseGifDimensions(buf) ??
    parseBmpDimensions(buf)
  );
}

export function isSignificantImageSize(width?: number, height?: number): boolean {
  if (!width || !height) return true;
  const longSide = Math.max(width, height);
  const shortSide = Math.min(width, height);
  return longSide >= MIN_LONG_SIDE && shortSide >= MIN_SHORT_SIDE;
}

async function readHeaderBytes(path: string, maxBytes: number): Promise<Buffer> {
  const handle = await open(path, "r");
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function inspectLocalImage(path: string, mimeType: string): Promise<FileMeta | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size === 0 || info.size > MAX_IMAGE_BYTES) return null;
    const cached = fileMetaCache.get(path);
    if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
      return cached;
    }

    // Fast-reject tiny sprite/icon files by reading header dimensions first
    const headerLen = mimeType === "image/jpeg" ? Math.min(info.size, 65536) : Math.min(info.size, 4096);
    const header = await readHeaderBytes(path, headerLen);
    const dims = parseBufferDimensions(header, mimeType);
    const hash = sha1(await readFile(path));
    const meta: FileMeta = {
      size: info.size,
      mtimeMs: info.mtimeMs,
      hash,
      width: dims?.width,
      height: dims?.height,
    };
    fileMetaCache.set(path, meta);
    return meta;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Path normalization & ordered extraction within a single reply

function normalizePathOrUrl(
  raw: string,
  baseDir: string,
  home: string,
): { kind: "file" | "url"; src: string; mimeType?: string } | null {
  const cleaned = sanitizeRawRef(raw);
  if (!cleaned) return null;
  if (/^https?:\/\//i.test(cleaned)) {
    const cleanUrl = cleaned.split("#")[0] ?? cleaned;
    return { kind: "url", src: cleanUrl };
  }
  if (/^file:\/\//i.test(cleaned)) {
    try {
      const noFrag = cleaned.split("#")[0]!.split("?")[0]!;
      const localPath = fileURLToPath(noFrag);
      const mime = MIME_TYPES[extname(localPath).toLowerCase()];
      if (!mime) return null;
      return { kind: "file", src: resolve(localPath), mimeType: mime };
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned)) return null;
  const noQuery = cleaned.split("#")[0]!.split("?")[0]!;
  let localPath: string;
  if (noQuery.startsWith("~/")) {
    localPath = resolve(home, noQuery.slice(2));
  } else if (isAbsolute(noQuery)) {
    localPath = resolve(noQuery);
  } else {
    localPath = resolve(baseDir, noQuery);
  }
  const mime = MIME_TYPES[extname(localPath).toLowerCase()];
  if (!mime) return null;
  return { kind: "file", src: localPath, mimeType: mime };
}

function normalizeMdPath(raw: string, baseDir: string, home: string): string | null {
  const cleaned = sanitizeRawRef(raw).split("#")[0]!.split("?")[0]!;
  if (!cleaned || !/\.md$/i.test(cleaned)) return null;
  if (/^file:\/\//i.test(cleaned)) {
    try {
      return resolve(fileURLToPath(cleaned));
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned)) return null;
  if (cleaned.startsWith("~/")) return resolve(home, cleaned.slice(2));
  return isAbsolute(cleaned) ? resolve(cleaned) : resolve(baseDir, cleaned);
}

interface PositionedToken {
  offset: number;
  kind: "ref" | "inline" | "md_doc";
  raw?: string;
  base64?: string;
  mimeType?: string;
  name?: string;
  explicitImage?: boolean;
  source: string;
  baseDir: string;
}

/**
 * Extracts image references (and linked local markdown preview docs) from a single
 * message text in their exact left-to-right / top-to-bottom appearance order.
 */
function extractOrderedTokens(
  text: string,
  role: "agent" | "user",
  source: string,
  baseDir: string,
  includeMdDocs: boolean,
): PositionedToken[] {
  if (!text) return [];
  const tokens: PositionedToken[] = [];
  // Track character spans already consumed by Markdown links/images or data URIs so we don't double-match.
  const consumedSpans: Array<[number, number]> = [];
  const isConsumed = (start: number, end: number) =>
    consumedSpans.some(([s, e]) => start >= s && end <= e);

  // 1. Data URIs
  if (text.includes("data:image/")) {
    for (const match of text.matchAll(DATA_URI_RE)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      const mimeType = match[1]!.toLowerCase();
      const base64 = match[2]!.replace(/\s+/g, "");
      if (base64.length >= 32 && base64.length <= MAX_IMAGE_BYTES * 1.4) {
        consumedSpans.push([start, end]);
        tokens.push({
          offset: start,
          kind: "inline",
          base64,
          mimeType,
          explicitImage: true,
          source,
          baseDir,
        });
      }
    }
  }

  // 2. Markdown images ![alt](target) and Markdown links [label](target)
  for (const match of text.matchAll(MD_LINK_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (isConsumed(start, end)) continue;
    const bang = match[1] === "!";
    const label = match[2]?.trim() || undefined;
    const target = match[3]?.trim();
    if (!target) continue;
    const withoutQuery = target.split("#")[0]!.split("?")[0]!;
    if (EXT_RE.test(withoutQuery)) {
      consumedSpans.push([start, end]);
      tokens.push({
        offset: start,
        kind: "ref",
        raw: target,
        name: label,
        explicitImage: bang,
        source,
        baseDir,
      });
    } else if (includeMdDocs && role === "agent" && /\.md$/i.test(withoutQuery)) {
      consumedSpans.push([start, end]);
      tokens.push({
        offset: start,
        kind: "md_doc",
        raw: target,
        source,
        baseDir,
      });
    }
  }

  // 3. Standalone file:// image URIs
  for (const match of text.matchAll(FILE_URI_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (isConsumed(start, end)) continue;
    consumedSpans.push([start, end]);
    tokens.push({ offset: start, kind: "ref", raw: match[0], source, baseDir });
  }

  // 4. Quoted paths (handles spaces)
  for (const match of text.matchAll(QUOTED_PATH_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (isConsumed(start, end)) continue;
    consumedSpans.push([start, end]);
    tokens.push({ offset: start, kind: "ref", raw: match[1]!, source, baseDir });
  }

  // 5. http(s) image URLs
  for (const match of text.matchAll(HTTP_URL_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (isConsumed(start, end)) continue;
    consumedSpans.push([start, end]);
    tokens.push({ offset: start, kind: "ref", raw: match[0], source, baseDir });
  }

  // 6. Bare absolute / ~ paths
  for (const match of text.matchAll(BARE_PATH_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (isConsumed(start, end)) continue;
    consumedSpans.push([start, end]);
    tokens.push({ offset: start, kind: "ref", raw: match[0], source, baseDir });
  }

  tokens.sort((a, b) => a.offset - b.offset);
  return tokens;
}

/**
 * Extracts ONLY explicit Markdown images `![alt](src)` (and direct `file://` image links)
 * from an agent-linked Markdown preview document, preserving top-to-bottom order.
 */
async function expandMarkdownDocImages(
  rawPath: string,
  baseDir: string,
  home: string,
): Promise<PositionedToken[]> {
  const mdPath = normalizeMdPath(rawPath, baseDir, home);
  if (!mdPath) return [];
  try {
    const info = await stat(mdPath);
    if (!info.isFile() || info.size === 0 || info.size > MAX_MD_BYTES) return [];
    const content = await readFile(mdPath, "utf8");
    const docName = basename(mdPath);
    const docDir = dirname(mdPath);
    const out: PositionedToken[] = [];
    for (const match of content.matchAll(MD_LINK_RE)) {
      const bang = match[1] === "!";
      const label = match[2]?.trim() || undefined;
      const target = match[3]?.trim();
      if (!target) continue;
      // Inside a linked .md report, only include explicit embedded images `![...](...)`
      // or explicit `file://` image links so random path mentions aren't pulled in.
      const withoutQuery = target.split("#")[0]!.split("?")[0]!;
      if (!EXT_RE.test(withoutQuery)) continue;
      if (!bang && !/^file:\/\//i.test(target)) continue;
      out.push({
        offset: match.index ?? 0,
        kind: "ref",
        raw: target,
        name: label,
        explicitImage: bang,
        source: docName,
        baseDir: docDir,
      });
    }
    out.sort((a, b) => a.offset - b.offset);
    return out;
  } catch {
    return [];
  }
}

function displayNameFromSrc(src: string, fallback?: string): string {
  if (fallback && fallback.length <= 80 && !fallback.includes("://")) return fallback;
  const clean = src.split("#")[0]!.split("?")[0]!;
  const tail = clean.split(/[\\/]/).pop();
  return tail || fallback || "image";
}

type LooseTimelineItem = {
  type: string;
  text?: string;
  messageId?: string;
  attachments?: unknown;
  [key: string]: unknown;
};

/**
 * Resolves all ordered tokens for one message, filtering out missing files and tiny UI sprites,
 * and deduplicating strictly WITHIN that single message while preserving appearance order.
 */
async function resolveMessageImages(params: {
  tokens: PositionedToken[];
  role: "agent" | "user";
  messageId: string;
  messageIndex: number;
  timestamp: string;
  home: string;
}): Promise<LightboxImage[]> {
  const { tokens, role, messageId, messageIndex, timestamp, home } = params;
  const expanded: PositionedToken[] = [];
  const seenDocs = new Set<string>();

  for (const token of tokens) {
    if (token.kind === "md_doc") {
      if (!token.raw || seenDocs.size >= MAX_MD_FILES_PER_MESSAGE) continue;
      const norm = normalizeMdPath(token.raw, token.baseDir, home);
      if (!norm || seenDocs.has(norm)) continue;
      seenDocs.add(norm);
      const docTokens = await expandMarkdownDocImages(token.raw, token.baseDir, home);
      expanded.push(...docTokens);
    } else {
      expanded.push(token);
    }
  }

  const seenInMessage = new Set<string>();
  const resolved: LightboxImage[] = [];

  for (const token of expanded) {
    if (token.kind === "inline") {
      if (!token.base64 || !token.mimeType) continue;
      const buf = Buffer.from(token.base64, "base64");
      if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) continue;
      const dims = parseBufferDimensions(buf, token.mimeType);
      if (!isSignificantImageSize(dims?.width, dims?.height)) continue;

      const hash = sha1(buf);
      const id = `inline:${hash}`;
      if (seenInMessage.has(id)) continue;
      seenInMessage.add(id);

      rememberEntry(id, { kind: "inline", mimeType: token.mimeType, base64: token.base64 });
      const ext = token.mimeType.split("/")[1]?.replace("+xml", "") || "png";
      resolved.push({
        id,
        kind: "inline",
        src: id,
        name: token.name || `${token.source}.${ext}`,
        role,
        source: token.source,
        messageId,
        messageIndex,
        orderInMessage: resolved.length,
        timestamp,
        mimeType: token.mimeType,
        width: dims?.width,
        height: dims?.height,
      });
      continue;
    }

    if (!token.raw) continue;
    const normalized = normalizePathOrUrl(token.raw, token.baseDir, home);
    if (!normalized) continue;

    if (normalized.kind === "url") {
      const id = `url:${sha1(normalized.src)}`;
      if (seenInMessage.has(id)) continue;
      seenInMessage.add(id);
      resolved.push({
        id,
        kind: "url",
        src: normalized.src,
        name: displayNameFromSrc(normalized.src, token.name),
        role,
        source: token.source,
        messageId,
        messageIndex,
        orderInMessage: resolved.length,
        timestamp,
      });
      continue;
    }

    const mimeType = normalized.mimeType ?? MIME_TYPES[extname(normalized.src).toLowerCase()] ?? "image/png";
    // Skip tiny/non-explicit SVGs (usually icons) unless explicitly embedded with `![...]`
    if (mimeType === "image/svg+xml" && !token.explicitImage) continue;

    const meta = await inspectLocalImage(normalized.src, mimeType);
    if (!meta) continue;
    if (!isSignificantImageSize(meta.width, meta.height)) continue;

    const id = `file:${meta.hash}`;
    if (seenInMessage.has(id)) continue;
    seenInMessage.add(id);

    rememberEntry(id, { kind: "file", path: normalized.src, mimeType });
    resolved.push({
      id,
      kind: "file",
      src: normalized.src,
      name: displayNameFromSrc(normalized.src, token.name),
      role,
      source: token.source,
      messageId,
      messageIndex,
      orderInMessage: resolved.length,
      timestamp,
      mimeType,
      width: meta.width,
      height: meta.height,
    });
  }

  return resolved;
}

export async function listAgentImages(
  { agentId }: RpcInput<typeof listAgentImagesRpc>,
  { paseo }: PluginHandlerContext,
): Promise<{ images: LightboxImage[] }> {
  const timeline = paseo.agents.ref(agentId).timeline;
  const pages = [];
  let page;
  try {
    page = await timeline.refetch({
      direction: "tail",
      limit: PAGE_SIZE,
      projection: "canonical",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/agent not found/i.test(msg)) {
      return { images: [] };
    }
    throw error;
  }
  pages.unshift(page);
  let safety = 0;
  while (page.hasOlder && page.startCursor && safety < 20) {
    safety += 1;
    try {
      page = await timeline.refetch({
        direction: "before",
        cursor: page.startCursor,
        limit: PAGE_SIZE,
        projection: "canonical",
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/agent not found/i.test(msg)) {
        return { images: [] };
      }
      throw error;
    }
    pages.unshift(page);
  }

  const cwd = pages.at(-1)?.agent?.cwd ?? process.cwd();
  const home = process.env.HOME ?? "/";
  const images: LightboxImage[] = [];
  let messageIndex = 0;

  for (const { entries } of pages) {
    for (const entry of entries) {
      const item = entry.item as LooseTimelineItem;
      if (item.type !== "assistant_message" && item.type !== "user_message") {
        // Deliberately ignore tool_call (shell/read/search/grep) outputs so workspace
        // asset listings and tiny UI slices never pollute the reply lightbox.
        continue;
      }

      const role: "agent" | "user" = item.type === "user_message" ? "user" : "agent";
      const source = role === "user" ? "user" : "assistant";
      const messageId =
        typeof item.messageId === "string" && item.messageId.trim()
          ? item.messageId.trim()
          : `${role}:${messageIndex}`;
      const text = typeof item.text === "string" ? item.text : "";
      const tokens = extractOrderedTokens(text, role, source, cwd, role === "agent");
      const currentMessageIndex = messageIndex;
      messageIndex += 1;

      if (tokens.length === 0) continue;
      const msgImages = await resolveMessageImages({
        tokens,
        role,
        messageId,
        messageIndex: currentMessageIndex,
        timestamp: entry.timestamp,
        home,
      });
      images.push(...msgImages);
    }
  }

  console.log(`[image-lightbox] scanned agent ${agentId}: ${images.length} reply image(s)`);
  return { images };
}

// ---------------------------------------------------------------------------
// Image reading & macOS thumbnail generation

const THUMB_DIR = join(tmpdir(), "paseo-image-lightbox-thumbs");
const THUMB_SHORT_SIDE = 360;
const THUMB_MAX_LONG_SIDE = 720;
const RESIZABLE = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);
const execFileAsync = promisify(execFile);

async function readFileThumbnail(path: string, mimeType: string): Promise<{ mimeType: string; base64: string }> {
  const original = async () => ({
    mimeType,
    base64: (await readFile(path)).toString("base64"),
  });
  if (process.platform !== "darwin" || !RESIZABLE.has(extname(path).toLowerCase())) {
    return original();
  }
  const meta = await inspectLocalImage(path, mimeType);
  if (!meta) return original();
  const outPath = join(THUMB_DIR, `${meta.hash}-${THUMB_SHORT_SIDE}.png`);
  try {
    const cached = await readFile(outPath);
    if (cached.length > 0 && cached.length < meta.size) {
      return { mimeType: "image/png", base64: cached.toString("base64") };
    }
  } catch {
    // Cache miss
  }
  try {
    const width = meta.width;
    const height = meta.height;
    if (!(width && height)) return original();
    const longSide = Math.max(width, height);
    const shortSide = Math.min(width, height);
    const target = Math.min(Math.round((longSide * THUMB_SHORT_SIDE) / shortSide), THUMB_MAX_LONG_SIDE);
    if (target >= longSide) return original();
    await mkdir(THUMB_DIR, { recursive: true });
    await execFileAsync("sips", ["-Z", String(target), "-s", "format", "png", path, "--out", outPath]);
    const thumbBytes = await readFile(outPath);
    if (thumbBytes.length >= meta.size) return original();
    return { mimeType: "image/png", base64: thumbBytes.toString("base64") };
  } catch {
    return original();
  }
}

export async function readLightboxImage({
  id,
  thumbnail = false,
}: RpcInput<typeof readLightboxImageRpc>): Promise<{ mimeType: string; base64: string }> {
  const entry = storedEntries.get(id);
  if (!entry) {
    throw new Error("Image is not in cache. Refresh the floating gallery.");
  }
  if (entry.kind === "inline") {
    return { mimeType: entry.mimeType, base64: entry.base64 };
  }
  if (thumbnail) {
    return readFileThumbnail(entry.path, entry.mimeType);
  }
  const bytes = await readFile(entry.path);
  return { mimeType: entry.mimeType, base64: bytes.toString("base64") };
}
