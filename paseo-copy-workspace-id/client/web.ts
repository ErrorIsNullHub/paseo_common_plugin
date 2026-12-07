import type { PluginClientContext } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { Platform } from "react-native";
import { messages } from "./i18n";
import {
  COPY_WORKSPACE_ID_PREFIX,
  NATIVE_WORKSPACE_MENU_ITEM_PREFIXES,
  PREFERRED_INSERT_AFTER_PREFIXES,
  formatShortWorkspaceId,
  parseWorkspaceTargetFromTestId,
} from "./workspace-id";

/*
 * Injects a native-styled "Copy workspace ID" item into Paseo's sidebar workspace
 * right-click context menu and three-dot kebab dropdown menu on desktop and web.
 *
 * Mobile clients skip DOM hooks cleanly and still get the Command Center item
 * and /workspace-id slash command registered in index.client.tsx.
 */

const INJECTED_ITEM_ATTR = "data-paseo-copy-workspace-id";
const TOAST_HOST_ATTR = "data-paseo-copy-workspace-id-toast";
const SVG_NS = "http://www.w3.org/2000/svg";
const NATIVE_ITEM_SELECTOR = NATIVE_WORKSPACE_MENU_ITEM_PREFIXES.map(
  (prefix) => `[data-testid^="${prefix}"]`,
).join(", ");
const TOAST_DURATION_MS = 1800;

// ---------------------------------------------------------------------------
// Minimal DOM declarations (plugin typechecks without lib.dom)

interface DomEvent {
  readonly type: string;
  readonly target: DomNode | null;
  preventDefault(): void;
  stopPropagation(): void;
}

interface DomKeyboardEvent extends DomEvent {
  readonly key: string;
}

type DomListener = (event: DomEvent) => void;

interface DomEventTarget {
  addEventListener(type: string, listener: DomListener, capture?: boolean): void;
  removeEventListener(type: string, listener: DomListener, capture?: boolean): void;
  dispatchEvent(event: DomEvent): boolean;
}

interface DomNode extends DomEventTarget {
  readonly parentElement: DomElement | null;
  readonly isConnected: boolean;
}

interface DomStyle {
  cssText: string;
  backgroundColor: string;
  color: string;
  borderColor: string;
  opacity: string;
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly lineHeight: string;
  readonly minHeight: string;
  readonly paddingTop: string;
  readonly paddingRight: string;
  readonly paddingBottom: string;
  readonly paddingLeft: string;
  readonly marginLeft: string;
  readonly marginRight: string;
  readonly borderRadius: string;
  readonly gap: string;
}

interface DomElement extends DomNode {
  readonly style: DomStyle;
  readonly nextElementSibling: DomElement | null;
  textContent: string | null;
  tabIndex: number;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  appendChild<Child extends DomNode>(child: Child): Child;
  insertBefore<Child extends DomNode>(node: Child, ref: DomNode | null): Child;
  remove(): void;
  click(): void;
  attachShadow(init: { mode: "open" }): DomShadowRoot;
}

interface DomTextArea extends DomElement {
  value: string;
  select(): void;
  focus(): void;
}

interface DomShadowRoot extends DomNode {
  innerHTML: string;
  appendChild<Child extends DomNode>(child: Child): Child;
}

interface DomDocument extends DomEventTarget {
  readonly body: DomElement | null;
  createElement(tag: string): DomElement;
  createElementNS(ns: string, tag: string): DomElement;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  execCommand?(command: string): boolean;
}

interface DomWindow extends DomEventTarget {
  readonly document?: DomDocument;
  getComputedStyle(element: DomElement): DomStyle;
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(id: number): void;
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(id: ReturnType<typeof setTimeout>): void;
  KeyboardEvent?: new (
    type: string,
    init?: { key?: string; code?: string; bubbles?: boolean; cancelable?: boolean },
  ) => DomEvent;
}

interface DomMutationObserver {
  observe(target: DomNode, options: { childList: boolean; subtree: boolean }): void;
  disconnect(): void;
}

type DomMutationObserverCtor = new (callback: () => void) => DomMutationObserver;

function getWebRuntime(): {
  win: DomWindow;
  doc: DomDocument;
  body: DomElement;
  MutationObserverCtor: DomMutationObserverCtor;
} | null {
  if (Platform.OS !== "web") return null;
  const g = globalThis as unknown as {
    window?: DomWindow;
    document?: DomDocument;
    MutationObserver?: DomMutationObserverCtor;
  };
  const win = g.window;
  const doc = g.document ?? win?.document;
  const body = doc?.body ?? null;
  const MutationObserverCtor = g.MutationObserver;
  if (!win || !doc || !body || !MutationObserverCtor) return null;
  return { win, doc, body, MutationObserverCtor };
}

// ---------------------------------------------------------------------------
// Theme color sampling from live Paseo DOM

function parseRgb(color: string | undefined): [number, number, number, number] | null {
  if (!color) return null;
  const match = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(
    color,
  );
  if (!match) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const a = match[4] === undefined ? 1 : Number(match[4]);
  if ([r, g, b, a].some((n) => Number.isNaN(n))) return null;
  return [r, g, b, a];
}

function isDarkColor(color: string | undefined): boolean {
  const rgb = parseRgb(color);
  if (!rgb) return true;
  const [r, g, b] = rgb;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance < 0.5;
}

function findOpaqueBackground(win: DomWindow, start: DomElement | null): string {
  let cursor: DomElement | null = start;
  for (let depth = 0; cursor && depth < 8; depth += 1) {
    const bg = win.getComputedStyle(cursor).backgroundColor;
    const parsed = parseRgb(bg);
    if (parsed && parsed[3] > 0.1) {
      return bg;
    }
    cursor = cursor.parentElement;
  }
  return "rgb(24, 24, 27)";
}

interface SampledMenuVisuals {
  readonly textColor: string;
  readonly mutedColor: string;
  readonly hoverBg: string;
  readonly surfaceBg: string;
  readonly borderColor: string;
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly lineHeight: string;
  readonly minHeight: string;
  readonly padding: string;
  readonly marginHorizontal: string;
  readonly borderRadius: string;
  readonly gap: string;
}

function sampleMenuVisuals(win: DomWindow, referenceItem: DomElement): SampledMenuVisuals {
  const itemStyle = win.getComputedStyle(referenceItem);
  const surfaceBg = findOpaqueBackground(win, referenceItem.parentElement);
  const dark = isDarkColor(surfaceBg);

  const labelEl = findTextBearingDescendant(referenceItem);
  const labelStyle = labelEl ? win.getComputedStyle(labelEl) : itemStyle;

  const svgEl = referenceItem.querySelector("svg");
  const svgColor = svgEl ? win.getComputedStyle(svgEl).color : "";
  const mutedColor =
    parseRgb(svgColor) && svgColor !== labelStyle.color
      ? svgColor
      : dark
        ? "rgba(255, 255, 255, 0.58)"
        : "rgba(0, 0, 0, 0.52)";

  return {
    textColor: labelStyle.color || (dark ? "#f4f4f5" : "#18181b"),
    mutedColor,
    hoverBg: dark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.06)",
    surfaceBg,
    borderColor: dark ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.12)",
    fontFamily: labelStyle.fontFamily || "system-ui, -apple-system, sans-serif",
    fontSize: labelStyle.fontSize || "13px",
    lineHeight: labelStyle.lineHeight || "18px",
    minHeight: itemStyle.minHeight && itemStyle.minHeight !== "0px" ? itemStyle.minHeight : "28px",
    padding: `${itemStyle.paddingTop || "4px"} ${itemStyle.paddingRight || "8px"} ${itemStyle.paddingBottom || "4px"} ${itemStyle.paddingLeft || "8px"}`,
    marginHorizontal: itemStyle.marginLeft || "4px",
    borderRadius: itemStyle.borderRadius || "6px",
    gap: itemStyle.gap && itemStyle.gap !== "normal" ? itemStyle.gap : "8px",
  };
}

function findTextBearingDescendant(root: DomElement): DomElement | null {
  const candidates = root.querySelectorAll("div, span");
  for (let i = 0; i < candidates.length; i += 1) {
    const el = candidates[i];
    if (!el) continue;
    const text = el.textContent?.trim();
    if (text && !el.querySelector("svg")) {
      return el;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Clipboard + toast feedback

async function copyWithFallback(doc: DomDocument, text: string): Promise<boolean> {
  try {
    await copyText(text);
    return true;
  } catch {
    // Fallback for non-HTTPS browser contexts where navigator.clipboard rejects.
    if (!doc.body || typeof doc.execCommand !== "function") {
      return false;
    }
    const area = doc.createElement("textarea") as DomTextArea;
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText =
      "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none;";
    doc.body.appendChild(area);
    try {
      area.focus();
      area.select();
      return Boolean(doc.execCommand("copy"));
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}

let activeToastTimer: ReturnType<typeof setTimeout> | null = null;
let activeToastHost: DomElement | null = null;

function clearActiveToast(win?: DomWindow): void {
  if (activeToastTimer !== null && win) {
    win.clearTimeout(activeToastTimer);
  }
  activeToastTimer = null;
  if (activeToastHost) {
    activeToastHost.remove();
    activeToastHost = null;
  }
}

export function showWebToast(
  message: string,
  options?: { isError?: boolean; visuals?: Pick<SampledMenuVisuals, "surfaceBg" | "textColor" | "borderColor" | "fontFamily"> },
): void {
  const runtime = getWebRuntime();
  if (!runtime) return;
  const { win, doc, body } = runtime;

  clearActiveToast(win);

  const fallbackBg = findOpaqueBackground(win, body);
  const dark = isDarkColor(options?.visuals?.surfaceBg ?? fallbackBg);
  const surfaceBg = options?.visuals?.surfaceBg ?? (dark ? "#27272a" : "#ffffff");
  const textColor = options?.isError
    ? dark
      ? "#fca5a5"
      : "#dc2626"
    : options?.visuals?.textColor ?? (dark ? "#f4f4f5" : "#18181b");
  const borderColor = options?.visuals?.borderColor ?? (dark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.12)");
  const fontFamily = options?.visuals?.fontFamily ?? "system-ui, -apple-system, sans-serif";

  const host = doc.createElement("div");
  host.setAttribute(TOAST_HOST_ATTR, "true");
  host.style.cssText =
    "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;";

  const shadow = host.attachShadow({ mode: "open" });
  const pill = doc.createElement("div");
  pill.setAttribute("role", "status");
  pill.style.cssText = [
    "display:flex",
    "align-items:center",
    "gap:8px",
    "padding:8px 14px",
    "border-radius:8px",
    `background:${surfaceBg}`,
    `color:${textColor}`,
    `border:1px solid ${borderColor}`,
    `font-family:${fontFamily}`,
    "font-size:13px",
    "line-height:18px",
    "box-shadow:0 8px 24px rgba(0,0,0,0.28)",
    "white-space:nowrap",
    "max-width:80vw",
    "overflow:hidden",
    "text-overflow:ellipsis",
  ].join(";");
  pill.textContent = message;
  shadow.appendChild(pill);

  body.appendChild(host);
  activeToastHost = host;
  activeToastTimer = win.setTimeout(() => {
    clearActiveToast(win);
  }, TOAST_DURATION_MS);
}

// ---------------------------------------------------------------------------
// Menu closing + native-looking menu item builder

function closeOpenMenu(win: DomWindow, doc: DomDocument, menuContainer: DomElement): void {
  if (typeof win.KeyboardEvent === "function") {
    const esc = new win.KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    });
    doc.dispatchEvent(esc);
    win.dispatchEvent(esc);
  }

  // Fallback: if the menu surface stayed open, click its backdrop overlay.
  win.requestAnimationFrame(() => {
    if (!menuContainer.isConnected) return;
    const backdrop = doc.querySelector('[data-testid$="-backdrop"]');
    backdrop?.click();
  });
}

function createCopyIconSvg(doc: DomDocument, color: string): DomElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", color);
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const rect = doc.createElementNS(SVG_NS, "rect");
  rect.setAttribute("width", "14");
  rect.setAttribute("height", "14");
  rect.setAttribute("x", "8");
  rect.setAttribute("y", "8");
  rect.setAttribute("rx", "2");
  rect.setAttribute("ry", "2");

  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2");

  svg.appendChild(rect);
  svg.appendChild(path);
  return svg;
}

function createMenuItemElement(input: {
  win: DomWindow;
  doc: DomDocument;
  client: PluginClientContext;
  menuContainer: DomElement;
  referenceItem: DomElement;
  workspaceKey: string;
  workspaceId: string;
}): DomElement {
  const { win, doc, client, menuContainer, referenceItem, workspaceKey, workspaceId } = input;
  const visuals = sampleMenuVisuals(win, referenceItem);
  const label = client.i18n.t(messages, "copyWorkspaceId");
  const shortId = formatShortWorkspaceId(workspaceId);

  const row = doc.createElement("div");
  row.setAttribute(INJECTED_ITEM_ATTR, "true");
  row.setAttribute("data-testid", `${COPY_WORKSPACE_ID_PREFIX}${workspaceKey}`);
  row.setAttribute("data-menu-item", "true");
  row.setAttribute("data-menu-disabled", "false");
  row.setAttribute("role", "menuitem");
  row.setAttribute("aria-label", `${label} (${shortId})`);
  row.tabIndex = -1;
  row.style.cssText = [
    "display:flex",
    "flex-direction:row",
    "align-items:center",
    `min-height:${visuals.minHeight}`,
    `gap:${visuals.gap}`,
    `margin:0 ${visuals.marginHorizontal}`,
    `padding:${visuals.padding}`,
    "border:1px solid transparent",
    `border-radius:${visuals.borderRadius}`,
    "box-sizing:border-box",
    "cursor:pointer",
    "user-select:none",
    "outline:none",
    "background-color:transparent",
  ].join(";");

  const leading = doc.createElement("div");
  leading.style.cssText =
    "width:16px;height:16px;display:flex;align-items:center;justify-content:center;flex-shrink:0;";
  leading.appendChild(createCopyIconSvg(doc, visuals.mutedColor));

  const content = doc.createElement("div");
  content.style.cssText =
    "flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
  content.style.cssText += `;color:${visuals.textColor};font-family:${visuals.fontFamily};font-size:${visuals.fontSize};line-height:${visuals.lineHeight};font-weight:400;`;
  content.textContent = label;

  const trailing = doc.createElement("div");
  trailing.style.cssText = [
    "margin-left:auto",
    "flex-shrink:0",
    `color:${visuals.mutedColor}`,
    `font-family:ui-monospace, SFMono-Regular, Menlo, monospace`,
    "font-size:11px",
    `line-height:${visuals.lineHeight}`,
  ].join(";");
  trailing.textContent = shortId;

  row.appendChild(leading);
  row.appendChild(content);
  row.appendChild(trailing);

  const setHovered = (hovered: boolean) => {
    row.style.backgroundColor = hovered ? visuals.hoverBg : "transparent";
  };

  row.addEventListener("pointerenter", () => setHovered(true));
  row.addEventListener("pointerleave", () => setHovered(false));
  row.addEventListener("focus", () => setHovered(true));
  row.addEventListener("blur", () => setHovered(false));

  let copying = false;
  const triggerCopy = async (event: DomEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (copying) return;
    copying = true;

    try {
      const ok = await copyWithFallback(doc, workspaceId);
      closeOpenMenu(win, doc, menuContainer);
      if (ok) {
        showWebToast(client.i18n.t(messages, "copiedToast", { id: shortId }), { visuals });
      } else {
        showWebToast(client.i18n.t(messages, "copyFailedToast"), { isError: true, visuals });
      }
    } finally {
      copying = false;
    }
  };

  row.addEventListener("click", (event) => {
    void triggerCopy(event);
  });

  row.addEventListener("keydown", (event) => {
    const keyEvent = event as DomKeyboardEvent;
    if (keyEvent.key === "Enter" || keyEvent.key === " " || keyEvent.key === "Spacebar") {
      void triggerCopy(event);
    }
  });

  return row;
}

function findInsertionPoint(
  menuContainer: DomElement,
  workspaceKey: string,
  firstNativeItem: DomElement,
): DomElement | null {
  const candidates = menuContainer.querySelectorAll("[data-testid]");
  for (const prefix of PREFERRED_INSERT_AFTER_PREFIXES) {
    const targetTestId = `${prefix}${workspaceKey}`;
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      if (
        candidate &&
        candidate.parentElement === menuContainer &&
        candidate.getAttribute("data-testid") === targetTestId
      ) {
        return candidate.nextElementSibling;
      }
    }
  }
  return firstNativeItem;
}

// ---------------------------------------------------------------------------
// MutationObserver wiring

export function installWorkspaceContextMenu(client: PluginClientContext): () => void {
  const runtime = getWebRuntime();
  if (!runtime) {
    return () => {};
  }

  const { win, doc, body, MutationObserverCtor } = runtime;
  let scheduledRaf: number | null = null;

  const syncMenus = () => {
    scheduledRaf = null;
    const nativeItems = doc.querySelectorAll(NATIVE_ITEM_SELECTOR);
    if (nativeItems.length === 0) return;

    const visitedContainers = new Set<DomElement>();

    for (let i = 0; i < nativeItems.length; i += 1) {
      const item = nativeItems[i];
      if (!item) continue;

      const menuContainer = item.parentElement;
      if (!menuContainer || visitedContainers.has(menuContainer)) continue;
      visitedContainers.add(menuContainer);

      if (menuContainer.querySelector(`[${INJECTED_ITEM_ATTR}="true"]`)) {
        continue;
      }

      const target = parseWorkspaceTargetFromTestId(item.getAttribute("data-testid"));
      if (!target) continue;

      const injected = createMenuItemElement({
        win,
        doc,
        client,
        menuContainer,
        referenceItem: item,
        workspaceKey: target.workspaceKey,
        workspaceId: target.workspaceId,
      });

      const insertBeforeNode = findInsertionPoint(menuContainer, target.workspaceKey, item);
      menuContainer.insertBefore(injected, insertBeforeNode);
    }
  };

  const scheduleSync = () => {
    if (scheduledRaf !== null) return;
    scheduledRaf = win.requestAnimationFrame(syncMenus);
  };

  const observer = new MutationObserverCtor(scheduleSync);
  observer.observe(body, { childList: true, subtree: true });
  syncMenus();

  return () => {
    observer.disconnect();
    if (scheduledRaf !== null) {
      win.cancelAnimationFrame(scheduledRaf);
      scheduledRaf = null;
    }
    clearActiveToast(win);
    const injectedNodes = doc.querySelectorAll(`[${INJECTED_ITEM_ATTR}="true"]`);
    for (let i = 0; i < injectedNodes.length; i += 1) {
      injectedNodes[i]?.remove();
    }
  };
}
