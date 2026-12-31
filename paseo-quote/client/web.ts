import type { PluginClientContext } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/react-native";
import { Platform } from "react-native";
import { sendReply, startSideChat, type SendBehavior } from "./actions";
import {
  formatQuote,
  formatQuotesWithReply,
  formatReply,
  joinParagraph,
  quotePreviewText,
  type QuoteSource,
} from "./format";

/*
 * Selection bar + AGY-style composer quote header.
 *
 * Web and desktop only. iOS and Android route selection through the platform
 * menu, which a plugin cannot extend (timeline quote bubbles still render
 * natively on all platforms via `addTimelineTransformer` + `addTimelineRenderer`).
 */

// ---------------------------------------------------------------------------
// Host DOM contract (Paseo 0.17–0.23+)

/** One chat transcript. Inactive tabs keep theirs mounted with `display: none`. */
const CHAT_SCROLL = '[data-testid="agent-chat-scroll"]';
/** The composer root wrapper. */
const COMPOSER_ROOT = '[data-testid="message-input-root"]';
/**
 * The composer input. Paseo 0.23+ renders a TipTap/ProseMirror `[data-prompt-editor]`
 * contenteditable surface; earlier releases render `<textarea data-composer-input>`.
 */
const COMPOSER = "[data-prompt-editor], textarea[data-composer-input]";
/** The `+` attach button inside the composer toolbar; anchors `inputWrapper`. */
const ATTACH_BUTTON = '[data-testid="message-input-attach-button"]';
/** Native attachment tray inside the composer. */
const ATTACHMENT_TRAY = '[data-testid="composer-attachment-tray"]';
/** Autocomplete popups (Paseo 0.23+ mounts `composer-autocomplete-popover` in a portal). */
const AUTOCOMPLETE_POPUP =
  '[data-testid="composer-autocomplete-popover"], [role="listbox"], [data-testid*="autocomplete"], [data-testid*="mention-menu"], [data-testid*="command-menu"]';
/** A split-view pane; its tab row names the agent whose chat it shows. */
const PANE = '[data-testid^="workspace-pane-"]';
const ACTIVE_AGENT_TAB = '[data-testid^="workspace-tab-agent_"][aria-selected="true"]';
const AGENT_TAB_PREFIX = "workspace-tab-agent_";
/** Markdown serialization hints the host puts on rendered assistant messages. */
const CODE_BLOCK = '[data-paseo-markdown-tag="pre"]';
const CODE_SPAN = '[data-paseo-markdown-tag="code"]';
const CODE_LANGUAGE_ATTRIBUTE = "data-paseo-markdown-language";
/** Monospace surfaces such as tool output. */
const CODE_SURFACE = "[data-pmono]";

// ---------------------------------------------------------------------------
// The DOM this module uses. The plugin typechecks without the DOM library.

interface DomRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface DomEvent {
  readonly type: string;
  readonly target: DomNode | null;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface DomKeyboardEvent extends DomEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly isComposing: boolean;
}

type DomListener = (event: DomEvent) => void;

interface DomEventTarget {
  addEventListener(type: string, listener: DomListener, capture?: boolean): void;
  removeEventListener(type: string, listener: DomListener, capture?: boolean): void;
  dispatchEvent(event: DomEvent): boolean;
}

interface DomNode extends DomEventTarget {
  readonly nodeType: number;
  readonly nodeValue: string | null;
  readonly parentElement: DomElement | null;
  readonly childNodes: ArrayLike<DomNode>;
  readonly isConnected: boolean;
}

interface DomStyle {
  setProperty(name: string, value: string, priority?: string): void;
  readonly color: string;
  readonly backgroundColor: string;
  readonly fontFamily: string;
}

interface DomElement extends DomNode {
  readonly tagName: string;
  readonly style: DomStyle;
  readonly children: ArrayLike<DomElement>;
  readonly offsetWidth: number;
  readonly offsetHeight: number;
  textContent: string | null;
  innerHTML: string;
  hidden: boolean;
  closest(selector: string): DomElement | null;
  matches(selector: string): boolean;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  appendChild<Child extends DomNode>(child: Child): Child;
  insertBefore<Child extends DomNode>(node: Child, child: DomNode | null): Child;
  contains(node: DomNode | null): boolean;
  remove(): void;
  getClientRects(): ArrayLike<DomRect>;
  attachShadow(init: { mode: "open" }): DomShadowRoot;
  focus(options?: { preventScroll?: boolean }): void;
}

interface DomButton extends DomElement {
  disabled: boolean;
}

interface DomShadowRoot {
  innerHTML: string;
  querySelector(selector: string): DomElement | null;
}

interface DomTextArea extends DomElement {
  value: string;
  placeholder: string;
  rows: number;
  readOnly: boolean;
  disabled: boolean;
  scrollTop: number;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly scrollHeight: number;
  setSelectionRange(start: number, end: number): void;
}

type DomComposer = DomElement;

interface DomRange {
  readonly startContainer: DomNode;
  readonly endContainer: DomNode;
  readonly commonAncestorContainer: DomNode;
  getClientRects(): ArrayLike<DomRect>;
  getBoundingClientRect(): DomRect;
  selectNodeContents(node: DomNode): void;
  collapse(toStart?: boolean): void;
}

interface DomSelection {
  readonly isCollapsed: boolean;
  readonly rangeCount: number;
  getRangeAt(index: number): DomRange;
  removeAllRanges(): void;
  addRange(range: DomRange): void;
  toString(): string;
}

interface DomDataTransfer {
  getData(format: string): string;
}

declare const window: DomEventTarget & {
  readonly innerWidth: number;
  readonly innerHeight: number;
  getSelection(): DomSelection | null;
  getComputedStyle(element: DomElement): DomStyle;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
};
declare const document: DomEventTarget & {
  readonly body: DomElement;
  createElement(tag: "div"): DomElement;
  createElement(tag: "textarea"): DomTextArea;
  createRange(): DomRange;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  execCommand(command: "insertText" | "delete", showUi?: boolean, value?: string): boolean;
};
interface DomMouseEvent extends DomEvent {
  readonly button: number;
}

interface DomStaticRangeInit {
  readonly startContainer: DomNode;
  readonly startOffset: number;
  readonly endContainer: DomNode;
  readonly endOffset: number;
}

interface DomStaticRange {
  readonly startContainer: DomNode;
  readonly startOffset: number;
  readonly endContainer: DomNode;
  readonly endOffset: number;
}

interface DomInputEventInit {
  readonly bubbles?: boolean;
  readonly cancelable?: boolean;
  readonly inputType: string;
  readonly data?: string | null;
  readonly targetRanges?: readonly DomStaticRange[];
}

interface DomKeyboardEventInit {
  readonly key: string;
  readonly code?: string;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly bubbles?: boolean;
  readonly cancelable?: boolean;
}

declare const Event: new (type: string, init?: { bubbles?: boolean }) => DomEvent;
declare const KeyboardEvent: (new (type: string, init?: DomKeyboardEventInit) => DomKeyboardEvent) | undefined;
declare const InputEvent: (new (type: string, init?: DomInputEventInit) => DomEvent) | undefined;
declare const StaticRange: (new (init: DomStaticRangeInit) => DomStaticRange) | undefined;
declare const DataTransfer: new () => DomDataTransfer;
declare const ClipboardEvent: new (
  type: string,
  init: { bubbles: boolean; cancelable: boolean; clipboardData: DomDataTransfer },
) => DomEvent;

declare const localStorage: { getItem(key: string): string | null };
declare const navigator: { readonly userAgent: string };

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

/** Where the app keeps Settings; the legacy key predates the current one. */
const APP_SETTINGS_KEYS = ["@paseo:app-settings", "@paseo:settings"];

type SendShortcut = "enter" | "mod-enter";

/** Settings → Sending → Default send, as the composer reads it. */
function readSendBehavior(): SendBehavior {
  for (const key of APP_SETTINGS_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      const value = (JSON.parse(raw) as { sendBehavior?: unknown }).sendBehavior;
      return value === "interrupt" || value === "queue" ? value : "steer";
    } catch {
      // Unreadable settings fall through to the app's own default.
    }
  }
  return "steer";
}

/** Settings → Sending → Send shortcut, as the composer reads it. */
function readSendShortcut(): SendShortcut {
  for (const key of APP_SETTINGS_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      const value = (JSON.parse(raw) as { sendShortcut?: unknown }).sendShortcut;
      return value === "mod-enter" ? "mod-enter" : "enter";
    } catch {
      // Unreadable settings fall through to the app's own default.
    }
  }
  return "enter";
}

/** Only called on the web, where `navigator` exists. */
function modKey(): string {
  return /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl";
}

// ---------------------------------------------------------------------------
// Reading a selection

interface Snapshot {
  source: QuoteSource;
  /** Rendered text, for the preview. */
  preview: string;
  first: DomRect;
  last: DomRect;
  /** Where the selection's text is taken from; supplies the popup colors. */
  anchor: DomElement;
  composer: DomComposer | null;
  agentId: string | null;
  /** True only when `agentId` lives on this plugin instance's own host daemon. */
  ownsAgent: boolean;
}

function elementOf(node: DomNode | null): DomElement | null {
  if (!node) return null;
  return node.nodeType === ELEMENT_NODE ? (node as DomElement) : node.parentElement;
}

/**
 * The live selection, or null unless it is non-empty and both of its ends sit
 * in the same chat transcript.
 */
function readSnapshot(client: PluginClientContext, ignore: DomElement): Snapshot | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const preview = selection.toString().trim();
  if (!preview) return null;

  const range = selection.getRangeAt(0);
  const start = elementOf(range.startContainer);
  const end = elementOf(range.endContainer);
  if (!start || !end || ignore.contains(start)) return null;
  const transcript = start.closest(CHAT_SCROLL);
  if (!transcript || end.closest(CHAT_SCROLL) !== transcript) return null;

  const rects = range.getClientRects();
  const bounds = range.getBoundingClientRect();
  const first = rects.length > 0 ? rects[0]! : bounds;
  const last = rects.length > 0 ? rects[rects.length - 1]! : bounds;
  if (first.width === 0 && first.height === 0) return null;

  const agentId = agentIdOf(nearestUnique(transcript, ACTIVE_AGENT_TAB));

  return {
    source: readSource(selection, range, start),
    preview,
    first,
    last,
    anchor: start,
    composer: usableComposer(nearestUnique(transcript, COMPOSER)),
    agentId,
    ownsAgent: isOwnHostAgent(client, agentId),
  };
}

function nearestUnique(from: DomElement, selector: string): DomElement | null {
  for (let node = from.parentElement; node; node = node.parentElement) {
    const visible = Array.from(node.querySelectorAll(selector)).filter(isVisible);
    if (visible.length === 1) return visible[0]!;
    if (visible.length > 1 || node.matches(PANE)) return null;
  }
  return null;
}

function isVisible(element: DomElement): boolean {
  return element.getClientRects().length > 0;
}

function isTextArea(element: DomElement): element is DomTextArea {
  return element.tagName.toUpperCase() === "TEXTAREA";
}

function usableComposer(input: DomComposer | null): DomComposer | null {
  if (!input) return null;
  if (isTextArea(input)) {
    return !input.readOnly && !input.disabled ? input : null;
  }
  if (input.getAttribute("aria-readonly") === "true") return null;
  if (input.getAttribute("contenteditable") === "false") return null;
  return input;
}

function agentIdOf(tab: DomElement | null): string | null {
  const testId = tab?.getAttribute("data-testid");
  return testId?.startsWith(AGENT_TAB_PREFIX) ? testId.slice(AGENT_TAB_PREFIX.length) || null : null;
}

function readSource(selection: DomSelection, range: DomRange, start: DomElement): QuoteSource {
  const common = elementOf(range.commonAncestorContainer);
  const block = common?.closest(CODE_BLOCK) ?? null;
  const inCode = Boolean(block || common?.closest(CODE_SPAN) || common?.closest(CODE_SURFACE));
  const code = inCode ? { language: block?.getAttribute(CODE_LANGUAGE_ATTRIBUTE) ?? null } : null;
  return { text: hostMarkdown(start) ?? selection.toString(), code };
}

function hostMarkdown(target: DomElement): string | null {
  if (typeof ClipboardEvent === "undefined" || typeof DataTransfer === "undefined") return null;
  try {
    const clipboardData = new DataTransfer();
    const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData });
    target.dispatchEvent(event);
    if (!event.defaultPrevented) return null;
    const text = clipboardData.getData("text/plain");
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reading and writing the composer (supports Paseo 0.23+ PromptEditor and legacy textarea)

function readInlineNodeText(node: DomNode): string {
  if (node.nodeType === TEXT_NODE) return node.nodeValue ?? "";
  if (node.nodeType !== ELEMENT_NODE) return "";
  const el = node as DomElement;
  const tokenSource = el.getAttribute("data-token-source");
  if (tokenSource !== null) return tokenSource;
  if (el.tagName.toUpperCase() === "BR") {
    const cls = el.getAttribute("class") ?? "";
    return cls.includes("ProseMirror-trailingBreak") ? "" : "\n";
  }
  let text = "";
  const children = el.childNodes;
  for (let i = 0; i < children.length; i += 1) {
    text += readInlineNodeText(children[i]!);
  }
  return text;
}

/** Extracts plain text from Paseo's TipTap/ProseMirror `[data-prompt-editor]` surface. */
export function readPromptEditorText(editor: DomElement): string {
  if (editor.hasAttribute("data-empty")) return "";
  const blocks = editor.children;
  if (blocks.length === 0) return readInlineNodeText(editor);
  const lines: string[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    lines.push(readInlineNodeText(blocks[i]!));
  }
  return lines.join("\n");
}

function readComposerValue(input: DomComposer): string {
  return isTextArea(input) ? input.value : readPromptEditorText(input);
}

function isComposerEmpty(input: DomComposer): boolean {
  if (isTextArea(input)) return input.value === "";
  return input.hasAttribute("data-empty") || readPromptEditorText(input) === "";
}

function findPluginComposer(client: PluginClientContext, agentId: string | null) {
  if (!agentId) return null;
  try {
    const composers = client.composers({ agentId });
    return composers.length > 0 ? composers[0]! : null;
  } catch {
    return null;
  }
}

/**
 * `client.composers({ agentId })` checks this plugin's host session synchronously.
 * Returns false for agents living on another connected Paseo host (multi-host Desktop)
 * or drafts that have not been created yet.
 */
function isOwnHostAgent(client: PluginClientContext, agentId: string | null): boolean {
  return findPluginComposer(client, agentId) !== null;
}

function setTextAreaDomValue(input: DomTextArea, next: string): boolean {
  if (!input.isConnected) return false;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
  setter?.call(input, next);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return input.value === next;
}

/**
 * Replaces the full text of Paseo 0.23+'s TipTap/ProseMirror `[data-prompt-editor]`
 * synchronously via `beforeinput` + `StaticRange` so ProseMirror's `PromptSession`
 * updates its document and `MessageInput` refs immediately (works across remote hosts
 * and drafts without relying on `client.composers`).
 */
function setPromptEditorDomValue(
  input: DomElement,
  next: string,
  options?: { ensureNewline?: boolean },
): boolean {
  if (!input.isConnected) return false;

  if (next !== "" && typeof InputEvent === "function" && typeof StaticRange === "function") {
    const payload = options?.ensureNewline && !/[\r\n]/.test(next) ? `${next}\n` : next;
    if (/[\r\n]/.test(payload)) {
      try {
        const targetRange = new StaticRange({
          startContainer: input,
          startOffset: 0,
          endContainer: input,
          endOffset: input.childNodes.length,
        });
        const beforeInput = new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: payload,
          targetRanges: [targetRange],
        });
        input.dispatchEvent(beforeInput);
        if (beforeInput.defaultPrevented) {
          const actual = readPromptEditorText(input);
          if (actual === payload || actual.trim() === next.trim()) {
            return true;
          }
        }
      } catch {
        // Fall through to execCommand fallback below.
      }
    }
  }

  input.focus({ preventScroll: true });
  const selection = window.getSelection();
  if (!selection) return false;
  const range = document.createRange();
  range.selectNodeContents(input);
  selection.removeAllRanges();
  selection.addRange(range);
  if (next === "") {
    document.execCommand("delete", false, "");
  } else {
    document.execCommand("insertText", false, next);
  }
  const actual = readPromptEditorText(input);
  return actual === next || (Boolean(options?.ensureNewline) && actual.trim() === next.trim());
}

function setComposerValue(
  client: PluginClientContext,
  agentId: string | null,
  input: DomComposer,
  next: string,
  options?: { ensureNewline?: boolean },
): boolean {
  if (!input.isConnected) return false;
  if (isTextArea(input)) {
    return setTextAreaDomValue(input, next);
  }
  const composer = findPluginComposer(client, agentId);
  if (composer) {
    try {
      composer.setPrompt(next);
      return true;
    } catch {
      // Locked or detached composer falls back to DOM editing below.
    }
  }
  return setPromptEditorDomValue(input, next, options);
}

function triggerNativeComposerSubmit(root: DomElement, composer: DomComposer): boolean {
  if (typeof KeyboardEvent === "function") {
    const shortcut = readSendShortcut();
    const isMac = modKey() === "⌘";
    composer.focus({ preventScroll: true });
    const ev = new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      metaKey: shortcut === "mod-enter" && isMac,
      ctrlKey: shortcut === "mod-enter" && !isMac,
      bubbles: true,
      cancelable: true,
    });
    composer.dispatchEvent(ev);
    if (ev.defaultPrevented) return true;
  }
  const sendButtons = root.querySelectorAll('[role="button"], button');
  for (let i = 0; i < sendButtons.length; i += 1) {
    const candidate = sendButtons[i] as DomButton;
    if (isComposerSendButton(candidate, root)) {
      candidate.dispatchEvent(new Event("click", { bubbles: true }));
      return true;
    }
  }
  return false;
}

function appendToComposer(
  client: PluginClientContext,
  agentId: string | null,
  input: DomComposer,
  snippet: string,
): boolean {
  if (!input.isConnected) return false;
  if (isTextArea(input)) {
    const before = input.value;
    const insert = joinParagraph(before, snippet);
    const next = before + insert;

    input.focus({ preventScroll: true });
    input.setSelectionRange(before.length, before.length);
    let landed = document.execCommand("insertText", false, insert) && input.value === next;
    if (!landed && input.value === before) {
      landed = setTextAreaDomValue(input, next);
    }
    if (!landed) return false;
    input.setSelectionRange(next.length, next.length);
    input.scrollTop = input.scrollHeight;
    return true;
  }

  const before = readPromptEditorText(input);
  const insert = joinParagraph(before, snippet);
  const next = before + insert;
  const composer = findPluginComposer(client, agentId);
  if (composer) {
    try {
      composer.setPrompt(next);
      void composer
        .focus({ selection: { start: next.length, end: next.length } })
        .catch(() => {
          if (input.isConnected) input.focus({ preventScroll: true });
        });
      return true;
    } catch {
      // Fall through to DOM insertion below.
    }
  }

  if (/[\r\n]/.test(next) && setPromptEditorDomValue(input, next)) {
    input.focus({ preventScroll: true });
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(input);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return true;
  }

  input.focus({ preventScroll: true });
  const selection = window.getSelection();
  if (selection) {
    const range = document.createRange();
    range.selectNodeContents(input);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    if (document.execCommand("insertText", false, insert) && readPromptEditorText(input) === next) {
      return true;
    }
  }
  return setPromptEditorDomValue(input, next);
}

function clearComposerInput(
  client: PluginClientContext,
  agentId: string | null,
  input: DomComposer,
): void {
  if (agentId) {
    for (const composer of client.composers({ agentId })) {
      try {
        composer.setPrompt("");
      } catch {
        // Locked composers fall back to DOM clearing below.
      }
    }
  }
  if (!isComposerEmpty(input)) {
    if (isTextArea(input)) {
      setTextAreaDomValue(input, "");
    } else {
      setPromptEditorDomValue(input, "");
    }
  }
}

// ---------------------------------------------------------------------------
// Colors, read from the host DOM so bars follow every Paseo theme

type Rgba = [number, number, number, number];

function parseColor(value: string): Rgba | null {
  const match = value.match(/rgba?\(([^)]+)\)/);
  if (!match) return null;
  const parts = match[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null;
  return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
}

function css([r, g, b]: Rgba, alpha = 1): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
}

function mix(a: Rgba, b: Rgba, amount: number): Rgba {
  return [
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
    a[2] + (b[2] - a[2]) * amount,
    1,
  ];
}

function luminance([r, g, b]: Rgba): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function applyPalette(host: DomElement, anchor: DomElement): void {
  const style = window.getComputedStyle(anchor);
  const foreground = parseColor(style.color) ?? [220, 220, 220, 1];
  let background: Rgba | null = null;
  for (let node: DomElement | null = anchor; node && !background; node = node.parentElement) {
    const color = parseColor(window.getComputedStyle(node).backgroundColor);
    if (color && color[3] > 0.95) background = color;
  }
  background ??= luminance(foreground) > 0.5 ? [24, 24, 27, 1] : [250, 250, 250, 1];
  const dark = luminance(background) < 0.5;
  const surface = mix(background, foreground, dark ? 0.07 : 0.025);

  const tokens: Array<[string, string]> = [
    ["--pq-fg", css(foreground)],
    ["--pq-muted", css(foreground, 0.62)],
    ["--pq-faint", css(foreground, 0.42)],
    ["--pq-border", css(foreground, dark ? 0.16 : 0.14)],
    ["--pq-hover", css(foreground, 0.09)],
    ["--pq-bg", css(surface)],
    ["--pq-field", css(background)],
    ["--pq-primary-fg", css(background)],
    ["--pq-quote-blue", dark ? "#6fa8e8" : "#2563eb"],
    ["--pq-danger", dark ? "#f87171" : "#dc2626"],
    ["--pq-shadow", dark ? "0 12px 32px rgba(0, 0, 0, 0.5)" : "0 12px 32px rgba(0, 0, 0, 0.16)"],
    ["--pq-font", style.fontFamily || "system-ui, sans-serif"],
  ];
  for (const [name, value] of tokens) host.style.setProperty(name, value);
}

// ---------------------------------------------------------------------------
// Icons & shared markup

const ICON = {
  quote:
    '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
  reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  side: '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
} as const;

const OPENING_QUOTE_GLYPH =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M6.8 3.2C4.3 4.3 2.8 6.4 2.8 9.2c0 2.1 1.3 3.6 3.1 3.6 1.6 0 2.8-1.2 2.8-2.7 0-1.5-1.1-2.6-2.5-2.6-.4 0-.8.1-1.1.2.3-1.4 1.2-2.6 2.6-3.3L6.8 3.2zm6.4 0c-2.5 1.1-4 3.2-4 6 0 2.1 1.3 3.6 3.1 3.6 1.6 0 2.8-1.2 2.8-2.7 0-1.5-1.1-2.6-2.5-2.6-.4 0-.8.1-1.1.2.3-1.4 1.2-2.6 2.6-3.3l-.9-1.2z"/></svg>';

function svg(paths: string, size = 14): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------------------
// AGY-style Composer Quote Bar (sits at the top inside the composer card)

interface PendingQuote {
  id: number;
  source: QuoteSource;
  preview: string;
  expanded: boolean;
}

interface ComposerQuoteState {
  root: DomElement;
  composer: DomComposer;
  agentId: string | null;
  host: DomElement;
  shadow: DomShadowRoot;
  list: DomElement;
  quotes: PendingQuote[];
  submitting: boolean;
}

const COMPOSER_BAR_STYLE = `
:host { all: initial; display: block; width: 100%; }
* { box-sizing: border-box; }
.list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 2px 2px 4px 2px;
  font-family: var(--pq-font);
  user-select: none;
  -webkit-user-select: none;
}
.row {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-height: 22px;
  border-radius: 6px;
}
.row[data-expanded="true"] {
  align-items: flex-start;
}
.preview-btn {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  padding: 1px 0;
  border: 0;
  background: transparent;
  color: var(--pq-quote-blue);
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
  text-align: left;
  cursor: pointer;
}
.row[data-expanded="true"] .preview-btn {
  align-items: flex-start;
}
.icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--pq-quote-blue);
  margin-top: 1px;
}
.row[data-expanded="true"] .icon {
  margin-top: 4px;
}
.text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row[data-expanded="true"] .text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-weight: 400;
  font-size: 13px;
  max-height: 120px;
  overflow-y: auto;
}
.remove {
  appearance: none;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--pq-muted);
  opacity: 0.45;
  cursor: pointer;
}
.row:hover .remove,
.remove:focus-visible {
  opacity: 1;
}
.remove:hover {
  background: var(--pq-hover);
  color: var(--pq-fg);
}
`;

/**
 * Finds the composer's rounded `inputWrapper` and the direct child inside it
 * that contains the textarea, so our quote bar sits cleanly at the top of the
 * composer card right above the text input.
 */
function findComposerInsertionPoint(
  root: DomElement,
  composer: DomComposer,
): { parent: DomElement; before: DomElement } | null {
  let child: DomElement = composer;
  for (let parent = composer.parentElement; parent; child = parent, parent = parent.parentElement) {
    if (parent.querySelector(ATTACH_BUTTON)) {
      return { parent, before: child };
    }
    if (parent === root) break;
  }
  const fallbackParent = composer.parentElement;
  return fallbackParent ? { parent: fallbackParent, before: composer } : null;
}

function hasOpenAutocomplete(root: DomElement, composer: DomComposer): boolean {
  if (composer.getAttribute("aria-expanded") === "true") return true;
  const scope = root.closest(PANE) ?? root.parentElement ?? root;
  const scopedPopups = scope.querySelectorAll(AUTOCOMPLETE_POPUP);
  for (let i = 0; i < scopedPopups.length; i += 1) {
    if (isVisible(scopedPopups[i]!)) return true;
  }
  // Paseo 0.23+ portals `composer-autocomplete-popover` outside the split pane into #overlay-root.
  const globalPopups = document.querySelectorAll('[data-testid="composer-autocomplete-popover"]');
  for (let i = 0; i < globalPopups.length; i += 1) {
    if (isVisible(globalPopups[i]!)) return true;
  }
  return false;
}

function isComposerSendButton(target: DomElement, root: DomElement): boolean {
  const button = target.closest('[role="button"], button') as DomButton | null;
  if (!button || !root.contains(button)) return false;
  if (button.disabled || button.getAttribute("aria-disabled") === "true") return false;
  if (button.closest("[data-paseo-quote-composer-bar]")) return false;
  if (button.closest(ATTACH_BUTTON) || button.closest(ATTACHMENT_TRAY)) return false;

  const testId = (button.getAttribute("data-testid") ?? "").toLowerCase();
  if (testId.includes("send") || testId.includes("submit")) return true;

  const label = (button.getAttribute("aria-label") ?? "").trim();
  if (/send|submit|steer|queue|发送|排队|插队/i.test(label)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// The floating selection bar and reply/side-chat card

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; }
.panel {
  font-family: var(--pq-font);
  font-size: 13px;
  line-height: 18px;
  color: var(--pq-fg);
  background: var(--pq-bg);
  border: 1px solid var(--pq-border);
  border-radius: 10px;
  box-shadow: var(--pq-shadow);
  user-select: none;
  -webkit-user-select: none;
}
.bar { display: flex; align-items: center; gap: 2px; padding: 3px; }
.card { display: none; flex-direction: column; gap: 8px; padding: 10px; width: min(440px, calc(100vw - 16px)); }
.panel[data-mode="card"] .bar { display: none; }
.panel[data-mode="card"] .card { display: flex; }
button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  margin: 0;
  padding: 5px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
button:hover:not(:disabled) { background: var(--pq-hover); }
button:disabled { opacity: 0.4; cursor: default; }
button[hidden] { display: none; }
.icon-only { padding: 5px 7px; }
.divider { width: 1px; align-self: stretch; margin: 4px 2px; background: var(--pq-border); }
.quote {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--pq-quote-blue);
  font-size: 13px;
  font-weight: 500;
  line-height: 19px;
  min-width: 0;
}
.quote-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
}
.quote-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.footer { display: flex; align-items: center; gap: 6px; }
.hint { flex: 1 1 auto; min-width: 0; color: var(--pq-faint); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.error { flex: 1 1 auto; min-width: 0; color: var(--pq-danger); font-size: 12px; overflow-wrap: anywhere; }
.error:empty { display: none; }
.error:not(:empty) + .hint { display: none; }
.primary { background: var(--pq-fg); color: var(--pq-primary-fg); }
.primary:hover:not(:disabled) { background: var(--pq-fg); opacity: 0.88; }
`;

const MARKUP = `
<style>${STYLE}</style>
<div class="panel" data-mode="bar">
  <div class="bar" role="toolbar" aria-label="Selection">
    <button data-action="quote" title="Quote into the message box">${svg(ICON.quote)}Quote</button>
    <button data-action="reply" title="Reply to this passage">${svg(ICON.reply)}Reply</button>
    <button data-action="side" title="Ask about this in a side chat">${svg(ICON.side)}Side chat</button>
    <span class="divider"></span>
    <button data-action="copy" class="icon-only" title="Copy as Markdown">${svg(ICON.copy)}</button>
  </div>
  <div class="card">
    <div class="quote">
      <span class="quote-icon">${OPENING_QUOTE_GLYPH}</span>
      <span class="quote-text"></span>
    </div>
    <slot name="input"></slot>
    <div class="footer">
      <span class="error" role="alert"></span>
      <span class="hint"></span>
      <button data-action="cancel">Cancel</button>
      <button data-action="add">Add to chat</button>
      <button data-action="send" class="primary">Send</button>
      <button data-action="ask" class="primary">Ask</button>
    </div>
  </div>
</div>
`;

type Mode = "hidden" | "bar" | "reply" | "side";

const GAP = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** Installs the selection bar and AGY composer quote strip. Returns cleanup; a no-op off the web. */
export function installSelectionBar(client: PluginClientContext): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};

  const host = document.createElement("div");
  host.setAttribute("data-paseo-quote", "");
  for (const [property, value] of [
    ["position", "fixed"],
    ["top", "0"],
    ["left", "0"],
    ["z-index", "2147483000"],
    ["display", "none"],
    ["margin", "0"],
    ["padding", "0"],
  ] as const) {
    host.style.setProperty(property, value, "important");
  }
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = MARKUP;
  const panel = shadow.querySelector(".panel")!;
  const quotePreview = shadow.querySelector(".quote-text")!;
  const hint = shadow.querySelector(".hint")!;
  const error = shadow.querySelector(".error")!;
  const button = (action: string) =>
    shadow.querySelector(`[data-action="${action}"]`) as DomButton;

  const field = document.createElement("textarea");
  field.setAttribute("slot", "input");
  field.setAttribute("spellcheck", "true");
  field.rows = 3;
  for (const [property, value] of [
    ["all", "unset"],
    ["display", "block"],
    ["box-sizing", "border-box"],
    ["width", "100%"],
    ["min-height", "62px"],
    ["max-height", "220px"],
    ["padding", "8px 10px"],
    ["border", "1px solid var(--pq-border)"],
    ["border-radius", "8px"],
    ["background", "var(--pq-field)"],
    ["color", "var(--pq-fg)"],
    ["font-family", "var(--pq-font)"],
    ["font-size", "13px"],
    ["line-height", "19px"],
    ["white-space", "pre-wrap"],
    ["overflow-wrap", "anywhere"],
    ["overflow-y", "auto"],
    ["resize", "vertical"],
    ["user-select", "text"],
    ["-webkit-user-select", "text"],
    ["cursor", "text"],
  ] as const) {
    field.style.setProperty(property, value, "important");
  }
  host.appendChild(field);
  document.body.appendChild(host);

  // Coordinate across multiple installed host instances in one Paseo Desktop window:
  // if another host's quote plugin owns an agent, yield that tab to the owning instance.
  type OwnerRegistry = Set<(agentId: string) => boolean>;
  const ownerGlobal = globalThis as unknown as { __paseoQuoteOwners?: OwnerRegistry };
  const ownerRegistry = (ownerGlobal.__paseoQuoteOwners ??= new Set());
  const ownsHere = (agentId: string) => isOwnHostAgent(client, agentId);
  ownerRegistry.add(ownsHere);

  const shouldYieldToAnotherHost = (agentId: string | null, owns: boolean): boolean => {
    if (owns) return false;
    if (agentId) {
      for (const check of ownerRegistry) {
        if (check !== ownsHere && check(agentId)) return true;
      }
    }
    // If no instance owns this tab (e.g. a remote host without this plugin), only the first
    // registered instance handles it as a DOM-level fallback.
    const first = ownerRegistry.values().next().value;
    return first !== undefined && first !== ownsHere;
  };

  // Active AGY quote bars keyed by composer root element.
  const composerStates = new Map<DomElement, ComposerQuoteState>();
  let nextQuoteId = 1;

  const removeComposerState = (root: DomElement) => {
    const state = composerStates.get(root);
    if (!state) return;
    state.host.remove();
    composerStates.delete(root);
  };

  const renderComposerQuotes = (state: ComposerQuoteState) => {
    if (state.quotes.length === 0) {
      removeComposerState(state.root);
      return;
    }
    applyPalette(state.host, state.composer);
    state.list.innerHTML = state.quotes
      .map((item) => {
        const display = item.expanded ? item.source.text.trim() : item.preview;
        return `<div class="row" data-quote-id="${item.id}" data-expanded="${item.expanded}">
          <button type="button" class="preview-btn" data-bar-action="toggle" data-quote-id="${item.id}" title="${escapeHtml(item.source.text.trim())}">
            <span class="icon">${OPENING_QUOTE_GLYPH}</span>
            <span class="text">${escapeHtml(display)}</span>
          </button>
          <button type="button" class="remove" data-bar-action="remove" data-quote-id="${item.id}" aria-label="Remove quote" title="Remove quote">${svg(ICON.close, 12)}</button>
        </div>`;
      })
      .join("");
  };

  const mountComposerQuoteBar = (
    composer: DomComposer,
    agentId: string | null,
  ): ComposerQuoteState | null => {
    const root = composer.closest(COMPOSER_ROOT) ?? composer.parentElement;
    if (!root) return null;

    const existing = composerStates.get(root);
    if (existing) {
      existing.composer = composer;
      if (agentId) existing.agentId = agentId;
      if (!existing.host.isConnected) {
        const target = findComposerInsertionPoint(root, composer);
        if (target) target.parent.insertBefore(existing.host, target.before);
      }
      return existing;
    }

    const insertion = findComposerInsertionPoint(root, composer);
    if (!insertion) return null;

    const barHost = document.createElement("div");
    barHost.setAttribute("data-paseo-quote-composer-bar", "");
    const barShadow = barHost.attachShadow({ mode: "open" });
    barShadow.innerHTML = `<style>${COMPOSER_BAR_STYLE}</style><div class="list"></div>`;
    const list = barShadow.querySelector(".list")!;

    const state: ComposerQuoteState = {
      root,
      composer,
      agentId,
      host: barHost,
      shadow: barShadow,
      list,
      quotes: [],
      submitting: false,
    };

    list.addEventListener("mousedown", (event) => {
      event.preventDefault();
    });
    list.addEventListener("click", (event) => {
      const btn = elementOf(event.target)?.closest("[data-bar-action]");
      if (!btn) return;
      const action = btn.getAttribute("data-bar-action");
      const id = Number(btn.getAttribute("data-quote-id"));
      if (action === "remove") {
        state.quotes = state.quotes.filter((entry) => entry.id !== id);
        renderComposerQuotes(state);
        state.composer.focus({ preventScroll: true });
      } else if (action === "toggle") {
        state.quotes = state.quotes.map((entry) =>
          entry.id === id ? { ...entry, expanded: !entry.expanded } : entry,
        );
        renderComposerQuotes(state);
      }
    });

    insertion.parent.insertBefore(barHost, insertion.before);
    composerStates.set(root, state);
    return state;
  };

  const attachQuoteToComposer = (snap: Snapshot, extraReply?: string): boolean => {
    if (!snap.composer || !snap.composer.isConnected) return false;
    const state = mountComposerQuoteBar(snap.composer, snap.agentId);
    if (!state) return false;

    const preview = quotePreviewText(snap.preview || snap.source.text);
    state.quotes = [
      ...state.quotes,
      {
        id: nextQuoteId++,
        source: snap.source,
        preview: preview || snap.preview,
        expanded: false,
      },
    ];
    renderComposerQuotes(state);

    if (extraReply && extraReply.trim()) {
      appendToComposer(client, snap.agentId, snap.composer, extraReply.trim());
    } else {
      snap.composer.focus({ preventScroll: true });
    }
    return true;
  };

  const submitComposerWithQuotes = (
    state: ComposerQuoteState,
    event: DomEvent,
    viaPointerButton = false,
  ): void => {
    if (state.submitting || state.quotes.length === 0) return;

    const body = readComposerValue(state.composer);
    const sources = state.quotes.map((item) => item.source);
    const fullText = formatQuotesWithReply(sources, body);
    if (!fullText.trim()) return;

    const resolvedAgentId =
      agentIdOf(nearestUnique(state.root, ACTIVE_AGENT_TAB)) ?? state.agentId;
    const ownsAgent = isOwnHostAgent(client, resolvedAgentId);
    const hasNativeAttachments = Boolean(state.root.querySelector(ATTACHMENT_TRAY));

    // When the agent lives on another connected Paseo host (multi-host Desktop), has native
    // attachments, is a draft, or the user clicked Paseo's native Send button (which RNW
    // fires on mouseup), materialize the quote into the composer synchronously so Paseo's
    // own submit sends it to the exact right host with its native queue/attachment pipeline.
    if (!ownsAgent || hasNativeAttachments || viaPointerButton) {
      const savedQuotes = [...state.quotes];
      removeComposerState(state.root);
      const ok = setComposerValue(client, ownsAgent ? resolvedAgentId : null, state.composer, fullText, {
        ensureNewline: true,
      });
      if (!ok) {
        const restored = mountComposerQuoteBar(state.composer, resolvedAgentId);
        if (restored) {
          restored.quotes = savedQuotes;
          renderComposerQuotes(restored);
        }
      }
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const savedQuotes = [...state.quotes];
    const savedBody = body;
    state.submitting = true;
    removeComposerState(state.root);
    clearComposerInput(client, resolvedAgentId, state.composer);

    void sendReply(client.paseo, resolvedAgentId!, fullText, readSendBehavior()).catch(
      (cause: unknown) => {
        console.error("[quote] Failed to send quoted message", cause);
        const restored = mountComposerQuoteBar(state.composer, resolvedAgentId);
        if (restored) {
          restored.quotes = savedQuotes;
          renderComposerQuotes(restored);
        }
        if (savedBody) {
          setComposerValue(client, resolvedAgentId, state.composer, savedBody);
        }
      },
    );
  };

  const onComposerKeyDown: DomListener = (raw) => {
    const event = raw as DomKeyboardEvent;
    if (event.isComposing) return;
    const target = elementOf(event.target);
    const composer = target?.closest(COMPOSER) ?? null;
    if (!composer) return;
    const root = composer.closest(COMPOSER_ROOT) ?? composer.parentElement;
    if (!root) return;
    const state = composerStates.get(root);
    if (!state || state.quotes.length === 0) return;
    state.composer = composer;

    if (event.key === "Backspace") {
      const atEmptyStart = isTextArea(composer)
        ? composer.value === "" && composer.selectionStart === 0 && composer.selectionEnd === 0
        : isComposerEmpty(composer);
      if (atEmptyStart) {
        event.preventDefault();
        event.stopPropagation();
        state.quotes = state.quotes.slice(0, -1);
        renderComposerQuotes(state);
        return;
      }
    }

    if (event.key !== "Enter" || event.shiftKey || event.altKey) {
      return;
    }
    const shortcut = readSendShortcut();
    const isSubmitKey =
      shortcut === "mod-enter"
        ? event.ctrlKey || event.metaKey
        : !event.ctrlKey && !event.metaKey;
    if (!isSubmitKey) return;
    if (hasOpenAutocomplete(root, composer)) return;

    submitComposerWithQuotes(state, event);
  };

  const onComposerSendTrigger: DomListener = (event) => {
    if (event.type === "mouseup" && (event as DomMouseEvent).button !== 0) return;
    const target = elementOf(event.target);
    if (!target) return;
    const root = target.closest(COMPOSER_ROOT);
    if (!root) return;
    const state = composerStates.get(root);
    if (!state || state.quotes.length === 0) return;
    if (!isComposerSendButton(target, root)) return;

    const composer = root.querySelector(COMPOSER);
    if (composer) state.composer = composer;
    submitComposerWithQuotes(state, event, true);
  };

  // Selection bar state machine
  let mode: Mode = "hidden";
  let snapshot: Snapshot | null = null;
  let busy = false;
  let pending = 0;
  let flashTimer = 0;

  const setError = (message: string) => {
    error.textContent = message;
  };

  const place = (anchor: DomRect, prefer: "above" | "below") => {
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const left = clamp(anchor.left + anchor.width / 2 - width / 2, GAP, window.innerWidth - width - GAP);
    const above = anchor.top - height - GAP;
    const below = anchor.bottom + GAP;
    const fitsAbove = above >= GAP;
    const fitsBelow = below + height <= window.innerHeight - GAP;
    const top =
      prefer === "above"
        ? fitsAbove || !fitsBelow
          ? above
          : below
        : fitsBelow || !fitsAbove
          ? below
          : above;
    host.style.setProperty("left", `${Math.round(left)}px`, "important");
    host.style.setProperty(
      "top",
      `${Math.round(clamp(top, GAP, window.innerHeight - height - GAP))}px`,
      "important",
    );
  };

  const setBusy = (value: boolean) => {
    busy = value;
    field.readOnly = value;
    for (const action of ["add", "send", "ask", "cancel"]) {
      button(action).disabled = value;
    }
  };

  const hide = () => {
    window.clearTimeout(flashTimer);
    mode = "hidden";
    snapshot = null;
    setBusy(false);
    field.value = "";
    setError("");
    panel.setAttribute("data-mode", "bar");
    host.style.setProperty("display", "none", "important");
  };

  const showBar = (next: Snapshot) => {
    snapshot = next;
    mode = "bar";
    panel.setAttribute("data-mode", "bar");
    button("quote").disabled = !next.composer;
    button("reply").disabled = !next.composer && !next.ownsAgent;
    const sideButton = button("side");
    sideButton.disabled = !next.ownsAgent;
    sideButton.setAttribute(
      "title",
      next.ownsAgent
        ? "Ask about this in a side chat"
        : "Side chat requires the quote plugin on this host",
    );
    button("copy").innerHTML = svg(ICON.copy);
    applyPalette(host, next.anchor);
    host.style.setProperty("display", "block", "important");
    place(next.first, "above");
  };

  const openCard = (kind: "reply" | "side") => {
    if (!snapshot) return;
    mode = kind;
    panel.setAttribute("data-mode", "card");
    quotePreview.textContent = quotePreviewText(snapshot.preview || snapshot.source.text);
    setError("");
    field.value = "";
    const canSend = Boolean(
      snapshot.ownsAgent || (snapshot.composer && isComposerEmpty(snapshot.composer)),
    );
    const canAdd = Boolean(snapshot.composer);
    button("add").hidden = kind !== "reply" || !canAdd;
    button("send").hidden = kind !== "reply" || !canSend;
    button("ask").hidden = kind !== "side";
    if (kind === "reply") {
      field.placeholder = "Reply to this passage…";
      hint.textContent =
        canSend && canAdd
          ? `Enter — send · ${modKey()}+Enter — add`
          : canSend
            ? "Enter — send"
            : "Enter — add to chat";
    } else {
      field.placeholder = "Ask about this in a side chat…";
      hint.textContent = "Enter — ask · Shift+Enter — new line";
    }
    place(snapshot.last, "below");
    field.focus({ preventScroll: true });
  };

  const quote = () => {
    if (!snapshot?.composer) return;
    if (attachQuoteToComposer(snapshot)) {
      hide();
      return;
    }
    if (appendToComposer(client, snapshot.agentId, snapshot.composer, `${formatQuote(snapshot.source)}\n\n`)) hide();
  };

  const copy = () => {
    if (!snapshot) return;
    const target = button("copy");
    void copyText(snapshot.source.text.trim()).then(() => {
      target.innerHTML = svg(ICON.check);
      window.clearTimeout(flashTimer);
      flashTimer = window.setTimeout(hide, 700);
    });
  };

  const addReply = () => {
    if (!snapshot?.composer || busy) return;
    if (attachQuoteToComposer(snapshot, field.value)) {
      hide();
      return;
    }
    if (appendToComposer(client, snapshot.agentId, snapshot.composer, formatReply(snapshot.source, field.value))) {
      hide();
    } else {
      setError("The message box is not available.");
    }
  };

  const run = async (work: () => Promise<string | void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const note = await work();
      if (!note) {
        hide();
        return;
      }
      hint.textContent = note;
      window.clearTimeout(flashTimer);
      flashTimer = window.setTimeout(hide, 1400);
    } catch (cause) {
      setBusy(false);
      setError(cause instanceof Error ? cause.message : String(cause));
      field.focus({ preventScroll: true });
    }
  };

  const send = () => {
    const current = snapshot;
    if (!current || !field.value.trim()) return;
    const text = formatReply(current.source, field.value);

    if (current.ownsAgent && current.agentId) {
      const agentId = current.agentId;
      void run(async () => {
        const outcome = await sendReply(client.paseo, agentId, text, readSendBehavior());
        return outcome === "queued" ? "Queued — sends when the current turn ends" : undefined;
      });
      return;
    }

    // Remote-host tab: materialize into the composer and submit through Paseo's native pipeline
    // when the main composer is empty; otherwise attach to the composer so drafts stay safe.
    if (current.composer && current.composer.isConnected && isComposerEmpty(current.composer)) {
      const root = current.composer.closest(COMPOSER_ROOT) ?? current.composer.parentElement;
      if (
        root &&
        setComposerValue(client, null, current.composer, text, { ensureNewline: true }) &&
        triggerNativeComposerSubmit(root, current.composer)
      ) {
        hide();
        return;
      }
    }
    addReply();
  };

  const askSide = () => {
    const current = snapshot;
    if (!current?.ownsAgent || !current.agentId || !field.value.trim()) return;
    const agentId = current.agentId;
    const question = field.value;
    void run(async () => {
      const side = await startSideChat(client.paseo, {
        agentId,
        quote: formatQuote(current.source),
        question,
      });
      client.openPanel("side-chat", {
        workspaceId: side.workspaceId,
        agentId: side.agentId,
        location: "explorer",
      });
    });
  };

  const actions: Record<string, () => void> = {
    quote,
    reply: () => openCard("reply"),
    side: () => openCard("side"),
    copy,
    cancel: hide,
    add: addReply,
    send,
    ask: askSide,
  };

  const onPanelPointerDown: DomListener = (event) => {
    if (event.target !== field) event.preventDefault();
  };
  const onPanelClick: DomListener = (event) => {
    const target = elementOf(event.target)?.closest("button[data-action]") as DomButton | null;
    const action = target?.getAttribute("data-action");
    if (action && !target!.disabled) actions[action]?.();
  };
  panel.addEventListener("mousedown", onPanelPointerDown);
  panel.addEventListener("click", onPanelClick);

  const onFieldKeyDown: DomListener = (raw) => {
    const event = raw as DomKeyboardEvent;
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      hide();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const defer = event.ctrlKey || event.metaKey;
    if (mode === "side") {
      askSide();
    } else if (
      snapshot &&
      (snapshot.ownsAgent || (snapshot.composer && isComposerEmpty(snapshot.composer))) &&
      (!defer || !snapshot.composer)
    ) {
      send();
    } else {
      addReply();
    }
  };
  field.addEventListener("keydown", onFieldKeyDown);

  const sync = () => {
    pending = 0;
    if (mode === "reply" || mode === "side") return;
    const next = readSnapshot(client, host);
    if (next && !shouldYieldToAnotherHost(next.agentId, next.ownsAgent)) showBar(next);
    else if (mode === "bar") hide();
  };
  const schedule = () => {
    if (pending === 0) pending = window.setTimeout(sync, 0);
  };

  const inside = (event: DomEvent) => event.target !== null && host.contains(event.target);

  const onPointerDown: DomListener = (event) => {
    if (inside(event) || mode === "hidden") return;
    if ((mode === "reply" || mode === "side") && field.value.trim()) return;
    hide();
  };
  const onPointerUp: DomListener = (event) => {
    if (!inside(event)) schedule();
  };
  const onKeyUp: DomListener = (raw) => {
    const event = raw as DomKeyboardEvent;
    if (event.shiftKey && !inside(event)) schedule();
  };
  const onSelectionChange: DomListener = () => {
    if (mode !== "bar") return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) hide();
  };
  const onViewportChange: DomListener = () => {
    if (mode === "bar") schedule();
  };

  document.addEventListener("keydown", onComposerKeyDown, true);
  document.addEventListener("mouseup", onComposerSendTrigger, true);
  document.addEventListener("click", onComposerSendTrigger, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("selectionchange", onSelectionChange);
  window.addEventListener("scroll", onViewportChange, true);
  window.addEventListener("resize", onViewportChange);

  return () => {
    ownerRegistry.delete(ownsHere);
    window.clearTimeout(pending);
    window.clearTimeout(flashTimer);
    document.removeEventListener("keydown", onComposerKeyDown, true);
    document.removeEventListener("mouseup", onComposerSendTrigger, true);
    document.removeEventListener("click", onComposerSendTrigger, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("pointerup", onPointerUp, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("selectionchange", onSelectionChange);
    window.removeEventListener("scroll", onViewportChange, true);
    window.removeEventListener("resize", onViewportChange);
    panel.removeEventListener("mousedown", onPanelPointerDown);
    panel.removeEventListener("click", onPanelClick);
    field.removeEventListener("keydown", onFieldKeyDown);
    for (const root of Array.from(composerStates.keys())) {
      removeComposerState(root);
    }
    host.remove();
  };
}
