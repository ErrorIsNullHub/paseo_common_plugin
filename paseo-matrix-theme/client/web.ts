import { Platform } from "react-native";

/*
 * Matrix visual atmosphere & HUD column rails for Paseo desktop and web.
 *
 * Closely mirrors the AGY Matrix theme architecture:
 * 1. GPU-animated vector SVG code rain (`chat-rain` style):
 *    - Serene 15–31s falling half-width katakana & numeral trails across the entire canvas
 *    - Translucent center breathing rain (~16–20% effective brightness) so the middle text lane
 *      never looks like an opaque dead-black slab, paired with richer side-margin streams
 *    - 1 subtle Red Pill (#FF4D6D) stream on the left and 1 subtle Blue Pill (#38BDF8) stream on the right
 *    - Whisper-fine CRT scanline texture & soft emerald edge glow
 * 2. Conversation column HUD rails (`chat-column-hud` style):
 *    - Tracks the live centered conversation column and renders 1.5px phosphor green rails on both edges
 *    - Left rail: gliding emerald pulses + periodic Red Pill (#FF4D6D) pulse
 *    - Right rail: gliding emerald pulses + periodic Blue Pill (#38BDF8) pulse
 * 3. Clean native chrome:
 *    - Red Pill (#FF4D6D) danger/deletions, Blue Pill (#38BDF8) links/running/selection, #5CFFA1 inline code
 *    - Zero extra box/ring around the composer input
 *    - Strictly z-index 0 (below Paseo's #overlay-root modals, Command Center, menus, and lightboxes)
 *
 * Mobile (iOS/Android) has no DOM, so this is a clean no-op there.
 */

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

interface DomListener {
  (event: unknown): void;
}

interface DomStyle {
  setProperty(name: string, value: string, priority?: string): void;
  removeProperty(name: string): void;
  display: string;
  opacity: string;
  left: string;
  top: string;
  width: string;
  height: string;
}

interface DomClassList {
  add(name: string): void;
  remove(name: string): void;
}

interface DomNode {
  remove(): void;
  readonly isConnected: boolean;
  readonly parentElement: DomElement | null;
}

interface DomElement extends DomNode {
  readonly style: DomStyle;
  readonly classList: DomClassList;
  textContent: string | null;
  innerHTML: string;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  getAttribute(name: string): string | null;
  closest(selector: string): DomElement | null;
  appendChild<Child extends DomNode>(child: Child): Child;
  insertBefore<Child extends DomNode>(child: Child, before: DomNode | null): Child;
  querySelector(selector: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
  getBoundingClientRect(): DomRect;
  attachShadow(init: { mode: "open" }): DomShadowRoot;
}

interface DomShadowRoot {
  innerHTML: string;
  querySelector(selector: string): DomElement | null;
}

interface DomMutationObserver {
  observe(
    target: DomNode,
    options: { attributes?: boolean; attributeFilter?: string[] },
  ): void;
  disconnect(): void;
}

interface DomComputedStyle {
  readonly display: string;
  readonly visibility: string;
  readonly opacity: string;
}

interface MatrixThemeOwnerController {
  claim(): void;
  release(): void;
}

declare const window: {
  readonly innerWidth: number;
  readonly innerHeight: number;
  __paseoMatrixThemeOwners?: Set<MatrixThemeOwnerController>;
  getComputedStyle?: (el: DomElement) => DomComputedStyle;
  addEventListener(type: string, listener: DomListener): void;
  removeEventListener(type: string, listener: DomListener): void;
  setInterval(handler: () => void, ms: number): number;
  clearInterval(handle: number): void;
};

declare const document: {
  readonly documentElement: DomElement;
  readonly head: DomElement;
  readonly body: DomElement;
  createElement(tag: "div"): DomElement;
  createElement(tag: "style"): DomElement;
  getElementById(id: string): DomElement | null;
  querySelectorAll(selector: string): ArrayLike<DomElement>;
};

declare const localStorage: { getItem(key: string): string | null };
declare const MutationObserver: (new (callback: () => void) => DomMutationObserver) | undefined;

// ---------------------------------------------------------------------------
// Constants & theme detection

const APP_SETTINGS_KEYS = ["@paseo:app-settings", "@paseo:settings"] as const;
const ACTIVE_ATTR = "data-paseo-matrix-active";
const STYLE_ID = "paseo-matrix-theme-chrome";
const HOST_ATTR = "data-paseo-matrix-atmosphere";
const CHAT_SCROLL_SELECTOR = '[data-testid="agent-chat-scroll"]';
const COMPOSER_SELECTOR = '[data-testid="message-input-root"]';
const PANE_SELECTOR = '[data-testid^="workspace-pane-"]';
const MESSAGE_SELECTOR = '[data-testid="assistant-message"], [data-testid="user-message"]';
const SETTINGS_DETAIL_SELECTOR = '[data-testid="settings-detail-scroll-body"]';
const SETTINGS_TITLE_SELECTOR = '[data-testid="settings-detail-header-title"]';
const NON_CHAT_CONTENT_SELECTOR =
  '[data-testid="plugin-installed-list"], [data-testid="plugin-directory-list"], [data-testid="plugin-updates"], [data-testid="plugin-page"]';
const SIDEBAR_SELECTOR =
  '[data-testid="settings-sidebar"], [data-testid="leading-region-slot"], [data-testid="sidebar-nav-scroll"]';

const GLYPHS = "ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ0123456789:=*+-/|.";

interface StoredSettingsShape {
  theme?: unknown;
  pluginThemeId?: unknown;
  pluginThemeSnapshot?: {
    id?: unknown;
    contribution?: { id?: unknown; name?: unknown } | null;
  } | null;
}

/** True only while this plugin's Matrix theme is the active Paseo theme. */
function isMatrixThemeSelected(): boolean {
  for (const key of APP_SETTINGS_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredSettingsShape;
      if (parsed.theme !== "plugin") return false;
      const pluginThemeId = String(parsed.pluginThemeId ?? "");
      const snapshotId = String(parsed.pluginThemeSnapshot?.id ?? "");
      const contributionId = String(parsed.pluginThemeSnapshot?.contribution?.id ?? "");
      return (
        /\/theme\/matrix$/i.test(pluginThemeId) ||
        /\/theme\/matrix$/i.test(snapshotId) ||
        /^matrix$/i.test(contributionId)
      );
    } catch {
      // Unreadable storage entry: fall through to next key.
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Native Paseo UI theme CSS (aligned to AGY matrix.json seeds & syntax)

const THEME_CHROME_CSS = `
/* Semantic Red Pill (#FF4D6D) / Blue Pill (#38BDF8) / Matrix Emerald (#00F066) calibration */
html[${ACTIVE_ATTR}="true"].pluginDark,
html[${ACTIVE_ATTR}="true"] {
  --colors-destructive: #FF4D6D;
  --colors-diff-deletion: #FF4D6D;
  --colors-diff-addition: #00F066;
  --colors-status-success: #00F066;
  --colors-status-danger: #FF4D6D;
  --colors-status-warning: #FBBF24;
  --colors-status-success-tint: rgba(0, 240, 102, 0.14);
  --colors-status-danger-tint: rgba(255, 77, 109, 0.16);
  --colors-status-dot-success: #00F066;
  --colors-status-dot-danger: #FF4D6D;
  --colors-status-dot-running: #38BDF8;
  --colors-border-focus: #1D3B2A;
  --colors-terminal-red: #FF4D6D;
  --colors-terminal-bright-red: #FF758E;
  --colors-terminal-green: #00F066;
  --colors-terminal-bright-green: #5CFFA1;
  --colors-terminal-blue: #38BDF8;
  --colors-terminal-bright-blue: #7DD3FC;
  --colors-terminal-cyan: #2DD4BF;
  --colors-terminal-yellow: #FBBF24;
  --colors-terminal-cursor: #00F066;
}

/* Blue Pill translucent selection */
html[${ACTIVE_ATTR}="true"] ::selection {
  background: rgba(56, 189, 248, 0.28);
  color: #F0FAFF;
}

/* Phosphor caret */
html[${ACTIVE_ATTR}="true"] [data-prompt-editor],
html[${ACTIVE_ATTR}="true"] textarea[data-composer-input],
html[${ACTIVE_ATTR}="true"] input,
html[${ACTIVE_ATTR}="true"] textarea {
  --paseo-prompt-caret: #00F066 !important;
  caret-color: #00F066 !important;
}

/* Links in Blue Pill sky cyan */
html[${ACTIVE_ATTR}="true"] [data-testid="assistant-message"] a[href],
html[${ACTIVE_ATTR}="true"] [data-paseo-markdown-tag="a"] {
  color: #38BDF8;
}

/* Active workspace tab subtle phosphor underline */
html[${ACTIVE_ATTR}="true"] [data-testid^="workspace-tab-"][aria-selected="true"] {
  box-shadow: inset 0 -1.5px 0 rgba(0, 240, 102, 0.78);
}

/* Code blocks & inline code matching AGY codeForeground (#5CFFA1) */
html[${ACTIVE_ATTR}="true"] [data-paseo-markdown-tag="pre"] {
  background-color: #070C09 !important;
  border-color: rgba(0, 255, 102, 0.16) !important;
}
html[${ACTIVE_ATTR}="true"] [data-paseo-markdown-tag="code"] {
  color: #5CFFA1;
}

/* Subtle phosphor scrollbar thumb on hover */
html[${ACTIVE_ATTR}="true"] *::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 240, 102, 0.36);
  background-clip: content-box;
}
`;

// ---------------------------------------------------------------------------
// Deterministic PRNG for clean, balanced Matrix rain composition (AGY chat-rain style)

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function escapeXml(ch: string): string {
  if (ch === "&") return "&amp;";
  if (ch === "<") return "&lt;";
  if (ch === ">") return "&gt;";
  return ch;
}

type RainPalette = "g" | "r" | "b";

interface RainColumnSpec {
  x: number;
  palette: RainPalette;
  zone: "center" | "side";
  duration: number;
}

/**
 * Generates an inline GPU-animated SVG matching AGY's `chat-rain.svg`:
 * - Center column rain (soft, translucent so text stays razor-sharp while never looking opaque black)
 * - Side gutter rain (richer emerald katakana cascades)
 * - 1 Red Pill (#FF4D6D) easter-egg column on the left + 1 Blue Pill (#38BDF8) column on the right
 */
function buildMatrixRainSvg(): string {
  const rand = createRng(19990331);
  const pickGlyph = () => escapeXml(GLYPHS[Math.floor(rand() * GLYPHS.length)] ?? "0");

  const columns: RainColumnSpec[] = [];

  // Left margin columns (x: 24 .. 510 in 1600-wide viewBox), including 1 subtle Red Pill stream
  const leftXs = [26, 62, 104, 144, 186, 224, 266, 308, 348, 392, 434, 476];
  leftXs.forEach((x, idx) => {
    columns.push({
      x: x + Math.round((rand() - 0.5) * 14),
      palette: idx === 4 ? "r" : "g",
      zone: "side",
      duration: 16.5 + rand() * 11.5,
    });
  });

  // Center reading lane columns (x: 545 .. 1055) — gentle translucent rain breathing behind text
  const centerXs = [556, 602, 650, 698, 748, 798, 848, 898, 948, 998, 1044];
  centerXs.forEach((x) => {
    columns.push({
      x: x + Math.round((rand() - 0.5) * 14),
      palette: "g",
      zone: "center",
      duration: 23 + rand() * 10,
    });
  });

  // Right margin columns (x: 1124 .. 1574), including 1 subtle Blue Pill stream
  const rightXs = [1124, 1166, 1208, 1252, 1294, 1338, 1378, 1420, 1462, 1502, 1540, 1574];
  rightXs.forEach((x, idx) => {
    columns.push({
      x: x + Math.round((rand() - 0.5) * 14),
      palette: idx === 7 ? "b" : "g",
      zone: "side",
      duration: 16.5 + rand() * 11.5,
    });
  });

  const headFill = (p: RainPalette, zone: "center" | "side") => {
    if (p === "r") return "#FFA6B7";
    if (p === "b") return "#93DFFC";
    return zone === "center" ? "#4CE088" : "#56F298";
  };

  let styleRules = "";
  let centerMarkup = "";
  let sideMarkup = "";
  let animIdx = 0;

  for (const col of columns) {
    // Two staggered drops per column so flow stays continuous without bursts
    const phaseBase = rand() * col.duration;
    for (let k = 0; k < 2; k += 1) {
      const cls = `s${animIdx}`;
      animIdx += 1;
      const delay = -((phaseBase + k * col.duration * 0.5) % col.duration);
      styleRules += `.${cls}{animation:mxChatFall ${col.duration.toFixed(2)}s linear ${delay.toFixed(2)}s infinite;}`;

      const len = 10 + Math.floor(rand() * 6);
      const step = 17;
      let tspans = "";
      for (let i = 0; i < len; i += 1) {
        const shade = Math.min(7, Math.floor((i / Math.max(1, len - 1)) * 7.99));
        tspans += `<tspan x="${col.x}" dy="${i === 0 ? 0 : step}" class="${col.palette}${shade}">${pickGlyph()}</tspan>`;
      }
      const headY = len * step;
      const drop = `<g class="d ${cls}"><text x="${col.x}" y="0" font-size="13">${tspans}</text><text x="${col.x}" y="${headY}" font-size="13" fill="${headFill(col.palette, col.zone)}">${pickGlyph()}</text></g>`;
      if (col.zone === "center") centerMarkup += drop;
      else sideMarkup += drop;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <radialGradient id="mxEdgeGlowL" cx="12%" cy="34%" r="42%">
      <stop offset="0%" stop-color="#00FF66" stop-opacity="0.085"/>
      <stop offset="100%" stop-color="#040605" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="mxEdgeGlowR" cx="88%" cy="62%" r="42%">
      <stop offset="0%" stop-color="#00FF66" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#040605" stop-opacity="0"/>
    </radialGradient>
    <pattern id="mxScan" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="1" fill="#00FF66" fill-opacity="0.024"/>
    </pattern>
    <style>
      text{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Hiragino Sans",monospace;font-weight:500;text-anchor:middle;}
      .g0{fill:#053017;fill-opacity:0.10;}.g1{fill:#045426;fill-opacity:0.15;}.g2{fill:#037836;fill-opacity:0.22;}.g3{fill:#029C45;fill-opacity:0.33;}.g4{fill:#01C054;fill-opacity:0.46;}.g5{fill:#00E563;fill-opacity:0.62;}.g6{fill:#42F28D;fill-opacity:0.79;}.g7{fill:#86FFB8;fill-opacity:0.98;}
      .r0{fill:#2E0811;fill-opacity:0.10;}.r1{fill:#571623;fill-opacity:0.15;}.r2{fill:#812336;fill-opacity:0.22;}.r3{fill:#AA3148;fill-opacity:0.33;}.r4{fill:#D43F5A;fill-opacity:0.46;}.r5{fill:#FD4C6C;fill-opacity:0.62;}.r6{fill:#FF758E;fill-opacity:0.79;}.r7{fill:#FF9EB0;fill-opacity:0.98;}
      .b0{fill:#071E30;fill-opacity:0.10;}.b1{fill:#113E58;fill-opacity:0.15;}.b2{fill:#1A5D7F;fill-opacity:0.22;}.b3{fill:#247DA7;fill-opacity:0.33;}.b4{fill:#2E9CCF;fill-opacity:0.46;}.b5{fill:#38BCF6;fill-opacity:0.62;}.b6{fill:#65CEFA;fill-opacity:0.79;}.b7{fill:#93DFFC;fill-opacity:0.98;}
      @keyframes mxChatFall{from{transform:translateY(-340px);}to{transform:translateY(940px);}}
      ${styleRules}
      @media (prefers-reduced-motion:reduce){.d{animation-play-state:paused!important;}}
    </style>
  </defs>
  <rect width="1600" height="900" fill="url(#mxEdgeGlowL)"/>
  <rect width="1600" height="900" fill="url(#mxEdgeGlowR)"/>
  <g opacity="0.28">${centerMarkup}</g>
  <g opacity="0.38">${sideMarkup}</g>
  <rect width="1600" height="900" fill="url(#mxScan)"/>
</svg>`;
}

/**
 * Exact port of AGY's `chat-column-hud.svg`:
 * - Translucent vertical rails on both sides of the conversation text column
 * - Phosphor emerald flowing pulses + Red Pill (#FF4D6D) pulse on the left rail
 *   + Blue Pill (#38BDF8) pulse on the right rail
 */
const COLUMN_HUD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <linearGradient id="mxRailLine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#00FF66" stop-opacity="0"/>
      <stop offset="10%" stop-color="#00FF66" stop-opacity="0.24"/>
      <stop offset="50%" stop-color="#00FF66" stop-opacity="0.15"/>
      <stop offset="90%" stop-color="#00FF66" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#00FF66" stop-opacity="0"/>
    </linearGradient>

    <linearGradient id="mxPulseGreen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#00FF66" stop-opacity="0"/>
      <stop offset="70%" stop-color="#00F066" stop-opacity="0.50"/>
      <stop offset="96%" stop-color="#D2FFE3" stop-opacity="0.90"/>
      <stop offset="100%" stop-color="#00FF66" stop-opacity="0"/>
    </linearGradient>

    <linearGradient id="mxPulseRed" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#FF4D6D" stop-opacity="0"/>
      <stop offset="72%" stop-color="#FF4D6D" stop-opacity="0.48"/>
      <stop offset="96%" stop-color="#FFC2CE" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#FF4D6D" stop-opacity="0"/>
    </linearGradient>

    <linearGradient id="mxPulseBlue" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#38BDF8" stop-opacity="0"/>
      <stop offset="72%" stop-color="#38BDF8" stop-opacity="0.48"/>
      <stop offset="96%" stop-color="#C7EDFE" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
    </linearGradient>

    <style>
      @keyframes mxRailGlideDown {
        0% { transform: translateY(-260px); }
        100% { transform: translateY(1120px); }
      }
      .p-lg1 { animation: mxRailGlideDown 12s linear -2.1s infinite; }
      .p-lg2 { animation: mxRailGlideDown 12s linear -8.1s infinite; }
      .p-lr  { animation: mxRailGlideDown 21s linear -14.5s infinite; }
      .p-rg1 { animation: mxRailGlideDown 14s linear -4.8s infinite; }
      .p-rg2 { animation: mxRailGlideDown 14s linear -11.8s infinite; }
      .p-rb  { animation: mxRailGlideDown 23s linear -6.2s infinite; }
      @media (prefers-reduced-motion: reduce) {
        .p-lg1, .p-lg2, .p-lr, .p-rg1, .p-rg2, .p-rb {
          animation-play-state: paused;
        }
      }
    </style>
  </defs>

  <!-- Subtle translucent inner emerald wash so the conversation lane feels softly lit, never dead black -->
  <linearGradient id="mxCenterAtmosphere" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0%" stop-color="#00FF66" stop-opacity="0.032"/>
    <stop offset="14%" stop-color="#00FF66" stop-opacity="0.008"/>
    <stop offset="50%" stop-color="#00FF66" stop-opacity="0.004"/>
    <stop offset="86%" stop-color="#00FF66" stop-opacity="0.008"/>
    <stop offset="100%" stop-color="#00FF66" stop-opacity="0.032"/>
  </linearGradient>
  <rect x="0" y="0" width="1000" height="1000" fill="url(#mxCenterAtmosphere)"/>

  <rect x="2" y="0" width="1.5" height="1000" fill="url(#mxRailLine)"/>
  <rect x="996.5" y="0" width="1.5" height="1000" fill="url(#mxRailLine)"/>

  <rect class="p-lg1" x="1.5" y="0" width="2.4" height="190" fill="url(#mxPulseGreen)"/>
  <rect class="p-lg2" x="1.5" y="0" width="2.4" height="160" fill="url(#mxPulseGreen)"/>
  <rect class="p-lr"  x="1.5" y="0" width="2.4" height="150" fill="url(#mxPulseRed)"/>

  <rect class="p-rg1" x="996.1" y="0" width="2.4" height="200" fill="url(#mxPulseGreen)"/>
  <rect class="p-rg2" x="996.1" y="0" width="2.4" height="165" fill="url(#mxPulseGreen)"/>
  <rect class="p-rb"  x="996.1" y="0" width="2.4" height="150" fill="url(#mxPulseBlue)"/>
</svg>`;

function buildAtmosphereShadowHtml(): string {
  return `
<style>
  :host { all: initial; }
  .stage {
    position: fixed;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
  }

  /* Full-pane GPU SVG code rain blended with screen so bright text remains 100% crisp
     while translucent emerald rain breathes behind the conversation column like AGY */
  .rain-layer {
    position: fixed;
    overflow: hidden;
    mix-blend-mode: screen;
    -webkit-mask-image: linear-gradient(
      180deg,
      rgba(0, 0, 0, 0) 0px,
      rgba(0, 0, 0, 0.25) 28px,
      rgba(0, 0, 0, 1) 76px,
      rgba(0, 0, 0, 1) calc(100% - 36px),
      rgba(0, 0, 0, 0.65) 100%
    );
    mask-image: linear-gradient(
      180deg,
      rgba(0, 0, 0, 0) 0px,
      rgba(0, 0, 0, 0.25) 28px,
      rgba(0, 0, 0, 1) 76px,
      rgba(0, 0, 0, 1) calc(100% - 36px),
      rgba(0, 0, 0, 0.65) 100%
    );
  }
  .rain-h {
    position: absolute;
    inset: 0;
    -webkit-mask-image: var(--mx-h-mask, none);
    mask-image: var(--mx-h-mask, none);
  }
  .rain-layer svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }

  /* Conversation column HUD: translucent vertical emerald rails with Red (left) & Blue (right) pulses */
  .column-hud {
    position: fixed;
    display: none;
    mix-blend-mode: screen;
    pointer-events: none;
    -webkit-mask-image: linear-gradient(
      180deg,
      rgba(0, 0, 0, 0) 0px,
      rgba(0, 0, 0, 1) 28px,
      rgba(0, 0, 0, 1) calc(100% - 24px),
      rgba(0, 0, 0, 0) 100%
    );
    mask-image: linear-gradient(
      180deg,
      rgba(0, 0, 0, 0) 0px,
      rgba(0, 0, 0, 1) 28px,
      rgba(0, 0, 0, 1) calc(100% - 24px),
      rgba(0, 0, 0, 0) 100%
    );
  }
  .column-hud.visible {
    display: block;
  }
  .column-hud svg {
    width: 100%;
    height: 100%;
    display: block;
  }
</style>
<div class="stage">
  <div class="rain-layer"><div class="rain-h">${buildMatrixRainSvg()}</div></div>
  <div class="column-hud">${COLUMN_HUD_SVG}</div>
</div>
`;
}

// ---------------------------------------------------------------------------
// Layout-aware placement for rain viewport & conversation HUD column

function isComputedVisible(el: DomElement): boolean {
  if (typeof window.getComputedStyle !== "function") return true;
  try {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const opacity = Number.parseFloat(style.opacity);
    if (Number.isFinite(opacity) && opacity <= 0.01) return false;
  } catch {
    // Ignore style read errors on detached or stubbed elements.
  }
  return true;
}

function findPrimaryVisibleElement(selector: string): { el: DomElement; rect: DomRect } | null {
  const nodes = document.querySelectorAll(selector);
  let best: { el: DomElement; rect: DomRect } | null = null;
  let bestArea = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i]!;
    const rect = el.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (rect.width > 120 && rect.height > 60 && area > bestArea) {
      best = { el, rect };
      bestArea = area;
    }
  }
  return best;
}

/**
 * Finds the active left-docked sidebar container (including Paseo's primary `leading-region-slot`)
 * while ignoring hidden, offscreen, or full-width overlay drawers on narrow viewports.
 */
function findDockedLeftSidebar(vw: number): { el: DomElement; rect: DomRect } | null {
  const nodes = document.querySelectorAll(SIDEBAR_SELECTOR);
  const maxRight = vw * 0.6;
  let best: { el: DomElement; rect: DomRect } | null = null;
  let bestRight = -1;
  let bestArea = 0;

  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i]!;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 120 || rect.height <= 60) continue;
    if (rect.left < -2 || rect.right >= maxRight) continue;
    if (!isComputedVisible(el)) continue;

    const area = rect.width * rect.height;
    if (rect.right > bestRight || (rect.right === bestRight && area > bestArea)) {
      best = { el, rect };
      bestRight = rect.right;
      bestArea = area;
    }
  }

  return best;
}

function findMatchingRectInScope(
  scope: DomElement | null,
  selector: string,
  minWidth = 160,
): DomRect | null {
  const root = scope ?? document;
  const nodes = root.querySelectorAll(selector);
  let best: DomRect | null = null;
  let bestArea = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    const rect = nodes[i]!.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (rect.width >= minWidth && rect.height > 20 && area > bestArea) {
      best = rect;
      bestArea = area;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Main installer

/**
 * Installs the AGY-aligned Matrix visual atmosphere & conversation HUD rails on desktop/web.
 * Returns cleanup; a clean no-op on mobile native.
 */
export function installMatrixThemeVisuals(): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined" || typeof window === "undefined") {
    return () => {};
  }

  // Coordinate across multiple connected Paseo hosts in the same Desktop window so only
  // one instance owns the atmosphere DOM, stylesheet, observers, and layout timer.
  const owners = (window.__paseoMatrixThemeOwners ??= new Set());
  let disposed = false;
  let isOwner = false;
  let teardownOwner: (() => void) | null = null;

  const ensureChromeStyle = (): DomElement => {
    let styleEl = document.getElementById(STYLE_ID);
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.createElement("style");
      styleEl.setAttribute("id", STYLE_ID);
      styleEl.textContent = THEME_CHROME_CSS;
      document.head.appendChild(styleEl);
    } else if (styleEl.textContent !== THEME_CHROME_CSS) {
      styleEl.textContent = THEME_CHROME_CSS;
    }
    return styleEl;
  };

  const removeForeignHosts = (keep: DomElement | null) => {
    const existing = document.querySelectorAll(`[${HOST_ATTR}]`);
    for (let i = 0; i < existing.length; i += 1) {
      const node = existing[i]!;
      if (node !== keep) node.remove();
    }
  };

  const mountOwner = (): (() => void) => {
    // Sweep any stale or legacy-host atmosphere layers before mounting the single owner host.
    removeForeignHosts(null);
    ensureChromeStyle();

    // Atmospheric layer positioned strictly at z-index 0 (below #overlay-root modals & menus)
    const host = document.createElement("div");
    host.setAttribute(HOST_ATTR, "");
    host.style.setProperty("position", "fixed", "important");
    host.style.setProperty("inset", "0", "important");
    host.style.setProperty("z-index", "0", "important");
    host.style.setProperty("pointer-events", "none", "important");
    host.style.setProperty("display", "none", "important");

    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = buildAtmosphereShadowHtml();

    const rainLayer = shadow.querySelector(".rain-layer")!;
    const rainH = shadow.querySelector(".rain-h")!;
    const columnHud = shadow.querySelector(".column-hud")!;

    const attachHost = () => {
      if (host.isConnected) return;
      const overlayRoot = document.getElementById("overlay-root");
      if (overlayRoot && overlayRoot.parentElement === document.body) {
        document.body.insertBefore(host, overlayRoot);
      } else {
        document.body.appendChild(host);
      }
    };
    attachHost();

    let active = false;

    const updateGeometry = () => {
      if (!active) return;
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const chat = findPrimaryVisibleElement(CHAT_SCROLL_SELECTOR);

      if (chat) {
        const chatRect = chat.rect;
        const paneScope = chat.el.closest(PANE_SELECTOR);
        const composerRect =
          findMatchingRectInScope(paneScope, COMPOSER_SELECTOR) ??
          findMatchingRectInScope(null, COMPOSER_SELECTOR);
        const messageRect = findMatchingRectInScope(chat.el, MESSAGE_SELECTOR, 240);
        const laneRef = composerRect ?? messageRect;

        // Span the Matrix rain smoothly across the active workspace canvas (just like AGY chat wallpaper)
        const paneTop = Math.max(0, Math.round(chatRect.top));
        const paneBottom = Math.min(
          vh,
          Math.round(composerRect ? Math.max(chatRect.bottom, composerRect.bottom + 24) : vh),
        );
        rainLayer.style.opacity = "1";
        rainLayer.style.left = `${Math.round(chatRect.left)}px`;
        rainLayer.style.top = `${paneTop}px`;
        rainLayer.style.width = `${Math.max(1, Math.round(chatRect.width))}px`;
        rainLayer.style.height = `${Math.max(1, paneBottom - paneTop)}px`;

        // Position the AGY-style HUD column rails cleanly around the centered conversation lane
        const colLeft = laneRef
          ? Math.max(chatRect.left, laneRef.left)
          : chatRect.left + Math.max(0, (chatRect.width - 820) * 0.5);
        const colRight = laneRef
          ? Math.min(chatRect.right, laneRef.right)
          : chatRect.right - Math.max(0, (chatRect.width - 820) * 0.5);

        const leftGutter = colLeft - chatRect.left;
        const rightGutter = chatRect.right - colRight;
        const padLeft = leftGutter >= 24 ? Math.min(20, Math.round(leftGutter * 0.45)) : 2;
        const padRight = rightGutter >= 24 ? Math.min(20, Math.round(rightGutter * 0.45)) : 2;

        const hudLeft = Math.max(chatRect.left + 1, Math.round(colLeft - padLeft));
        const hudRight = Math.min(chatRect.right - 1, Math.round(colRight + padRight));
        const hudWidth = Math.max(120, hudRight - hudLeft);

        // Apply a smoked-glass reading veil across the exact live conversation column so side
        // rain never spills over prose while keeping a subtle ~7-8% translucent depth in center
        const localLeft = Math.max(0, hudLeft - Math.round(chatRect.left));
        const localRight = Math.max(localLeft + 40, hudRight - Math.round(chatRect.left));
        const featherIn = Math.min(44, Math.round(hudWidth * 0.08));
        const hMask =
          `linear-gradient(90deg, ` +
          `rgba(0,0,0,1) 0px, ` +
          `rgba(0,0,0,0.92) ${Math.max(0, localLeft - 10)}px, ` +
          `rgba(0,0,0,0.22) ${localLeft + featherIn}px, ` +
          `rgba(0,0,0,0.22) ${Math.max(localLeft + featherIn, localRight - featherIn)}px, ` +
          `rgba(0,0,0,0.92) ${localRight + 10}px, ` +
          `rgba(0,0,0,1) 100%)`;
        rainH.style.setProperty("--mx-h-mask", hMask);

        columnHud.style.left = `${hudLeft}px`;
        columnHud.style.top = `${paneTop}px`;
        columnHud.style.width = `${hudWidth}px`;
        columnHud.style.height = `${Math.max(160, paneBottom - paneTop)}px`;
        columnHud.classList.add("visible");
      } else {
        // Settings, /plugins, and other non-chat screens: keep left sidebar completely clean,
        // calm outer gutters, and strongly veil the centered content cards for effortless legibility.
        columnHud.classList.remove("visible");
        const settingsDetail = findPrimaryVisibleElement(SETTINGS_DETAIL_SELECTOR);
        const sidebar = findDockedLeftSidebar(vw);

        const paneLeft = settingsDetail
          ? Math.max(0, Math.round(settingsDetail.rect.left))
          : sidebar
            ? Math.max(0, Math.round(sidebar.rect.right))
            : 0;
        const paneTop = settingsDetail ? Math.max(0, Math.round(settingsDetail.rect.top)) : 0;
        const paneWidth = settingsDetail
          ? Math.max(1, Math.round(settingsDetail.rect.width))
          : Math.max(1, vw - paneLeft);
        const paneHeight = settingsDetail
          ? Math.max(1, Math.round(settingsDetail.rect.height))
          : vh;

        rainLayer.style.opacity = "0.52";
        rainLayer.style.left = `${paneLeft}px`;
        rainLayer.style.top = `${paneTop}px`;
        rainLayer.style.width = `${paneWidth}px`;
        rainLayer.style.height = `${paneHeight}px`;

        let colLeft = paneLeft + Math.max(0, (paneWidth - 740) * 0.5);
        let colRight = paneLeft + paneWidth - Math.max(0, (paneWidth - 740) * 0.5);
        if (settingsDetail) {
          const titleEl = settingsDetail.el.querySelector(SETTINGS_TITLE_SELECTOR);
          const titleRowRect = titleEl?.parentElement?.getBoundingClientRect();
          if (titleRowRect && titleRowRect.width >= 260 && titleRowRect.width <= paneWidth - 32) {
            colLeft = Math.max(paneLeft, titleRowRect.left - 16);
            colRight = Math.min(paneLeft + paneWidth, titleRowRect.right + 16);
          }
        } else {
          const content = findPrimaryVisibleElement(NON_CHAT_CONTENT_SELECTOR);
          if (
            content &&
            content.rect.width >= 260 &&
            content.rect.left >= paneLeft - 4 &&
            content.rect.right <= paneLeft + paneWidth + 4
          ) {
            colLeft = Math.max(paneLeft, content.rect.left - 12);
            colRight = Math.min(paneLeft + paneWidth, content.rect.right + 12);
          }
        }

        const localLeft = Math.max(0, Math.round(colLeft - paneLeft));
        const localRight = Math.max(localLeft + 40, Math.round(colRight - paneLeft));
        const feather = Math.min(56, Math.round(paneWidth * 0.06));
        const stop1 = Math.max(0, localLeft - feather);
        const stop2 = Math.max(stop1, localLeft + 12);
        const stop3 = Math.max(stop2, localRight - 12);
        const stop4 = Math.min(paneWidth, Math.max(stop3, localRight + feather));
        const hMask =
          `linear-gradient(90deg, ` +
          `rgba(0,0,0,0.85) 0px, ` +
          `rgba(0,0,0,0.72) ${stop1}px, ` +
          `rgba(0,0,0,0.06) ${stop2}px, ` +
          `rgba(0,0,0,0.06) ${stop3}px, ` +
          `rgba(0,0,0,0.72) ${stop4}px, ` +
          `rgba(0,0,0,0.85) 100%)`;
        rainH.style.setProperty("--mx-h-mask", hMask);
      }
    };

    const activate = () => {
      ensureChromeStyle();
      attachHost();
      removeForeignHosts(host);
      if (document.documentElement.getAttribute(ACTIVE_ATTR) !== "true") {
        document.documentElement.setAttribute(ACTIVE_ATTR, "true");
      }
      if (!active) {
        active = true;
        host.style.setProperty("display", "block", "important");
      }
    };

    const deactivate = () => {
      if (!active) return;
      active = false;
      columnHud.classList.remove("visible");
      host.style.setProperty("display", "none", "important");
      document.documentElement.removeAttribute(ACTIVE_ATTR);
    };

    const syncTheme = () => {
      if (isMatrixThemeSelected()) {
        activate();
        updateGeometry();
      } else {
        deactivate();
      }
    };

    window.addEventListener("resize", updateGeometry);
    window.addEventListener("storage", syncTheme);

    let rootObserver: DomMutationObserver | null = null;
    if (typeof MutationObserver === "function") {
      rootObserver = new MutationObserver(syncTheme);
      rootObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }

    const layoutTimer = window.setInterval(syncTheme, 600);
    syncTheme();

    return () => {
      window.clearInterval(layoutTimer);
      rootObserver?.disconnect();
      window.removeEventListener("resize", updateGeometry);
      window.removeEventListener("storage", syncTheme);
      host.remove();
      active = false;
    };
  };

  const controller: MatrixThemeOwnerController = {
    claim() {
      if (disposed || isOwner) return;
      const stop = mountOwner();
      isOwner = true;
      teardownOwner = stop;
    },
    release() {
      if (!isOwner) return;
      isOwner = false;
      const stop = teardownOwner;
      teardownOwner = null;
      stop?.();
    },
  };

  owners.add(controller);
  if (owners.values().next().value === controller) {
    controller.claim();
  }

  return () => {
    if (disposed) return;
    disposed = true;
    const wasOwner = isOwner;
    owners.delete(controller);
    if (!wasOwner) return;

    controller.release();

    // Hand off seamlessly to the next registered host instance if one is still loaded.
    let handedOff = false;
    for (const next of owners) {
      try {
        next.claim();
        handedOff = true;
        break;
      } catch {
        // If a stale controller cannot claim, try the next registered instance.
      }
    }

    if (!handedOff) {
      document.documentElement.removeAttribute(ACTIVE_ATTR);
      document.getElementById(STYLE_ID)?.remove();
      if (owners.size === 0) {
        delete window.__paseoMatrixThemeOwners;
      }
    }
  };
}
