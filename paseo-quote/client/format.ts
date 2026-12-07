/**
 * Text shaping and quote parsing shared by the selection bar, timeline
 * renderer, and side chat. Pure functions: no DOM, no React Native.
 */

export interface QuoteSource {
  /** Markdown when the host could serialize the selection, rendered text otherwise. */
  text: string;
  /** Set when the whole selection sits inside one code block, code span, or tool output. */
  code: { language: string | null } | null;
}

export interface ParsedQuote {
  /** Quote content with leading `> ` markers stripped. */
  raw: string;
  /** Single-line cleaned preview shown in AGY-style blue quote headers. */
  preview: string;
}

export interface ParsedQuotedUserMessage {
  quotes: ParsedQuote[];
  body: string;
}

/**
 * Formats a quote as a Markdown blockquote (`> ...`) so both models and the
 * timeline parser recognize it reliably. Multi-line code keeps its fence inside
 * the blockquote so indentation and language hints survive.
 */
export function formatQuote(source: QuoteSource): string {
  const code = source.code;
  const text = code ? normalize(source.text) : normalize(source.text).trim();
  let body: string;
  if (code && text.includes("\n")) {
    const fence = text.includes("```") ? "````" : "```";
    body = `${fence}${code.language ?? ""}\n${text}\n${fence}`;
  } else {
    body = code ? "`" + text.replace(/`/g, "\\`") + "`" : text;
  }
  return body
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
}

/** Formats one or more quotes plus an optional reply into one user message. */
export function formatQuotesWithReply(sources: readonly QuoteSource[], reply: string): string {
  const answer = reply.trim();
  const blocks = sources.map(formatQuote).filter(Boolean);
  if (blocks.length === 0) return answer;
  const joined = blocks.join("\n\n");
  return answer ? `${joined}\n\n${answer}` : joined;
}

/** Quote plus reply, as one paragraph group. */
export function formatReply(source: QuoteSource, reply: string): string {
  return formatQuotesWithReply([source], reply);
}

/**
 * Produces a single-line plain preview suitable for the compact AGY quote row:
 * strips blockquote markers, code fences, and lightweight inline Markdown noise.
 */
export function quotePreviewText(text: string): string {
  const cleanedLines = normalize(text)
    .split("\n")
    .map((line) => line.replace(/^\s*>\s?/, ""))
    .filter((line) => !/^\s*(`{3,}|~{3,})/.test(line))
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+/, "")
        .replace(/^\s*[-*+]\s+/, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1"),
    );
  const singleLine = cleanedLines.join(" ").replace(/\s+/g, " ").trim();
  return singleLine || normalize(text).replace(/\s+/g, " ").trim();
}

/**
 * Parses leading Markdown blockquote block(s) from a user message.
 * Returns null if the message does not begin with a quote.
 */
export function parseQuotedUserMessage(text: string): ParsedQuotedUserMessage | null {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  let index = 0;
  while (index < lines.length && lines[index]!.trim() === "") index += 1;
  if (index >= lines.length || !/^\s*>/.test(lines[index]!)) return null;

  const quotes: ParsedQuote[] = [];
  while (index < lines.length && /^\s*>/.test(lines[index]!)) {
    const rawLines: string[] = [];
    while (index < lines.length && /^\s*>/.test(lines[index]!)) {
      rawLines.push(lines[index]!.replace(/^\s*> ?/, ""));
      index += 1;
    }
    const raw = rawLines.join("\n").replace(/^\n+|\n+$/g, "");
    if (raw.trim()) {
      quotes.push({ raw, preview: quotePreviewText(raw) });
    }
    while (index < lines.length && lines[index]!.trim() === "") index += 1;
  }

  if (quotes.length === 0) return null;
  const body = lines.slice(index).join("\n").replace(/^\n+|\n+$/g, "");
  return { quotes, body };
}

/**
 * Where `snippet` lands after `existing` text: a blank line between paragraphs,
 * or the previous paragraph swallows the quote.
 */
export function joinParagraph(existing: string, snippet: string): string {
  if (!existing.trim()) return snippet;
  if (existing.endsWith("\n\n")) return snippet;
  if (existing.endsWith("\n")) return `\n${snippet}`;
  return `\n\n${snippet}`;
}

function normalize(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+|\n+$/g, "");
}

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

const CONTEXT_TURNS = 8;
const TURN_LIMIT = 6_000;
const CONTEXT_LIMIT = 30_000;

/**
 * Instructions for a side chat. The side agent is a fresh session: Paseo cannot
 * fork a conversation, so the recent main-chat turns travel here instead.
 */
export function buildSideChatSystemPrompt(turns: readonly ChatTurn[], quote: string): string {
  const source = findSourceTurn(turns, quote);
  const recent = turns.slice(-CONTEXT_TURNS);
  const picked = source !== null && !recent.includes(turns[source]!) ? [turns[source]!, ...recent] : recent;

  let budget = CONTEXT_LIMIT;
  const rendered: string[] = [];
  for (const turn of [...picked].reverse()) {
    const text = clip(turn.text, TURN_LIMIT);
    if (text.length > budget) break;
    budget -= text.length;
    rendered.unshift(`<${turn.role}>\n${text}\n</${turn.role}>`);
  }

  return [
    "You are a side chat branched off a main conversation in the same workspace.",
    "The user highlighted a passage from that conversation and asks about it here, so the main thread stays focused.",
    "Answer the question about the quoted passage. Keep it conversational and concise.",
    "Do not modify files or run commands that change state unless the user explicitly asks in this side chat.",
    "",
    "Recent turns of the main conversation, oldest first:",
    "<main_conversation>",
    rendered.join("\n\n"),
    "</main_conversation>",
  ].join("\n");
}

/** Index of the turn the quote was taken from, matched on letters and digits only. */
function findSourceTurn(turns: readonly ChatTurn[], quote: string): number | null {
  const needle = squash(quote).slice(0, 80);
  if (needle.length < 8) return null;
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (squash(turns[index]!.text).includes(needle)) return index;
  }
  return null;
}

function squash(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  const head = Math.floor(limit * 0.6);
  const tail = limit - head;
  return `${trimmed.slice(0, head)}\n[…]\n${trimmed.slice(-tail)}`;
}

/** Short, single-line side chat title from the question. */
export function sideChatTitle(question: string): string {
  const line = question.trim().split("\n")[0] ?? "";
  const short = line.length > 48 ? `${line.slice(0, 47)}…` : line;
  return `Side chat: ${short || "quote"}`;
}
