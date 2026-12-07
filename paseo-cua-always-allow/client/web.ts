import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import {
  ALLOWED_APPS_SETTINGS_ID,
  addAllowedApp,
  allowedAppsSchema,
  approveMatchingPending,
  extractComputerUseAppFromCard,
} from "../shared/cua-approval";

/*
 * Injects an "Always allow" ("总是允许") button beside Deny / Accept on
 * Codex Computer Use single-app permission cards.
 *
 * Web and desktop only; mobile clients still benefit from daemon-side
 * auto-approval and the native React Native settings screen.
 */

const ACCEPT_SELECTOR = '[data-testid="permission-request-accept"]';
const DENY_SELECTOR = '[data-testid="permission-request-deny"]';
const QUESTION_SELECTOR = '[data-testid="permission-request-question"]';
const PANE_SELECTOR = '[data-testid^="workspace-pane-"]';
const ACTIVE_AGENT_TAB_SELECTOR = '[data-testid^="workspace-tab-agent_"][aria-selected="true"]';
const AGENT_TAB_PREFIX = "workspace-tab-agent_";

const BUTTON_ATTR = "data-paseo-cua-always-allow-btn";
const APP_ATTR = "data-cua-app";
const STYLE_ATTR = "data-paseo-cua-always-allow-style";

interface DomEvent {
  preventDefault(): void;
  stopPropagation(): void;
}

interface DomNode {
  readonly nodeType: number;
  readonly parentElement: DomElement | null;
  readonly isConnected: boolean;
  readonly textContent: string | null;
}

interface DomStyle {
  readonly backgroundColor: string;
  readonly borderColor: string;
  readonly borderRadius: string;
  readonly borderStyle: string;
  readonly borderWidth: string;
  readonly color: string;
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly height: string;
  readonly lineHeight: string;
  readonly minHeight: string;
  readonly paddingLeft: string;
  readonly paddingRight: string;
  readonly paddingTop: string;
  readonly paddingBottom: string;
  setProperty(name: string, value: string, priority?: string): void;
}

interface DomElement extends DomNode {
  readonly style: DomStyle;
  readonly children: ArrayLike<DomElement>;
  readonly childNodes: ArrayLike<DomNode>;
  innerHTML: string;
  textContent: string | null;
  title: string;
  closest(selector: string): DomElement | null;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  appendChild<Child extends DomNode>(child: Child): Child;
  insertBefore<Child extends DomNode>(node: Child, reference: DomNode | null): Child;
  remove(): void;
  click(): void;
  addEventListener(type: string, listener: (event: DomEvent) => void): void;
}

interface DomButton extends DomElement {
  type: string;
  disabled: boolean;
}

interface DomMutationRecord {
  readonly target: DomNode;
}

interface DomMutationObserver {
  observe(target: DomNode, options: { childList?: boolean; subtree?: boolean; characterData?: boolean }): void;
  disconnect(): void;
}

declare const window: {
  getComputedStyle(element: DomElement): DomStyle;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
};

declare const document: {
  readonly body: DomElement | null;
  readonly head: DomElement | null;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  createElement(tag: "button"): DomButton;
  createElement(tag: "style"): DomElement;
  createElement(tag: "span"): DomElement;
};

declare const MutationObserver: new (
  callback: (records: readonly DomMutationRecord[]) => void,
) => DomMutationObserver;

const SHIELD_CHECK_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0;display:block"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>';

function ensureStyles(): void {
  if (!document.head || document.querySelector(`style[${STYLE_ATTR}="1"]`)) return;
  const style = document.createElement("style");
  style.setAttribute(STYLE_ATTR, "1");
  style.textContent = `
[${BUTTON_ATTR}="1"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  transition: filter 120ms ease, opacity 120ms ease, transform 120ms ease;
  box-sizing: border-box;
  outline: none;
}
[${BUTTON_ATTR}="1"]:hover:not(:disabled) {
  filter: brightness(1.12);
}
[${BUTTON_ATTR}="1"]:active:not(:disabled) {
  transform: scale(0.98);
}
[${BUTTON_ATTR}="1"]:disabled {
  opacity: 0.6;
  cursor: default;
}
`;
  document.head.appendChild(style);
}

function removeStyles(): void {
  document.querySelector(`style[${STYLE_ATTR}="1"]`)?.remove();
}

function isChineseLocale(acceptBtn: DomElement): boolean {
  const text = acceptBtn.textContent ?? "";
  return /[\u4e00-\u9fff]/.test(text);
}

function resolveAgentId(element: DomElement): string | undefined {
  const pane = element.closest(PANE_SELECTOR);
  const tab = pane?.querySelector(ACTIVE_AGENT_TAB_SELECTOR) ?? document.querySelector(ACTIVE_AGENT_TAB_SELECTOR);
  const testId = tab?.getAttribute("data-testid") ?? "";
  if (testId.startsWith(AGENT_TAB_PREFIX) && testId.length > AGENT_TAB_PREFIX.length) {
    return testId.slice(AGENT_TAB_PREFIX.length);
  }
  return undefined;
}

/**
 * Finds the Computer Use app display name inside the permission card enclosing
 * `buttonRow`. Returns null for non-Computer-Use prompts and audio prompts.
 */
function detectAppInCard(buttonRow: DomElement): string | null {
  const card = buttonRow.parentElement;
  if (!card) return null;

  // Walk direct children before the question prompt; Paseo renders title & description as top Text nodes.
  const questionEl = card.querySelector(QUESTION_SELECTOR);
  let titleText: string | null = null;
  let descriptionText: string | null = null;

  const candidates = card.children;
  for (let i = 0; i < candidates.length; i += 1) {
    const child = candidates[i];
    if (child === questionEl || child === buttonRow) break;
    const text = child.textContent?.trim() ?? "";
    if (!text) continue;
    if (titleText === null && text.startsWith("MCP approval:")) {
      titleText = text;
      continue;
    }
    if (descriptionText === null && text.startsWith("Allow Computer Use to use ")) {
      descriptionText = text;
      break;
    }
  }

  return extractComputerUseAppFromCard(titleText, descriptionText);
}

function applyNativeButtonStyle(button: DomButton, acceptBtn: DomElement): void {
  const computed = window.getComputedStyle(acceptBtn);
  const s = button.style;
  s.setProperty("background-color", computed.backgroundColor || "transparent");
  s.setProperty("color", computed.color || "inherit");
  s.setProperty("border-color", computed.borderColor || "currentColor");
  s.setProperty("border-style", computed.borderStyle && computed.borderStyle !== "none" ? computed.borderStyle : "solid");
  s.setProperty("border-width", computed.borderWidth && computed.borderWidth !== "0px" ? computed.borderWidth : "1px");
  s.setProperty("border-radius", computed.borderRadius || "8px");
  s.setProperty("font-family", computed.fontFamily || "inherit");
  s.setProperty("font-size", computed.fontSize || "13px");
  s.setProperty("font-weight", computed.fontWeight || "500");
  s.setProperty("line-height", computed.lineHeight || "normal");
  s.setProperty("padding-left", computed.paddingLeft || "12px");
  s.setProperty("padding-right", computed.paddingRight || "12px");
  s.setProperty("padding-top", computed.paddingTop || "6px");
  s.setProperty("padding-bottom", computed.paddingBottom || "6px");
  if (computed.height && computed.height !== "auto") {
    s.setProperty("height", computed.height);
  }
  if (computed.minHeight && computed.minHeight !== "auto" && computed.minHeight !== "0px") {
    s.setProperty("min-height", computed.minHeight);
  }
}

async function persistAllowedApp(client: PluginClientContext, appName: string): Promise<void> {
  const rpc = settingsRpc(ALLOWED_APPS_SETTINGS_ID);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const current = await client.rpc(rpc.read, {});
    const existingApps =
      current.status === "ready" ? allowedAppsSchema.parse(current.values).apps : [];
    const nextApps = addAllowedApp(existingApps, appName);

    const written = await client.rpc(rpc.write, {
      revision: current.revision,
      values: { apps: nextApps },
    });

    if (written.status === "saved") {
      return;
    }
    if (written.status === "conflict") {
      continue;
    }
    throw new Error(written.error);
  }

  throw new Error("Failed to save allowed app after revision conflict.");
}

function setButtonContent(button: DomButton, label: string, appName: string, zh: boolean): void {
  button.innerHTML = `${SHIELD_CHECK_SVG}<span></span>`;
  const span = button.querySelector("span");
  if (span) {
    span.textContent = label;
  }
  const tip = zh
    ? `总是允许操作“${appName}”（仅对该应用有效）`
    : `Always allow "${appName}" (this app only)`;
  button.title = tip;
  button.setAttribute("aria-label", tip);
}

function createAlwaysAllowButton(
  client: PluginClientContext,
  acceptBtn: DomElement,
  appName: string,
): DomButton {
  const zh = isChineseLocale(acceptBtn);
  const idleLabel = zh ? "总是允许" : "Always allow";
  const busyLabel = zh ? "处理中…" : "Saving…";

  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute(BUTTON_ATTR, "1");
  button.setAttribute(APP_ATTR, appName);
  applyNativeButtonStyle(button, acceptBtn);
  setButtonContent(button, idleLabel, appName, zh);

  let submitting = false;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (submitting) return;

    const targetApp = button.getAttribute(APP_ATTR);
    if (!targetApp) return;

    submitting = true;
    button.disabled = true;
    setButtonContent(button, busyLabel, targetApp, zh);

    void (async () => {
      try {
        await persistAllowedApp(client, targetApp);
        const agentId = resolveAgentId(button);
        const result = await client.rpc(approveMatchingPending, {
          appName: targetApp,
          agentId,
        });

        // Fallback if the current prompt was not yet resolved via RPC.
        if (result.approvedCount === 0 && acceptBtn.isConnected) {
          acceptBtn.click();
        }
      } catch (error) {
        console.error(`[cua-always-allow] Failed to always-allow "${targetApp}":`, error);
        submitting = false;
        if (button.isConnected) {
          button.disabled = false;
          setButtonContent(button, idleLabel, targetApp, zh);
        }
      }
    })();
  });

  return button;
}

function syncPermissionCards(client: PluginClientContext): void {
  const acceptButtons = document.querySelectorAll(ACCEPT_SELECTOR);
  for (let i = 0; i < acceptButtons.length; i += 1) {
    const acceptBtn = acceptButtons[i];
    const buttonRow = acceptBtn.parentElement;
    if (!buttonRow) continue;
    if (!buttonRow.querySelector(DENY_SELECTOR)) continue;

    const existing = buttonRow.querySelector(`[${BUTTON_ATTR}="1"]`) as DomButton | null;
    const appName = detectAppInCard(buttonRow);

    if (!appName) {
      existing?.remove();
      continue;
    }

    if (existing) {
      if (existing.getAttribute(APP_ATTR) !== appName) {
        const zh = isChineseLocale(acceptBtn);
        existing.setAttribute(APP_ATTR, appName);
        setButtonContent(existing, zh ? "总是允许" : "Always allow", appName, zh);
      }
      continue;
    }

    const button = createAlwaysAllowButton(client, acceptBtn, appName);
    buttonRow.appendChild(button);
  }
}

export function installAlwaysAllowButton(client: PluginClientContext): () => void {
  if (Platform.OS !== "web" || !document.body) {
    return () => {};
  }

  ensureStyles();

  let disposed = false;
  let scheduledTimer: number | null = null;

  const scheduleSync = () => {
    if (disposed || scheduledTimer !== null) return;
    scheduledTimer = window.setTimeout(() => {
      scheduledTimer = null;
      if (!disposed) {
        syncPermissionCards(client);
      }
    }, 32);
  };

  syncPermissionCards(client);

  const observer = new MutationObserver((records) => {
    // Skip mutations originating exclusively from our own injected button.
    let relevant = false;
    for (const record of records) {
      const target = record.target;
      const el = target.nodeType === 1 ? (target as DomElement) : target.parentElement;
      if (el?.closest(`[${BUTTON_ATTR}="1"]`)) continue;
      relevant = true;
      break;
    }
    if (relevant) {
      scheduleSync();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  return () => {
    disposed = true;
    observer.disconnect();
    if (scheduledTimer !== null) {
      window.clearTimeout(scheduledTimer);
      scheduledTimer = null;
    }
    const buttons = document.querySelectorAll(`[${BUTTON_ATTR}="1"]`);
    for (let i = 0; i < buttons.length; i += 1) {
      buttons[i].remove();
    }
    removeStyles();
  };
}
