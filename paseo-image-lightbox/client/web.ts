import type { PluginClientContext } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { Platform } from "react-native";
import {
  type LightboxImage,
  listAgentImagesRpc,
  readLightboxImageRpc,
} from "../shared/lightbox";

/*
 * Floating in-agent image gallery pill + multi-image lightbox.
 *
 * Web and Electron desktop only. Uses Shadow DOM for complete style isolation
 * and reads live computed colors from the active Paseo chat surface so it
 * matches every light and dark theme.
 */

// ---------------------------------------------------------------------------
// Host DOM contract (Paseo 0.17)

const CHAT_SCROLL = '[data-testid="agent-chat-scroll"]';
const PANE = '[data-testid^="workspace-pane-"]';
const ACTIVE_AGENT_TAB = '[data-testid^="workspace-tab-agent_"][aria-selected="true"]';
const AGENT_TAB_PREFIX = "workspace-tab-agent_";
const USER_MESSAGE = '[data-testid="user-message"]';
const ASSISTANT_MESSAGE = '[data-testid="assistant-message"]';
const MESSAGE_CONTAINER = `${ASSISTANT_MESSAGE}, ${USER_MESSAGE}`;
const MESSAGE_ID_ATTR = "data-message-id";
const MD_SRC_ATTR = "data-paseo-markdown-src";
const MD_ALT_ATTR = "data-paseo-markdown-alt";
const HOST_ATTR = "data-paseo-image-lightbox";

const MIN_LONG_SIDE = 180;
const MIN_SHORT_SIDE = 64;

// ---------------------------------------------------------------------------
// Minimal DOM declarations (plugin typechecks without lib.dom)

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
  stopImmediatePropagation?(): void;
}

interface DomMouseEvent extends DomEvent {
  readonly clientX: number;
  readonly clientY: number;
  readonly button: number;
}

interface DomWheelEvent extends DomMouseEvent {
  readonly deltaX: number;
  readonly deltaY: number;
}

interface DomKeyboardEvent extends DomEvent {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly isComposing: boolean;
}

type DomListener = (event: DomEvent) => void;

interface DomEventTarget {
  addEventListener(
    type: string,
    listener: DomListener,
    options?: boolean | { capture?: boolean; passive?: boolean },
  ): void;
  removeEventListener(
    type: string,
    listener: DomListener,
    options?: boolean | { capture?: boolean },
  ): void;
}

interface DomNode extends DomEventTarget {
  readonly nodeType: number;
  readonly parentElement: DomElement | null;
  readonly isConnected: boolean;
}

interface DomStyle {
  setProperty(name: string, value: string, priority?: string): void;
  readonly color: string;
  readonly backgroundColor: string;
  readonly fontFamily: string;
  transform: string;
  display: string;
  left: string;
  top: string;
  cursor: string;
}

interface DomElement extends DomNode {
  readonly tagName: string;
  readonly style: DomStyle;
  readonly clientWidth: number;
  readonly clientHeight: number;
  scrollLeft: number;
  textContent: string | null;
  innerHTML: string;
  hidden: boolean;
  closest(selector: string): DomElement | null;
  matches(selector: string): boolean;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  appendChild<Child extends DomNode>(child: Child): Child;
  contains(node: DomNode | null): boolean;
  remove(): void;
  getBoundingClientRect(): DomRect;
  getClientRects(): ArrayLike<DomRect>;
  attachShadow(init: { mode: "open" }): DomShadowRoot;
  scrollIntoView?(options?: { block?: string; inline?: string; behavior?: string }): void;
}

interface DomImageElement extends DomElement {
  src: string;
  alt: string;
  readonly complete: boolean;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
}

interface DomAnchorElement extends DomElement {
  href: string;
  download: string;
  click(): void;
}

interface DomButtonElement extends DomElement {
  disabled: boolean;
}

interface DomShadowRoot extends DomEventTarget {
  innerHTML: string;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
}

interface DomMutationObserver {
  observe(target: DomNode, options: { childList?: boolean; subtree?: boolean; attributes?: boolean }): void;
  disconnect(): void;
}

interface DomClipboardItem {
  readonly types: readonly string[];
}

declare const window: DomEventTarget & {
  readonly innerWidth: number;
  readonly innerHeight: number;
  getComputedStyle(element: DomElement): DomStyle;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
  setInterval(callback: () => void, ms: number): number;
  clearInterval(handle: number): void;
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(handle: number): void;
};

declare const document: DomEventTarget & {
  readonly body: DomElement;
  createElement(tag: "div"): DomElement;
  createElement(tag: "a"): DomAnchorElement;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
};

declare const navigator: {
  readonly userAgent: string;
  readonly clipboard?: {
    write?(items: DomClipboardItem[]): Promise<void>;
  };
};

declare const ClipboardItem:
  | (new (items: Record<string, Blob>) => DomClipboardItem)
  | undefined;

declare const MutationObserver: new (callback: () => void) => DomMutationObserver;

const ELEMENT_NODE = 1;

// ---------------------------------------------------------------------------
// Palette & helpers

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

function applyPalette(host: DomElement, anchor: DomElement | null): void {
  const target = anchor ?? document.body;
  const style = window.getComputedStyle(target);
  let foreground = parseColor(style.color) ?? [232, 232, 236, 1];
  let background: Rgba | null = null;
  for (let node: DomElement | null = target; node && !background; node = node.parentElement) {
    const color = parseColor(window.getComputedStyle(node).backgroundColor);
    if (color && color[3] > 0.95) background = color;
  }
  background ??= luminance(foreground) > 0.5 ? [22, 22, 26, 1] : [250, 250, 252, 1];
  const dark = luminance(background) < 0.5;
  // Scroll containers often inherit browser default rgb(0, 0, 0) instead of theme text color.
  if (dark && luminance(foreground) < 0.45) {
    foreground = [236, 237, 242, 1];
  } else if (!dark && luminance(foreground) > 0.6) {
    foreground = [24, 24, 28, 1];
  }
  const surface = mix(background, foreground, dark ? 0.11 : 0.03);
  const elevated = mix(background, foreground, dark ? 0.17 : 0.06);

  const tokens: Array<[string, string]> = [
    ["--pl-fg", css(foreground)],
    ["--pl-muted", css(foreground, 0.62)],
    ["--pl-border", css(foreground, dark ? 0.16 : 0.14)],
    ["--pl-hover", css(foreground, 0.1)],
    ["--pl-bg", css(surface, 0.94)],
    ["--pl-bg-solid", css(surface, 1)],
    ["--pl-elevated", css(elevated, 0.96)],
    ["--pl-accent", dark ? "#60a5fa" : "#2563eb"],
    ["--pl-accent-soft", dark ? "rgba(96, 165, 250, 0.18)" : "rgba(37, 99, 235, 0.12)"],
    ["--pl-shadow", dark ? "0 16px 42px rgba(0, 0, 0, 0.55)" : "0 14px 36px rgba(0, 0, 0, 0.18)"],
    ["--pl-font", style.fontFamily || "system-ui, -apple-system, sans-serif"],
  ];
  for (const [name, value] of tokens) host.style.setProperty(name, value);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function elementOf(node: DomNode | null): DomElement | null {
  if (!node) return null;
  return node.nodeType === ELEMENT_NODE ? (node as DomElement) : node.parentElement;
}

function isVisible(element: DomElement): boolean {
  if (!element.isConnected) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 10 && rect.height > 10;
}

function isMacElectron(): boolean {
  return navigator.userAgent.includes("Electron") && navigator.userAgent.includes("Macintosh");
}

function basenameFromSrc(src: string, fallback = "image"): string {
  const clean = src.split("#")[0]!.split("?")[0]!;
  if (clean.startsWith("data:") || clean.startsWith("blob:")) return fallback;
  const tail = clean.split(/[\\/]/).pop();
  return tail || fallback;
}

function normalizeMatchKey(raw: string): string {
  return raw
    .trim()
    .replace(/^file:\/\//i, "")
    .split("#")[0]!
    .split("?")[0]!
    .toLowerCase();
}

function nearestUnique(from: DomElement, selector: string): DomElement | null {
  for (let node = from.parentElement; node; node = node.parentElement) {
    const visible = Array.from(node.querySelectorAll(selector)).filter(isVisible);
    if (visible.length === 1) return visible[0]!;
    if (visible.length > 1 || node.matches(PANE)) return null;
  }
  return null;
}

function agentIdFromTab(tab: DomElement | null): string | null {
  const testId = tab?.getAttribute("data-testid") ?? "";
  return testId.startsWith(AGENT_TAB_PREFIX) ? testId.slice(AGENT_TAB_PREFIX.length) || null : null;
}

function agentIdForTranscript(transcript: DomElement): string | null {
  const uniqueTab = nearestUnique(transcript, ACTIVE_AGENT_TAB);
  const id = agentIdFromTab(uniqueTab);
  if (id) return id;
  // Fallback when only one active agent tab is visible in the entire window
  const allVisible = Array.from(document.querySelectorAll(ACTIVE_AGENT_TAB)).filter(isVisible);
  if (allVisible.length === 1) return agentIdFromTab(allVisible[0]!);
  return null;
}

function findActiveTranscriptAndAgent(): { transcript: DomElement; agentId: string | null } | null {
  const transcripts = Array.from(document.querySelectorAll(CHAT_SCROLL)).filter(isVisible);
  if (transcripts.length === 0) return null;

  let best: { transcript: DomElement; agentId: string | null; area: number } | null = null;
  for (const transcript of transcripts) {
    const agentId = agentIdForTranscript(transcript);
    const rect = transcript.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (!best || (agentId && !best.agentId) || (Boolean(agentId) === Boolean(best.agentId) && area > best.area)) {
      best = { transcript, agentId, area };
    }
  }
  return best ? { transcript: best.transcript, agentId: best.agentId } : null;
}

// ---------------------------------------------------------------------------
// Unified image model (message-scoped & reply-ordered)

interface ViewerImage {
  id: string;
  kind: "dom" | "file" | "url" | "inline";
  /** Display URL if already available (blob:, data:, http(s):). */
  directUri: string | null;
  /** Original path or URL for display/copy/matching. */
  src: string;
  name: string;
  role: "agent" | "user";
  source: string;
  messageId: string;
  messageIndex: number;
  orderInMessage: number;
  timestamp: string;
  mimeType?: string;
}

function readMessageId(msgEl: DomElement | null): string | null {
  if (!msgEl) return null;
  const direct = msgEl.getAttribute(MESSAGE_ID_ATTR);
  if (direct && direct.trim()) return direct.trim();
  const ancestor = msgEl.closest(`[${MESSAGE_ID_ATTR}]`);
  const inherited = ancestor?.getAttribute(MESSAGE_ID_ATTR);
  return inherited && inherited.trim() ? inherited.trim() : null;
}

function isChatContentImage(img: DomImageElement): boolean {
  const src = img.src || img.getAttribute("src") || "";
  if (!src) return false;
  if (img.closest(`[${HOST_ATTR}]`)) return false;
  const rect = img.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;

  const natW = img.naturalWidth || 0;
  const natH = img.naturalHeight || 0;
  if (img.complete && natW > 0 && natH > 0) {
    // Reject tiny UI icons / sprites / slices.
    if (Math.max(natW, natH) < MIN_LONG_SIDE || Math.min(natW, natH) < MIN_SHORT_SIDE) {
      return false;
    }
    return true;
  }
  // While still decoding, require a meaningful visual size.
  return Math.max(rect.width, rect.height) >= 80 && Math.min(rect.width, rect.height) >= 48;
}

function collectDomImagesFromElement(
  scope: DomElement,
  messageId: string,
  messageIndex: number,
  roleHint?: "agent" | "user",
): ViewerImage[] {
  const imgs = Array.from(scope.querySelectorAll("img")) as DomImageElement[];
  const out: ViewerImage[] = [];
  const seenSrc = new Set<string>();

  for (const img of imgs) {
    if (!isChatContentImage(img)) continue;
    const domSrc = img.src || img.getAttribute("src") || "";
    if (!domSrc || seenSrc.has(domSrc)) continue;
    seenSrc.add(domSrc);

    const mdOwner = img.closest(`[${MD_SRC_ATTR}]`);
    const originSrc = mdOwner?.getAttribute(MD_SRC_ATTR) || img.getAttribute(MD_SRC_ATTR) || domSrc;
    const alt =
      mdOwner?.getAttribute(MD_ALT_ATTR) ||
      img.getAttribute(MD_ALT_ATTR) ||
      img.alt ||
      img.getAttribute("alt") ||
      "";
    const inUserMsg = roleHint ? roleHint === "user" : Boolean(img.closest(USER_MESSAGE));
    const name = alt.trim() || basenameFromSrc(originSrc, inUserMsg ? "已发送图片" : "Agent 图片");

    out.push({
      id: `dom:${domSrc}`,
      kind: "dom",
      directUri: domSrc,
      src: originSrc,
      name,
      role: inUserMsg ? "user" : "agent",
      source: inUserMsg ? "user" : "assistant",
      messageId,
      messageIndex,
      orderInMessage: out.length,
      timestamp: "",
    });
  }
  return out;
}

/** Collects DOM images grouped by their reply/message container, ignoring tool rows. */
function collectDomImages(transcript: DomElement): ViewerImage[] {
  const messageNodes = Array.from(transcript.querySelectorAll(MESSAGE_CONTAINER));
  const out: ViewerImage[] = [];
  messageNodes.forEach((msgEl, idx) => {
    const isUser = msgEl.matches(USER_MESSAGE);
    const msgId = readMessageId(msgEl) ?? `dom:${isUser ? "user" : "agent"}:${idx}`;
    out.push(...collectDomImagesFromElement(msgEl, msgId, idx, isUser ? "user" : "agent"));
  });
  return out;
}

function toViewerImage(img: LightboxImage): ViewerImage {
  return {
    id: img.id,
    kind: img.kind,
    directUri: img.kind === "url" ? img.src : null,
    src: img.src,
    name: img.name,
    role: img.role,
    source: img.source,
    messageId: img.messageId,
    messageIndex: img.messageIndex,
    orderInMessage: img.orderInMessage,
    timestamp: img.timestamp,
    mimeType: img.mimeType,
  };
}

/**
 * Merges daemon and DOM images strictly WITHIN the same message so reply order is preserved
 * and images from one reply never swallow or reorder images from another reply.
 */
function mergeSingleMessageImages(daemonForMsg: LightboxImage[], domForMsg: ViewerImage[]): ViewerImage[] {
  const sortedDaemon = [...daemonForMsg]
    .sort((a, b) => a.orderInMessage - b.orderInMessage)
    .map(toViewerImage);

  if (sortedDaemon.length === 0) return [...domForMsg];
  if (domForMsg.length === 0) return sortedDaemon;

  const byKey = new Map<string, ViewerImage>();
  for (const item of sortedDaemon) {
    byKey.set(normalizeMatchKey(item.src), item);
    byKey.set(item.name.toLowerCase(), item);
  }

  const extras: ViewerImage[] = [];
  for (const dom of domForMsg) {
    const key = normalizeMatchKey(dom.src);
    const matched =
      byKey.get(key) ??
      (dom.name && !dom.name.includes("图片") ? byKey.get(dom.name.toLowerCase()) : undefined);
    if (matched) {
      if (!matched.directUri && dom.directUri) matched.directUri = dom.directUri;
      continue;
    }
    extras.push({
      ...dom,
      messageId: sortedDaemon[0]!.messageId,
      messageIndex: sortedDaemon[0]!.messageIndex,
      orderInMessage: sortedDaemon.length + extras.length,
    });
    byKey.set(key, dom);
  }

  return [...sortedDaemon, ...extras];
}

function mergeImages(daemonImages: LightboxImage[], domImages: ViewerImage[]): ViewerImage[] {
  // Group daemon images by messageId while preserving messageIndex & orderInMessage
  const daemonByMsg = new Map<string, LightboxImage[]>();
  const msgOrder: string[] = [];
  for (const img of daemonImages) {
    let list = daemonByMsg.get(img.messageId);
    if (!list) {
      list = [];
      daemonByMsg.set(img.messageId, list);
      msgOrder.push(img.messageId);
    }
    list.push(img);
  }

  const domByMsg = new Map<string, ViewerImage[]>();
  for (const dom of domImages) {
    let list = domByMsg.get(dom.messageId);
    if (!list) {
      list = [];
      domByMsg.set(dom.messageId, list);
    }
    list.push(dom);
  }

  const merged: ViewerImage[] = [];
  const consumedDomMsgs = new Set<string>();

  for (const msgId of msgOrder) {
    const dList = daemonByMsg.get(msgId) ?? [];
    const domList = domByMsg.get(msgId) ?? [];
    if (domList.length > 0) consumedDomMsgs.add(msgId);
    merged.push(...mergeSingleMessageImages(dList, domList));
  }

  // Attach any remaining DOM-only messages (e.g. pasted user uploads not in text timeline)
  // while skipping DOM messages whose images already matched a daemon reply by src/name.
  const allDaemonKeys = new Set<string>();
  for (const item of merged) {
    allDaemonKeys.add(normalizeMatchKey(item.src));
  }
  let extraMsgIndex = msgOrder.length;
  for (const [domMsgId, domList] of domByMsg) {
    if (consumedDomMsgs.has(domMsgId)) continue;
    const unmatched: ViewerImage[] = [];
    for (const dom of domList) {
      const key = normalizeMatchKey(dom.src);
      if (allDaemonKeys.has(key)) {
        // Hydrate directUri on matching latest daemon entry
        for (let i = merged.length - 1; i >= 0; i -= 1) {
          if (normalizeMatchKey(merged[i]!.src) === key) {
            if (!merged[i]!.directUri && dom.directUri) merged[i]!.directUri = dom.directUri;
            break;
          }
        }
      } else {
        unmatched.push({
          ...dom,
          messageIndex: extraMsgIndex,
          orderInMessage: unmatched.length,
        });
      }
    }
    if (unmatched.length > 0) {
      merged.push(...unmatched);
      extraMsgIndex += 1;
    }
  }

  return merged;
}

// ---------------------------------------------------------------------------
// Icons

const ICONS = {
  images:
    '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  refresh:
    '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  zoomIn: '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="11" x2="11" y1="8" y2="14"/><line x1="8" x2="14" y1="11" y2="11"/>',
  zoomOut: '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="8" x2="14" y1="11" y2="11"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
} as const;

function svg(path: string, size = 16): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

// ---------------------------------------------------------------------------
// Shadow DOM Styles

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; }

.pill {
  position: fixed;
  z-index: 2147482900;
  display: none;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--pl-border);
  background: var(--pl-bg);
  color: var(--pl-fg);
  font-family: var(--pl-font);
  font-size: 12.5px;
  font-weight: 500;
  box-shadow: var(--pl-shadow);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  -webkit-app-region: no-drag !important;
  app-region: no-drag !important;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  transition: transform 0.14s ease, background 0.14s ease, border-color 0.14s ease;
}
.pill > * { pointer-events: none; }
.pill:hover {
  background: var(--pl-elevated);
  border-color: var(--pl-accent);
  transform: translateY(-1px);
}
.pill.visible { display: inline-flex; }
.pill-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--pl-accent-soft);
  color: var(--pl-accent);
  font-size: 11px;
  font-weight: 600;
}

.popover {
  position: fixed;
  z-index: 2147482950;
  display: none;
  flex-direction: column;
  width: min(440px, calc(100vw - 32px));
  max-height: min(560px, calc(100vh - 96px));
  border-radius: 14px;
  border: 1px solid var(--pl-border);
  background: var(--pl-bg);
  color: var(--pl-fg);
  font-family: var(--pl-font);
  box-shadow: var(--pl-shadow);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  -webkit-app-region: no-drag !important;
  app-region: no-drag !important;
  overflow: hidden;
  user-select: none;
  -webkit-user-select: none;
}
.popover * {
  -webkit-app-region: no-drag !important;
  app-region: no-drag !important;
}
.popover.open { display: flex; }

.pop-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--pl-border);
}
.pop-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 600;
}
.pop-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.icon-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  min-width: 28px;
  padding: 0 7px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.icon-btn > * { pointer-events: none; }
.icon-btn:hover:not(:disabled) { background: var(--pl-hover); }
.icon-btn:disabled { opacity: 0.35; cursor: default; }

.tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--pl-border);
}
.tab {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--pl-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  padding: 4px 9px;
  cursor: pointer;
}
.tab:hover { background: var(--pl-hover); color: var(--pl-fg); }
.tab.active {
  background: var(--pl-accent-soft);
  color: var(--pl-accent);
  border-color: var(--pl-accent-soft);
}

.grid-wrap {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.reply-group {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.reply-group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--pl-muted);
}
.grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.tile {
  appearance: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--pl-fg);
  text-align: left;
  cursor: pointer;
  min-width: 0;
}
.tile-box {
  position: relative;
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 9px;
  overflow: hidden;
  border: 1px solid var(--pl-border);
  background: rgba(127, 127, 127, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
}
.tile:hover .tile-box {
  border-color: var(--pl-accent);
}
.tile-box img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.tile-tag {
  position: absolute;
  left: 5px;
  bottom: 5px;
  padding: 1px 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(0, 0, 0, 0.65);
  color: #fff;
  backdrop-filter: blur(6px);
}
.tile-tag.agent {
  background: rgba(37, 99, 235, 0.82);
}
.tile-name {
  font-size: 11px;
  color: var(--pl-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.empty {
  padding: 36px 16px;
  text-align: center;
  color: var(--pl-muted);
  font-size: 13px;
  line-height: 1.5;
}

/* Full-screen Multi-Image Lightbox */
:host([data-lightbox-open]) {
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483600 !important;
  -webkit-app-region: no-drag !important;
  app-region: no-drag !important;
}
.lightbox {
  position: fixed;
  inset: 0;
  z-index: 2147483600;
  display: none;
  flex-direction: column;
  background: rgba(10, 10, 14, 0.92);
  color: #f3f4f6;
  font-family: var(--pl-font);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  -webkit-app-region: no-drag !important;
  app-region: no-drag !important;
  user-select: none;
  -webkit-user-select: none;
}
.lightbox * {
  -webkit-app-region: no-drag !important;
  app-region: no-drag !important;
}
.lightbox.open { display: flex; }

.lb-top {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 52px;
  padding: 0 16px;
  background: rgba(18, 18, 22, 0.84);
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.lb-top.mac-inset { padding-left: 86px; }
.lb-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}
.lb-counter {
  flex: 0 0 auto;
  font-size: 12.5px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}
.lb-role {
  flex: 0 0 auto;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.12);
  color: #e5e7eb;
}
.lb-role.agent {
  background: rgba(59, 130, 246, 0.28);
  color: #93c5fd;
}
.lb-name {
  font-size: 13.5px;
  font-weight: 500;
  color: #f9fafb;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lb-tools {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
}
.lb-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  min-width: 32px;
  padding: 0 9px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
  color: #f3f4f6;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.lb-btn > * { pointer-events: none; }
.lb-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
}
.lb-btn:disabled { opacity: 0.35; cursor: default; }

.lb-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
}
.lb-stage.dragging { cursor: grabbing; }
.lb-img {
  max-width: 92%;
  max-height: 92%;
  object-fit: contain;
  border-radius: 4px;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55);
  transform-origin: center center;
  will-change: transform;
  pointer-events: auto;
  -webkit-user-drag: none;
}
.lb-status {
  color: rgba(255, 255, 255, 0.65);
  font-size: 13px;
}

.lb-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 44px;
  height: 44px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(18, 18, 22, 0.72);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  z-index: 3;
  transition: background 0.15s ease, transform 0.15s ease;
}
.lb-nav > * { pointer-events: none; }
.lb-nav:hover:not(:disabled) {
  background: rgba(37, 99, 235, 0.85);
  transform: translateY(-50%) scale(1.06);
}
.lb-nav:disabled {
  opacity: 0.22;
  cursor: default;
}
.lb-prev { left: 18px; }
.lb-next { right: 18px; }

.lb-bottom {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 16px 10px;
  background: rgba(18, 18, 22, 0.88);
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.lb-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
  padding: 2px 0;
  scrollbar-width: thin;
}
.lb-thumb {
  position: relative;
  flex: 0 0 auto;
  width: 56px;
  height: 56px;
  padding: 0;
  border-radius: 7px;
  overflow: hidden;
  border: 2px solid transparent;
  background: rgba(255, 255, 255, 0.08);
  opacity: 0.62;
  cursor: pointer;
  transition: opacity 0.12s ease, border-color 0.12s ease, transform 0.12s ease;
}
.lb-thumb:hover { opacity: 0.92; }
.lb-thumb.active {
  opacity: 1;
  border-color: #60a5fa;
  transform: translateY(-1px);
}
.lb-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.lb-path {
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.55);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lb-toast {
  position: absolute;
  top: 66px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(20, 20, 26, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: #fff;
  font-size: 12.5px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.18s ease;
  z-index: 10;
}
.lb-toast.show { opacity: 1; }
`;

const MARKUP = `
<style>${STYLE}</style>
<button type="button" class="pill" data-el="pill" title="查看本会话全部图片">
  ${svg(ICONS.images, 15)}
  <span>图片</span>
  <span class="pill-badge" data-el="pill-count">0</span>
</button>

<div class="popover" data-el="popover" role="dialog" aria-label="会话图片画廊">
  <div class="pop-header">
    <div class="pop-title">
      ${svg(ICONS.images, 15)}
      <span>会话图片</span>
    </div>
    <div class="pop-actions">
      <button type="button" class="icon-btn" data-action="refresh" title="重新扫描会话图片">${svg(ICONS.refresh, 14)}</button>
      <button type="button" class="icon-btn" data-action="close-popover" title="关闭">${svg(ICONS.close, 15)}</button>
    </div>
  </div>
  <div class="tabs" data-el="tabs">
    <button type="button" class="tab active" data-filter="all">全部</button>
    <button type="button" class="tab" data-filter="agent">Agent 输出</button>
    <button type="button" class="tab" data-filter="user">我发送的</button>
  </div>
  <div class="grid-wrap" data-el="grid-wrap"></div>
</div>

<div class="lightbox" data-el="lightbox" role="dialog" aria-modal="true" aria-label="图片灯箱">
  <div class="lb-top" data-el="lb-top">
    <div class="lb-meta">
      <span class="lb-counter" data-el="lb-counter">1 / 1</span>
      <span class="lb-role" data-el="lb-role">Agent</span>
      <span class="lb-name" data-el="lb-name"></span>
    </div>
    <div class="lb-tools">
      <button type="button" class="lb-btn" data-lb="zoom-out" title="缩小 (-)">${svg(ICONS.zoomOut, 15)}</button>
      <button type="button" class="lb-btn" data-lb="reset" title="重置缩放 (0)" data-el="lb-zoom">100%</button>
      <button type="button" class="lb-btn" data-lb="zoom-in" title="放大 (+)">${svg(ICONS.zoomIn, 15)}</button>
      <button type="button" class="lb-btn" data-lb="rotate" title="旋转 90° (R)">${svg(ICONS.rotate, 15)}</button>
      <button type="button" class="lb-btn" data-lb="copy-image" title="复制图片">${svg(ICONS.copy, 14)}<span>复制图</span></button>
      <button type="button" class="lb-btn" data-lb="copy-path" title="复制路径" data-el="lb-copy-path">路径</button>
      <button type="button" class="lb-btn" data-lb="download" title="下载图片">${svg(ICONS.download, 15)}</button>
      <button type="button" class="lb-btn" data-lb="close" title="关闭 (Esc)">${svg(ICONS.close, 16)}</button>
    </div>
  </div>
  <div class="lb-stage" data-el="lb-stage">
    <button type="button" class="lb-nav lb-prev" data-lb="prev" title="上一张 (←)">${svg(ICONS.left, 22)}</button>
    <div class="lb-status" data-el="lb-status"></div>
    <img class="lb-img" data-el="lb-img" alt="" hidden />
    <button type="button" class="lb-nav lb-next" data-lb="next" title="下一张 (→)">${svg(ICONS.right, 22)}</button>
    <div class="lb-toast" data-el="lb-toast"></div>
  </div>
  <div class="lb-bottom" data-el="lb-bottom">
    <div class="lb-strip" data-el="lb-strip"></div>
    <div class="lb-path" data-el="lb-path"></div>
  </div>
</div>
`;

// ---------------------------------------------------------------------------
// Controller

export interface FloatingLightboxController {
  openGallery(): void;
  dispose(): void;
}

type FilterKind = "all" | "agent" | "user";

export function installFloatingImageLightbox(
  client: PluginClientContext,
): FloatingLightboxController {
  if (Platform.OS !== "web" || typeof document === "undefined") {
    return { openGallery() {}, dispose() {} };
  }

  let disposed = false;

  const host = document.createElement("div");
  host.setAttribute(HOST_ATTR, "");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = MARKUP;
  document.body.appendChild(host);

  const el = <T extends DomElement = DomElement>(name: string) =>
    shadow.querySelector(`[data-el="${name}"]`) as T;

  const pillEl = el<DomButtonElement>("pill");
  const pillCountEl = el("pill-count");
  const popoverEl = el("popover");
  const tabsEl = el("tabs");
  const gridWrapEl = el("grid-wrap");

  const lightboxEl = el("lightbox");
  const lbTopEl = el("lb-top");
  const lbCounterEl = el("lb-counter");
  const lbRoleEl = el("lb-role");
  const lbNameEl = el("lb-name");
  const lbZoomEl = el<DomButtonElement>("lb-zoom");
  const lbCopyPathEl = el<DomButtonElement>("lb-copy-path");
  const lbStageEl = el("lb-stage");
  const lbStatusEl = el("lb-status");
  const lbImgEl = el<DomImageElement>("lb-img");
  const lbPrevEl = shadow.querySelector('[data-lb="prev"]') as DomButtonElement;
  const lbNextEl = shadow.querySelector('[data-lb="next"]') as DomButtonElement;
  const lbStripEl = el("lb-strip");
  const lbPathEl = el("lb-path");
  const lbToastEl = el("lb-toast");

  if (isMacElectron()) {
    lbTopEl.setAttribute("class", "lb-top mac-inset");
  }

  // State
  let activeAgentId: string | null = null;
  let activeTranscript: DomElement | null = null;
  let daemonCache = new Map<string, LightboxImage[]>();
  let allImages: ViewerImage[] = [];
  let filter: FilterKind = "all";
  let popoverOpen = false;

  // Lightbox state
  let lightboxOpen = false;
  let lbItems: ViewerImage[] = [];
  let lbIndex = 0;
  let lbScale = 1;
  let lbRotate = 0;
  let lbOffsetX = 0;
  let lbOffsetY = 0;
  let lbLoadSeq = 0;
  let toastTimer: number | null = null;

  // URI caches (id -> data URI)
  const thumbCache = new Map<string, string>();
  const fullCache = new Map<string, string>();
  const inflightLoads = new Map<string, Promise<string | null>>();

  function showToast(text: string): void {
    lbToastEl.textContent = text;
    lbToastEl.setAttribute("class", "lb-toast show");
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      lbToastEl.setAttribute("class", "lb-toast");
      toastTimer = null;
    }, 1600);
  }

  async function resolveUri(item: ViewerImage, thumbnail: boolean): Promise<string | null> {
    if (item.directUri) return item.directUri;
    const cache = thumbnail ? thumbCache : fullCache;
    const hit = cache.get(item.id) ?? (!thumbnail ? null : fullCache.get(item.id));
    if (hit) return hit;

    const key = `${thumbnail ? "t" : "f"}:${item.id}`;
    const existing = inflightLoads.get(key);
    if (existing) return existing;

    const promise = client
      .rpc(readLightboxImageRpc, { id: item.id, thumbnail })
      .then((res) => {
        const uri = `data:${res.mimeType};base64,${res.base64}`;
        cache.set(item.id, uri);
        return uri;
      })
      .catch(() => null)
      .finally(() => {
        inflightLoads.delete(key);
      });

    inflightLoads.set(key, promise);
    return promise;
  }

  function filteredImages(): ViewerImage[] {
    if (filter === "all") return allImages;
    return allImages.filter((item) => item.role === filter);
  }

  function recomputeMerged(): void {
    const domImages = activeTranscript ? collectDomImages(activeTranscript) : [];
    const daemonImages = activeAgentId ? (daemonCache.get(activeAgentId) ?? []) : [];
    allImages = mergeImages(daemonImages, domImages);
    updatePill();
    if (popoverOpen) renderPopoverGrid();
  }

  // Track which agentIds belong to this plugin's host so remote-host or closed tabs
  // never trigger repeated AgentNotFoundError RPCs on the local daemon.
  const knownHostAgents = new Set<string>();
  const missingHostAgents = new Set<string>();
  let hostAgentIndexLoaded = false;
  let hostAgentListInflight: Promise<void> | null = null;

  async function refreshHostAgentIndex(): Promise<void> {
    if (hostAgentListInflight) return hostAgentListInflight;
    hostAgentListInflight = (async () => {
      try {
        const listed = await client.paseo.agents.list({});
        for (const entry of listed.entries) {
          knownHostAgents.add(entry.agent.id);
          missingHostAgents.delete(entry.agent.id);
        }
        hostAgentIndexLoaded = true;
      } catch {
        // Keep current cache on transient network errors.
      } finally {
        hostAgentListInflight = null;
      }
    })();
    return hostAgentListInflight;
  }

  async function agentBelongsToHost(agentId: string): Promise<boolean> {
    if (knownHostAgents.has(agentId)) return true;
    try {
      if (client.composers({ agentId }).length > 0) {
        knownHostAgents.add(agentId);
        missingHostAgents.delete(agentId);
        return true;
      }
    } catch {
      // Older hosts without composers() fall through to agents.list().
    }
    if (missingHostAgents.has(agentId)) return false;
    await refreshHostAgentIndex();
    if (knownHostAgents.has(agentId)) return true;
    if (hostAgentIndexLoaded) {
      missingHostAgents.add(agentId);
      return false;
    }
    return true;
  }

  function isAgentNotFoundError(cause: unknown): boolean {
    const msg = cause instanceof Error ? cause.message : String(cause);
    return /agent not found/i.test(msg);
  }

  let fetchSeq = 0;
  async function refreshDaemonImages(agentId: string | null): Promise<void> {
    if (!agentId || disposed) return;
    if (!(await agentBelongsToHost(agentId)) || disposed) return;
    const seq = ++fetchSeq;
    try {
      const result = await client.rpc(listAgentImagesRpc, { agentId });
      if (disposed || seq !== fetchSeq) return;
      daemonCache.set(agentId, result.images);
      if (activeAgentId === agentId) {
        recomputeMerged();
      }
    } catch (cause) {
      if (isAgentNotFoundError(cause)) {
        knownHostAgents.delete(agentId);
        missingHostAgents.add(agentId);
      }
      // Fall back silently to DOM-collected images.
    }
  }

  function positionFloatingControls(): void {
    if (!activeTranscript || !isVisible(activeTranscript)) {
      pillEl.setAttribute("class", "pill");
      if (popoverOpen) closePopover();
      return;
    }
    const rect = activeTranscript.getBoundingClientRect();
    const rightGap = Math.max(12, window.innerWidth - rect.right + 18);
    const topPos = Math.max(10, rect.top + 12);

    pillEl.style.setProperty("right", `${rightGap}px`);
    pillEl.style.setProperty("top", `${topPos}px`);

    popoverEl.style.setProperty("right", `${rightGap}px`);
    popoverEl.style.setProperty("top", `${topPos + 40}px`);
  }

  function updatePill(): void {
    if (!activeTranscript || !isVisible(activeTranscript) || allImages.length === 0) {
      pillEl.setAttribute("class", "pill");
      return;
    }
    applyPalette(host, activeTranscript);
    positionFloatingControls();
    pillCountEl.textContent = String(allImages.length);
    const agentCount = allImages.filter((i) => i.role === "agent").length;
    const userCount = allImages.length - agentCount;
    pillEl.setAttribute(
      "title",
      `查看本会话全部图片（共 ${allImages.length} 张 · Agent ${agentCount} · 我 ${userCount}）`,
    );
    pillEl.setAttribute("class", "pill visible");
  }

  function updateFilterTabs(): void {
    const total = allImages.length;
    const agentCount = allImages.filter((i) => i.role === "agent").length;
    const userCount = total - agentCount;
    const labels: Record<FilterKind, string> = {
      all: `全部 (${total})`,
      agent: `Agent 输出 (${agentCount})`,
      user: `我发送的 (${userCount})`,
    };
    const buttons = Array.from(tabsEl.querySelectorAll("[data-filter]"));
    for (const btn of buttons) {
      const f = btn.getAttribute("data-filter") as FilterKind;
      btn.textContent = labels[f] ?? f;
      btn.setAttribute("class", f === filter ? "tab active" : "tab");
    }
  }

  function groupByMessageNewestFirst(items: ViewerImage[]): Array<{ messageId: string; role: "agent" | "user"; items: ViewerImage[] }> {
    const groups = new Map<string, { messageId: string; role: "agent" | "user"; messageIndex: number; items: ViewerImage[] }>();
    for (const item of items) {
      let group = groups.get(item.messageId);
      if (!group) {
        group = {
          messageId: item.messageId,
          role: item.role,
          messageIndex: item.messageIndex,
          items: [],
        };
        groups.set(item.messageId, group);
      }
      group.items.push(item);
    }
    const list = [...groups.values()];
    for (const g of list) {
      g.items.sort((a, b) => a.orderInMessage - b.orderInMessage);
    }
    // Show latest replies at the top while keeping images inside each reply in exact reading order.
    list.sort((a, b) => b.messageIndex - a.messageIndex);
    return list;
  }

  function renderPopoverGrid(): void {
    updateFilterTabs();
    const items = filteredImages();
    if (items.length === 0) {
      gridWrapEl.innerHTML = `<div class="empty">当前筛选下还没有回答输出的图片。<br/>仅展示对话回答中的大图，工具日志与细小切图已自动过滤。</div>`;
      return;
    }
    const groups = groupByMessageNewestFirst(items);
    const totalReplies = groups.length;
    gridWrapEl.innerHTML = groups
      .map((group, gIdx) => {
        const label =
          group.role === "user"
            ? `我发送的图片`
            : gIdx === 0 && filter !== "user"
              ? `最新回答`
              : `第 ${totalReplies - gIdx} 条回答`;
        const tiles = group.items
          .map((item, idx) => {
            const cached = item.directUri ?? thumbCache.get(item.id) ?? fullCache.get(item.id);
            const tagClass = item.role === "agent" ? "tile-tag agent" : "tile-tag";
            const tagText = item.role === "agent" ? "Agent" : "我";
            return `<button type="button" class="tile" data-msg-id="${escapeHtml(group.messageId)}" data-msg-index="${idx}" data-image-id="${escapeHtml(item.id)}" title="${escapeHtml(item.name)}">
              <div class="tile-box">
                ${cached ? `<img src="${escapeHtml(cached)}" alt="" loading="lazy" />` : `<span style="font-size:11px;opacity:.5">加载中</span>`}
                <span class="${tagClass}">${tagText}</span>
              </div>
              <span class="tile-name">${escapeHtml(item.name)}</span>
            </button>`;
          })
          .join("");
        return `<div class="reply-group">
          <div class="reply-group-title">
            <span>${label}</span>
            <span>${group.items.length} 张</span>
          </div>
          <div class="grid">${tiles}</div>
        </div>`;
      })
      .join("");

    // Hydrate missing thumbnails lazily.
    for (const item of items) {
      if (item.directUri || thumbCache.has(item.id) || fullCache.has(item.id)) continue;
      void resolveUri(item, true).then((uri) => {
        if (!uri || !popoverOpen || disposed) return;
        const buttons = Array.from(gridWrapEl.querySelectorAll("[data-image-id]"));
        for (const btn of buttons) {
          if (btn.getAttribute("data-image-id") === item.id) {
            const box = btn.querySelector(".tile-box");
            if (box && !box.querySelector("img")) {
              const tagClass = item.role === "agent" ? "tile-tag agent" : "tile-tag";
              const tagText = item.role === "agent" ? "Agent" : "我";
              box.innerHTML = `<img src="${escapeHtml(uri)}" alt="" /><span class="${tagClass}">${tagText}</span>`;
            }
          }
        }
      });
    }
  }

  function openPopover(): void {
    syncActiveSurface();
    if (activeTranscript) applyPalette(host, activeTranscript);
    positionFloatingControls();
    popoverOpen = true;
    popoverEl.setAttribute("class", "popover open");
    recomputeMerged();
    renderPopoverGrid();
    void refreshDaemonImages(activeAgentId);
  }

  function closePopover(): void {
    popoverOpen = false;
    popoverEl.setAttribute("class", "popover");
  }

  // -------------------------------------------------------------------------
  // Lightbox rendering & interaction

  function applyTransform(): void {
    lbImgEl.style.transform = `translate3d(${lbOffsetX}px, ${lbOffsetY}px, 0) scale(${lbScale}) rotate(${lbRotate}deg)`;
    lbZoomEl.textContent = `${Math.round(lbScale * 100)}%`;
  }

  function resetTransform(): void {
    lbScale = 1;
    lbRotate = 0;
    lbOffsetX = 0;
    lbOffsetY = 0;
    applyTransform();
  }

  function renderStrip(): void {
    if (lbItems.length <= 1) {
      lbStripEl.innerHTML = "";
      lbStripEl.hidden = true;
      return;
    }
    lbStripEl.hidden = false;
    lbStripEl.innerHTML = lbItems
      .map((item, idx) => {
        const cached = item.directUri ?? thumbCache.get(item.id) ?? fullCache.get(item.id);
        const cls = idx === lbIndex ? "lb-thumb active" : "lb-thumb";
        return `<button type="button" class="${cls}" data-strip-index="${idx}" data-strip-id="${escapeHtml(item.id)}" title="${escapeHtml(item.name)}">
          ${cached ? `<img src="${escapeHtml(cached)}" alt="" />` : ""}
        </button>`;
      })
      .join("");

    const activeThumb = lbStripEl.querySelector(".lb-thumb.active");
    activeThumb?.scrollIntoView?.({ block: "nearest", inline: "center", behavior: "smooth" });

    for (const item of lbItems) {
      if (item.directUri || thumbCache.has(item.id) || fullCache.has(item.id)) continue;
      void resolveUri(item, true).then((uri) => {
        if (!uri || !lightboxOpen || disposed) return;
        const buttons = Array.from(lbStripEl.querySelectorAll("[data-strip-id]"));
        for (const btn of buttons) {
          if (btn.getAttribute("data-strip-id") === item.id && !btn.querySelector("img")) {
            btn.innerHTML = `<img src="${escapeHtml(uri)}" alt="" />`;
          }
        }
      });
    }
  }

  function showLightboxImage(index: number): void {
    if (lbItems.length === 0) return;
    lbIndex = Math.max(0, Math.min(index, lbItems.length - 1));
    const item = lbItems[lbIndex]!;
    resetTransform();

    lbCounterEl.textContent = `${lbIndex + 1} / ${lbItems.length}`;
    lbRoleEl.textContent = item.role === "agent" ? "Agent" : "我";
    lbRoleEl.setAttribute("class", item.role === "agent" ? "lb-role agent" : "lb-role");
    lbNameEl.textContent = item.name;
    lbPrevEl.disabled = lbIndex <= 0;
    lbNextEl.disabled = lbIndex >= lbItems.length - 1;

    const showablePath = item.kind === "file" || item.kind === "url" || (!item.src.startsWith("data:") && !item.src.startsWith("blob:") && !item.src.startsWith("inline:"));
    lbCopyPathEl.hidden = !showablePath;
    lbPathEl.textContent = showablePath ? `${item.source} · ${item.src}` : `${item.source} · 内联图片`;

    // Update active thumbnail without rebuilding if already rendered
    const thumbs = Array.from(lbStripEl.querySelectorAll("[data-strip-index]"));
    if (thumbs.length === lbItems.length) {
      for (const thumb of thumbs) {
        const idx = Number(thumb.getAttribute("data-strip-index"));
        thumb.setAttribute("class", idx === lbIndex ? "lb-thumb active" : "lb-thumb");
        if (idx === lbIndex) {
          thumb.scrollIntoView?.({ block: "nearest", inline: "center", behavior: "smooth" });
        }
      }
    } else {
      renderStrip();
    }

    const seq = ++lbLoadSeq;
    const immediate = item.directUri ?? fullCache.get(item.id);
    if (immediate) {
      lbStatusEl.textContent = "";
      lbImgEl.src = immediate;
      lbImgEl.hidden = false;
    } else {
      lbImgEl.hidden = true;
      lbStatusEl.textContent = "加载原图中…";
      void resolveUri(item, false).then((uri) => {
        if (disposed || !lightboxOpen || seq !== lbLoadSeq) return;
        if (uri) {
          lbStatusEl.textContent = "";
          lbImgEl.src = uri;
          lbImgEl.hidden = false;
        } else {
          lbStatusEl.textContent = "图片加载失败（文件可能已被移动或删除）";
        }
      });
    }

    // Preload adjacent images silently for instant switching.
    for (const neighbor of [lbItems[lbIndex - 1], lbItems[lbIndex + 1]]) {
      if (neighbor && !neighbor.directUri && !fullCache.has(neighbor.id)) {
        void resolveUri(neighbor, false);
      }
    }
  }

  function openLightbox(items: ViewerImage[], startIndex: number): void {
    if (items.length === 0) return;
    closePopover();
    lbItems = [...items];
    lightboxOpen = true;
    host.setAttribute("data-lightbox-open", "");
    host.setAttribute("data-window-no-drag", "");
    host.setAttribute("data-window-overlay-host", "");
    lightboxEl.setAttribute("class", "lightbox open");
    renderStrip();
    showLightboxImage(startIndex);
  }

  function closeLightbox(): void {
    lightboxOpen = false;
    host.removeAttribute("data-lightbox-open");
    host.removeAttribute("data-window-no-drag");
    host.removeAttribute("data-window-overlay-host");
    lightboxEl.setAttribute("class", "lightbox");
    lbImgEl.hidden = true;
    lbImgEl.src = "";
  }

  async function copyCurrentImage(): Promise<void> {
    const item = lbItems[lbIndex];
    if (!item) return;
    const uri = await resolveUri(item, false);
    if (!uri) {
      showToast("无法读取图片");
      return;
    }
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        const res = await fetch(uri);
        const blob = await res.blob();
        const type = blob.type || "image/png";
        await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
        showToast("已复制图片到剪贴板");
        return;
      }
    } catch {
      // Fallback below
    }
    try {
      await copyText(item.src);
      showToast("已复制图片路径");
    } catch {
      showToast("复制失败");
    }
  }

  async function downloadCurrentImage(): Promise<void> {
    const item = lbItems[lbIndex];
    if (!item) return;
    const uri = await resolveUri(item, false);
    if (!uri) {
      showToast("无法下载图片");
      return;
    }
    const anchor = document.createElement("a");
    anchor.href = uri;
    anchor.download = item.name || "image.png";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    showToast(`已开始下载 ${item.name}`);
  }

  // -------------------------------------------------------------------------
  // Event wiring (Shadow UI)

  pillEl.addEventListener("click", (event) => {
    event.stopPropagation();
    if (popoverOpen) closePopover();
    else openPopover();
  });

  popoverEl.addEventListener("click", (event) => {
    event.stopPropagation();
    const target = elementOf(event.target);
    if (!target) return;

    const actionEl = target.closest("[data-action]");
    if (actionEl) {
      const action = actionEl.getAttribute("data-action");
      if (action === "close-popover") closePopover();
      else if (action === "refresh") {
        void refreshDaemonImages(activeAgentId);
      }
      return;
    }

    const filterEl = target.closest("[data-filter]");
    if (filterEl) {
      const next = filterEl.getAttribute("data-filter") as FilterKind | null;
      if (next && next !== filter) {
        filter = next;
        renderPopoverGrid();
      }
      return;
    }

    const tileEl = target.closest("[data-msg-id]");
    if (tileEl) {
      const msgId = tileEl.getAttribute("data-msg-id");
      const idx = Number(tileEl.getAttribute("data-msg-index"));
      if (msgId && !Number.isNaN(idx)) {
        const replyItems = filteredImages()
          .filter((item) => item.messageId === msgId)
          .sort((a, b) => a.orderInMessage - b.orderInMessage);
        if (replyItems[idx]) {
          openLightbox(replyItems, idx);
        }
      }
    }
  });

  // Drag-to-pan in lightbox
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragBaseX = 0;
  let dragBaseY = 0;
  let dragMoved = false;

  lbStageEl.addEventListener("mousedown", (rawEvent) => {
    const event = rawEvent as DomMouseEvent;
    if (event.button !== 0) return;
    const target = elementOf(event.target);
    if (target?.closest("[data-lb]")) return;
    if (target === lbImgEl || lbScale > 1) {
      dragging = true;
      dragMoved = false;
      dragStartX = event.clientX;
      dragStartY = event.clientY;
      dragBaseX = lbOffsetX;
      dragBaseY = lbOffsetY;
      lbStageEl.setAttribute("class", "lb-stage dragging");
      event.preventDefault();
    }
  });

  const onWindowMouseMove = (rawEvent: DomEvent) => {
    if (!dragging) return;
    const event = rawEvent as DomMouseEvent;
    const dx = event.clientX - dragStartX;
    const dy = event.clientY - dragStartY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
    lbOffsetX = dragBaseX + dx;
    lbOffsetY = dragBaseY + dy;
    applyTransform();
  };

  const onWindowMouseUp = () => {
    if (!dragging) return;
    dragging = false;
    lbStageEl.setAttribute("class", "lb-stage");
  };

  lbStageEl.addEventListener(
    "wheel",
    (rawEvent) => {
      if (!lightboxOpen) return;
      const event = rawEvent as DomWheelEvent;
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
      const next = Math.max(0.25, Math.min(8, lbScale * factor));
      lbScale = next;
      if (Math.abs(lbScale - 1) < 0.05) {
        lbScale = 1;
        lbOffsetX = 0;
        lbOffsetY = 0;
      }
      applyTransform();
    },
    { passive: false },
  );

  lbImgEl.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    if (lbScale > 1.05 || lbOffsetX !== 0 || lbOffsetY !== 0) {
      lbScale = 1;
      lbOffsetX = 0;
      lbOffsetY = 0;
    } else {
      lbScale = 2;
    }
    applyTransform();
  });

  lbStripEl.addEventListener(
    "wheel",
    (rawEvent) => {
      const event = rawEvent as DomWheelEvent;
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        lbStripEl.scrollLeft += event.deltaY;
        event.preventDefault();
      }
    },
    { passive: false },
  );

  lightboxEl.addEventListener("click", (event) => {
    const target = elementOf(event.target);
    if (!target) return;

    const btn = target.closest("[data-lb]");
    if (btn) {
      event.stopPropagation();
      const action = btn.getAttribute("data-lb");
      if (action === "close") closeLightbox();
      else if (action === "prev" && lbIndex > 0) showLightboxImage(lbIndex - 1);
      else if (action === "next" && lbIndex < lbItems.length - 1) showLightboxImage(lbIndex + 1);
      else if (action === "zoom-in") {
        lbScale = Math.min(8, lbScale * 1.25);
        applyTransform();
      } else if (action === "zoom-out") {
        lbScale = Math.max(0.25, lbScale / 1.25);
        applyTransform();
      } else if (action === "reset") {
        resetTransform();
      } else if (action === "rotate") {
        lbRotate = (lbRotate + 90) % 360;
        applyTransform();
      } else if (action === "copy-image") {
        void copyCurrentImage();
      } else if (action === "copy-path") {
        const cur = lbItems[lbIndex];
        if (cur) {
          void copyText(cur.src).then(() => showToast("已复制路径")).catch(() => showToast("复制失败"));
        }
      } else if (action === "download") {
        void downloadCurrentImage();
      }
      return;
    }

    const stripBtn = target.closest("[data-strip-index]");
    if (stripBtn) {
      event.stopPropagation();
      const idx = Number(stripBtn.getAttribute("data-strip-index"));
      if (!Number.isNaN(idx)) showLightboxImage(idx);
      return;
    }

    // Clicking backdrop closes lightbox (unless user just dragged)
    if (target === lbStageEl && !dragMoved) {
      closeLightbox();
    }
  });

  // -------------------------------------------------------------------------
  // Intercept image clicks (and RNW Pressable pointer gestures) in Agent chat

  const IMAGE_LINK_RE = /\.(?:png|jpe?g|gif|webp|bmp|svg|avif)(?:[?#].*)?$/i;

  type ClickedHit =
    | { kind: "img"; img: DomImageElement; msgEl: DomElement | null; transcript: DomElement }
    | { kind: "link"; href: string; label: string; inUser: boolean; msgEl: DomElement | null; transcript: DomElement };

  function pointInRect(x: number, y: number, rect: DomRect): boolean {
    return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  const findClickedChatImage = (target: DomElement, clientX: number, clientY: number): ClickedHit | null => {
    if (target.closest(`[${HOST_ATTR}]`)) return null;
    const transcript = target.closest(CHAT_SCROLL);
    if (!transcript) return null;
    const msgEl = target.closest(MESSAGE_CONTAINER);

    if (target.tagName === "IMG") {
      const img = target as DomImageElement;
      return isChatContentImage(img) && pointInRect(clientX, clientY, img.getBoundingClientRect())
        ? { kind: "img", img, msgEl: msgEl ?? img.closest(MESSAGE_CONTAINER), transcript }
        : null;
    }

    // Intercept markdown links pointing directly to image files (e.g. [preview.png](file:///...png))
    const link = target.closest("a[href]");
    if (link && transcript.contains(link)) {
      const href = link.getAttribute("href") ?? "";
      if (href && IMAGE_LINK_RE.test(href)) {
        const imgs = Array.from(link.querySelectorAll("img")) as DomImageElement[];
        const hitImg = imgs.find((img) => isChatContentImage(img) && pointInRect(clientX, clientY, img.getBoundingClientRect()));
        if (hitImg) {
          return { kind: "img", img: hitImg, msgEl: msgEl ?? hitImg.closest(MESSAGE_CONTAINER), transcript };
        }
        return {
          kind: "link",
          href,
          label: (link.textContent ?? "").trim() || basenameFromSrc(href),
          inUser: Boolean(link.closest(USER_MESSAGE)),
          msgEl: msgEl ?? link.closest(MESSAGE_CONTAINER),
          transcript,
        };
      }
    }

    // React Native Web <Image> wraps an opacity:0 <img> inside a Pressable or image container.
    // Require the pointer coordinates to fall strictly inside the image's own bounding box so
    // clicking empty space around the chat column can never trigger the lightbox.
    const pressable = target.closest('[role="button"], button');
    if (pressable && transcript.contains(pressable)) {
      const imgs = Array.from(pressable.querySelectorAll("img")) as DomImageElement[];
      const hitImg = imgs.find(
        (img) => isChatContentImage(img) && pointInRect(clientX, clientY, img.getBoundingClientRect()),
      );
      if (hitImg) {
        return { kind: "img", img: hitImg, msgEl: msgEl ?? hitImg.closest(MESSAGE_CONTAINER), transcript };
      }
    }

    let parent: DomElement | null = target.parentElement;
    for (let depth = 0; depth < 3 && parent && transcript.contains(parent); depth += 1) {
      const imgs = Array.from(parent.querySelectorAll("img")) as DomImageElement[];
      const hitImg = imgs.find((img) => {
        if (!isChatContentImage(img)) return false;
        const rect = img.getBoundingClientRect();
        return rect.width >= 44 && rect.height >= 44 && pointInRect(clientX, clientY, rect);
      });
      if (hitImg) {
        return { kind: "img", img: hitImg, msgEl: msgEl ?? hitImg.closest(MESSAGE_CONTAINER), transcript };
      }
      parent = parent.parentElement;
    }
    return null;
  };

  function resolveReplyImagesForHit(
    hit: ClickedHit,
    daemonImages: LightboxImage[],
  ): { items: ViewerImage[]; startIndex: number; clickedDomSrc: string; clickedKey: string; clickedLabel: string } {
    let clickedDomSrc = "";
    let clickedOrigin = "";
    let clickedLabel = "";
    let inUser = false;

    if (hit.kind === "img") {
      clickedDomSrc = hit.img.src || hit.img.getAttribute("src") || "";
      const mdOwner = hit.img.closest(`[${MD_SRC_ATTR}]`);
      clickedOrigin = mdOwner?.getAttribute(MD_SRC_ATTR) || hit.img.getAttribute(MD_SRC_ATTR) || clickedDomSrc;
      clickedLabel = basenameFromSrc(clickedOrigin, hit.img.alt || "图片");
      inUser = Boolean(hit.img.closest(USER_MESSAGE));
    } else {
      clickedOrigin = hit.href;
      clickedLabel = hit.label;
      inUser = hit.inUser;
    }

    const clickedKey = normalizeMatchKey(clickedOrigin);
    const domMsgId = readMessageId(hit.msgEl);
    const domForMsg = hit.msgEl
      ? collectDomImagesFromElement(
          hit.msgEl,
          domMsgId ?? "dom:current",
          0,
          hit.msgEl.matches(USER_MESSAGE) ? "user" : "agent",
        )
      : [];

    // Scope strictly to the single reply/message that owns the clicked image.
    let targetMsgId: string | null = null;
    if (domMsgId && daemonImages.some((i) => i.messageId === domMsgId)) {
      targetMsgId = domMsgId;
    } else {
      // Fall back to the most recent reply in daemonImages that contains this exact image.
      for (let i = daemonImages.length - 1; i >= 0; i -= 1) {
        const cand = daemonImages[i]!;
        if (
          (clickedKey && normalizeMatchKey(cand.src) === clickedKey) ||
          (clickedLabel && cand.name.toLowerCase() === clickedLabel.toLowerCase())
        ) {
          targetMsgId = cand.messageId;
          break;
        }
      }
    }

    const daemonForMsg = targetMsgId
      ? daemonImages.filter((i) => i.messageId === targetMsgId)
      : [];

    const replyItems = mergeSingleMessageImages(daemonForMsg, domForMsg);

    let startIndex = replyItems.findIndex(
      (item) =>
        (clickedDomSrc && item.directUri === clickedDomSrc) ||
        (clickedKey && normalizeMatchKey(item.src) === clickedKey) ||
        (clickedLabel && item.name.toLowerCase() === clickedLabel.toLowerCase()),
    );

    if (startIndex < 0 && clickedDomSrc) {
      replyItems.push({
        id: `dom:${clickedDomSrc}`,
        kind: "dom",
        directUri: clickedDomSrc,
        src: clickedOrigin,
        name: basenameFromSrc(clickedOrigin, inUser ? "已发送图片" : "Agent 图片"),
        role: inUser ? "user" : "agent",
        source: inUser ? "user" : "assistant",
        messageId: targetMsgId ?? domMsgId ?? "dom:single",
        messageIndex: 0,
        orderInMessage: replyItems.length,
        timestamp: "",
      });
      startIndex = replyItems.length - 1;
    }

    return { items: replyItems, startIndex, clickedDomSrc, clickedKey, clickedLabel };
  }

  function launchLightboxForHit(hit: ClickedHit): void {
    activeTranscript = hit.transcript;
    const agentId = agentIdForTranscript(hit.transcript);
    if (agentId) activeAgentId = agentId;

    const cachedDaemon = activeAgentId ? (daemonCache.get(activeAgentId) ?? []) : [];
    const initial = resolveReplyImagesForHit(hit, cachedDaemon);

    if (initial.items.length > 0 && initial.startIndex >= 0) {
      openLightbox(initial.items, initial.startIndex);
    }

    // Refresh daemon cache in background and update only this reply's ordered image list.
    if (activeAgentId) {
      const openAgentId = activeAgentId;
      const currentItem = initial.startIndex >= 0 ? initial.items[initial.startIndex] : null;
      void agentBelongsToHost(openAgentId)
        .then((belongs) => {
          if (!belongs || disposed) return null;
          return client.rpc(listAgentImagesRpc, { agentId: openAgentId });
        })
        .then((res) => {
          if (!res || disposed) return;
          daemonCache.set(openAgentId, res.images);
          if (activeAgentId === openAgentId) {
            recomputeMerged();
          }

          const fresh = resolveReplyImagesForHit(hit, res.images);
          if (fresh.items.length === 0) return;

          const matchedIdx = fresh.items.findIndex(
            (i) =>
              (currentItem && i.id === currentItem.id) ||
              (fresh.clickedDomSrc && i.directUri === fresh.clickedDomSrc) ||
              (fresh.clickedKey && normalizeMatchKey(i.src) === fresh.clickedKey) ||
              (fresh.clickedLabel && i.name.toLowerCase() === fresh.clickedLabel.toLowerCase()),
          );

          if (!lightboxOpen) {
            openLightbox(fresh.items, matchedIdx >= 0 ? matchedIdx : 0);
            return;
          }
          if (activeAgentId !== openAgentId) return;
          const sameIds =
            fresh.items.length === lbItems.length &&
            fresh.items.every((item, idx) => item.id === lbItems[idx]?.id);
          if (sameIds) return;

          lbItems = fresh.items;
          lbIndex = matchedIdx >= 0 ? matchedIdx : Math.min(lbIndex, fresh.items.length - 1);
          lbCounterEl.textContent = `${lbIndex + 1} / ${lbItems.length}`;
          lbPrevEl.disabled = lbIndex <= 0;
          lbNextEl.disabled = lbIndex >= lbItems.length - 1;
          renderStrip();
        })
        .catch((cause) => {
          if (isAgentNotFoundError(cause)) {
            knownHostAgents.delete(openAgentId);
            missingHostAgents.add(openAgentId);
          }
        });
    }
  }

  // Intercept pointerdown + pointerup + mousedown + click so RNW <Pressable> cannot open native lightbox first.
  let pendingPress: { hit: ClickedHit; x: number; y: number; handled: boolean } | null = null;

  const onDocumentPointerDownCapture = (rawEvent: DomEvent) => {
    const event = rawEvent as DomMouseEvent;
    if (event.button !== 0 || lightboxOpen) return;
    const target = elementOf(event.target);
    if (!target) return;
    const hit = findClickedChatImage(target, event.clientX, event.clientY);
    if (!hit) {
      pendingPress = null;
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    pendingPress = { hit, x: event.clientX, y: event.clientY, handled: false };
  };

  const onDocumentPointerUpCapture = (rawEvent: DomEvent) => {
    if (!pendingPress) return;
    const event = rawEvent as DomMouseEvent;
    const press = pendingPress;
    const moved = Math.abs(event.clientX - press.x) > 8 || Math.abs(event.clientY - press.y) > 8;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    if (!moved && !press.handled) {
      press.handled = true;
      launchLightboxForHit(press.hit);
    }
    window.setTimeout(() => {
      if (pendingPress === press) pendingPress = null;
    }, 300);
  };

  const onDocumentClickCapture = (rawEvent: DomEvent) => {
    const event = rawEvent as DomMouseEvent;
    const target = elementOf(event.target);
    if (!target) return;

    if (popoverOpen && !host.contains(target)) {
      closePopover();
    }

    if (pendingPress) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      if (!pendingPress.handled) {
        pendingPress.handled = true;
        launchLightboxForHit(pendingPress.hit);
      }
      pendingPress = null;
      return;
    }

    if (lightboxOpen) return;

    const hit = findClickedChatImage(target, event.clientX, event.clientY);
    if (!hit) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    launchLightboxForHit(hit);
  };

  // Safety net: if Paseo's native single-image AttachmentLightbox opens by any other path,
  // immediately take it over and show our multi-image lightbox focused on the same image.
  let takingOverNative = false;
  function checkNativeLightboxTakeover(): void {
    if (lightboxOpen || takingOverNative || disposed) return;
    const nativeLb = document.querySelectorAll('[data-testid="attachment-lightbox"]')[0];
    if (!nativeLb || !isVisible(nativeLb)) return;
    const nativeImg = nativeLb.querySelector("img") as DomImageElement | null;
    const nativeSrc = nativeImg?.src || nativeImg?.getAttribute("src") || "";
    if (!nativeSrc) return;

    takingOverNative = true;
    const closeBtn =
      document.querySelectorAll('[data-testid="attachment-lightbox-close"]')[0] ??
      document.querySelectorAll('[data-testid="attachment-lightbox-backdrop"]')[0];
    if (closeBtn) {
      try {
        const target = closeBtn as unknown as {
          click?: () => void;
          dispatchEvent?: (ev: unknown) => boolean;
        };
        const EvCtor = (window as unknown as { PointerEvent?: new (t: string, i: object) => unknown; MouseEvent?: new (t: string, i: object) => unknown }).PointerEvent
          ?? (window as unknown as { MouseEvent?: new (t: string, i: object) => unknown }).MouseEvent;
        if (EvCtor && target.dispatchEvent) {
          target.dispatchEvent(new EvCtor("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
          target.dispatchEvent(new EvCtor("pointerup", { bubbles: true, cancelable: true, button: 0 }));
        }
        target.click?.();
      } catch {
        // Ignore
      }
    }

    syncActiveSurface();
    // Scope takeover strictly to the single reply that owns nativeSrc (never dump whole conversation).
    const nativeKey = normalizeMatchKey(nativeSrc);
    let matchedItem: ViewerImage | null = null;
    for (let i = allImages.length - 1; i >= 0; i -= 1) {
      const cand = allImages[i]!;
      if (cand.directUri === nativeSrc || normalizeMatchKey(cand.src) === nativeKey) {
        matchedItem = cand;
        break;
      }
    }

    let replyItems: ViewerImage[];
    let idx: number;
    if (matchedItem) {
      replyItems = allImages
        .filter((i) => i.messageId === matchedItem!.messageId)
        .sort((a, b) => a.orderInMessage - b.orderInMessage);
      idx = Math.max(0, replyItems.findIndex((i) => i.id === matchedItem!.id));
    } else {
      replyItems = [
        {
          id: `dom:${nativeSrc}`,
          kind: "dom",
          directUri: nativeSrc,
          src: nativeSrc,
          name: basenameFromSrc(nativeSrc, "图片"),
          role: "agent",
          source: "assistant",
          messageId: "dom:native",
          messageIndex: 0,
          orderInMessage: 0,
          timestamp: "",
        },
      ];
      idx = 0;
    }
    openLightbox(replyItems, idx);
    window.setTimeout(() => {
      takingOverNative = false;
    }, 300);
  }

  // -------------------------------------------------------------------------
  // Keyboard shortcuts

  const onWindowKeyDown = (rawEvent: DomEvent) => {
    const event = rawEvent as DomKeyboardEvent;
    if (event.isComposing) return;

    if (lightboxOpen) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeLightbox();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        if (lbIndex > 0) showLightboxImage(lbIndex - 1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        if (lbIndex < lbItems.length - 1) showLightboxImage(lbIndex + 1);
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        lbScale = Math.min(8, lbScale * 1.25);
        applyTransform();
      } else if (event.key === "-") {
        event.preventDefault();
        lbScale = Math.max(0.25, lbScale / 1.25);
        applyTransform();
      } else if (event.key === "0") {
        event.preventDefault();
        resetTransform();
      } else if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        lbRotate = (lbRotate + 90) % 360;
        applyTransform();
      }
      return;
    }

    if (popoverOpen && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePopover();
    }
  };

  // -------------------------------------------------------------------------
  // Active surface tracking & live updates

  let syncTimer: number | null = null;

  function syncActiveSurface(): void {
    const found = findActiveTranscriptAndAgent();
    const prevAgent = activeAgentId;
    const prevTranscript = activeTranscript;
    activeTranscript = found?.transcript ?? null;
    activeAgentId = found?.agentId ?? null;

    if (activeAgentId !== prevAgent) {
      if (popoverOpen) closePopover();
      recomputeMerged();
      void refreshDaemonImages(activeAgentId);
    } else if (activeTranscript !== prevTranscript) {
      recomputeMerged();
    } else {
      recomputeMerged();
    }
    positionFloatingControls();
  }

  function scheduleSync(delay = 220): void {
    if (syncTimer !== null) return;
    syncTimer = window.setTimeout(() => {
      syncTimer = null;
      if (!disposed) syncActiveSurface();
    }, delay);
  }

  const observer = new MutationObserver(() => {
    checkNativeLightboxTakeover();
    scheduleSync(250);
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: false });

  // Subscribe to agent lifecycle updates so newly generated images appear promptly.
  let agentRefreshTimer: number | null = null;
  let unsubAgents: () => void = () => {};
  try {
    unsubAgents = client.paseo.agents.subscribe((update) => {
      if (disposed) return;
      if (update.kind === "remove") {
        knownHostAgents.delete(update.agentId);
        missingHostAgents.add(update.agentId);
        return;
      }
      if (update.kind !== "upsert") return;
      knownHostAgents.add(update.agent.id);
      missingHostAgents.delete(update.agent.id);
      if (activeAgentId && update.agent.id === activeAgentId) {
        if (agentRefreshTimer !== null) window.clearTimeout(agentRefreshTimer);
        agentRefreshTimer = window.setTimeout(() => {
          agentRefreshTimer = null;
          if (!disposed && activeAgentId === update.agent.id) {
            void refreshDaemonImages(activeAgentId);
          }
        }, 650);
      }
    });
  } catch {
    // Fallback to DOM observer + polling if subscription is unavailable.
  }

  const onResize = () => positionFloatingControls();
  const pollTimer = window.setInterval(() => {
    if (!disposed) positionFloatingControls();
  }, 1200);

  document.addEventListener("pointerdown", onDocumentPointerDownCapture, true);
  document.addEventListener("pointerup", onDocumentPointerUpCapture, true);
  document.addEventListener("mousedown", onDocumentPointerDownCapture, true);
  document.addEventListener("click", onDocumentClickCapture, true);
  window.addEventListener("keydown", onWindowKeyDown, true);
  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseup", onWindowMouseUp);
  window.addEventListener("resize", onResize);

  // Initial pass
  syncActiveSurface();

  return {
    openGallery() {
      openPopover();
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      unsubAgents();
      window.clearInterval(pollTimer);
      if (syncTimer !== null) window.clearTimeout(syncTimer);
      if (agentRefreshTimer !== null) window.clearTimeout(agentRefreshTimer);
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      document.removeEventListener("pointerdown", onDocumentPointerDownCapture, true);
      document.removeEventListener("pointerup", onDocumentPointerUpCapture, true);
      document.removeEventListener("mousedown", onDocumentPointerDownCapture, true);
      document.removeEventListener("click", onDocumentClickCapture, true);
      window.removeEventListener("keydown", onWindowKeyDown, true);
      window.removeEventListener("mousemove", onWindowMouseMove);
      window.removeEventListener("mouseup", onWindowMouseUp);
      window.removeEventListener("resize", onResize);
      host.remove();
    },
  };
}
