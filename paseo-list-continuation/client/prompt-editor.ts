/**
 * Pure plain-text and caret-offset mapping for Paseo 0.23+'s TipTap/ProseMirror
 * `[data-prompt-editor]` surface. Kept free of browser globals so it runs cleanly
 * in Node unit tests and typechecks without `lib.dom`.
 */

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

export interface DomNodeLike {
  readonly nodeType: number;
  readonly nodeValue?: string | null;
  readonly parentElement: DomElementLike | null;
  readonly childNodes: ArrayLike<DomNodeLike>;
}

export interface DomElementLike extends DomNodeLike {
  readonly tagName: string;
  readonly children: ArrayLike<DomElementLike>;
  matches(selector: string): boolean;
  closest(selector: string): DomElementLike | null;
  contains(node: DomNodeLike | null): boolean;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  getClientRects(): ArrayLike<unknown>;
}

export interface DomRangeLike {
  readonly startContainer: DomNodeLike;
  readonly startOffset: number;
  readonly endContainer: DomNodeLike;
  readonly endOffset: number;
  setStart(node: DomNodeLike, offset: number): void;
  setEnd(node: DomNodeLike, offset: number): void;
  collapse(toStart?: boolean): void;
}

export interface DomSelectionLike {
  readonly rangeCount: number;
  getRangeAt(index: number): DomRangeLike;
  removeAllRanges(): void;
  addRange(range: DomRangeLike): void;
}

export interface PromptEditorSnapshot {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

export interface DomBoundary {
  readonly node: DomNodeLike;
  readonly offset: number;
}

export interface EnterKeyLike {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly isComposing: boolean;
}

export function isElementNode(node: DomNodeLike | null): node is DomElementLike {
  return node !== null && node.nodeType === ELEMENT_NODE;
}

function isTrailingBreak(el: DomElementLike): boolean {
  if (el.tagName.toUpperCase() !== "BR") return false;
  return (el.getAttribute("class") ?? "").includes("ProseMirror-trailingBreak");
}

/** True when this Enter keydown inserts a line break instead of submitting the composer. */
export function isNewlineEnterKey(
  event: EnterKeyLike,
  sendShortcut: "enter" | "mod-enter",
): boolean {
  if (event.isComposing || event.key !== "Enter") return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return event.shiftKey || sendShortcut === "mod-enter";
}

function readInlineNodeText(node: DomNodeLike): string {
  if (node.nodeType === TEXT_NODE) return node.nodeValue ?? "";
  if (!isElementNode(node)) return "";
  const tokenSource = node.getAttribute("data-token-source");
  if (tokenSource !== null) return tokenSource;
  if (node.tagName.toUpperCase() === "BR") {
    return isTrailingBreak(node) ? "" : "\n";
  }
  let out = "";
  for (let i = 0; i < node.childNodes.length; i += 1) {
    out += readInlineNodeText(node.childNodes[i]!);
  }
  return out;
}

/** Extracts plain text from Paseo's TipTap/ProseMirror `[data-prompt-editor]` surface. */
export function readPromptEditorText(editor: DomElementLike): string {
  if (editor.hasAttribute("data-empty")) return "";
  const blocks = editor.children;
  if (blocks.length === 0) return readInlineNodeText(editor);
  const lines: string[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    lines.push(readInlineNodeText(blocks[i]!));
  }
  return lines.join("\n");
}

/**
 * Reads plain text and selection character offsets from Paseo's `[data-prompt-editor]` DOM.
 * Matches ProseMirror's `promptText` / `promptSelection` (`\n` between paragraph blocks,
 * `data-token-source` for atomic `@file`/`/cmd` tokens).
 */
export function readPromptEditorSnapshot(
  editor: DomElementLike,
  selection: DomSelectionLike | null,
): PromptEditorSnapshot | null {
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) {
    return null;
  }

  if (editor.hasAttribute("data-empty")) {
    return { value: "", start: 0, end: 0 };
  }

  let start: number | null = null;
  let end: number | null = null;
  let offset = 0;
  let value = "";

  const mark = (container: DomNodeLike, childIndex: number) => {
    if (start === null && range.startContainer === container && range.startOffset === childIndex) {
      start = offset;
    }
    if (end === null && range.endContainer === container && range.endOffset === childIndex) {
      end = offset;
    }
  };

  const walkInline = (node: DomNodeLike) => {
    if (node.nodeType === TEXT_NODE) {
      const text = node.nodeValue ?? "";
      if (start === null && range.startContainer === node) {
        start = offset + Math.min(Math.max(0, range.startOffset), text.length);
      }
      if (end === null && range.endContainer === node) {
        end = offset + Math.min(Math.max(0, range.endOffset), text.length);
      }
      value += text;
      offset += text.length;
      return;
    }
    if (!isElementNode(node)) return;

    const tokenSource = node.getAttribute("data-token-source");
    if (tokenSource !== null) {
      if (start === null && range.startContainer === node) {
        start = range.startOffset === 0 ? offset : offset + tokenSource.length;
      }
      if (end === null && range.endContainer === node) {
        end = range.endOffset === 0 ? offset : offset + tokenSource.length;
      }
      value += tokenSource;
      offset += tokenSource.length;
      return;
    }

    if (node.tagName.toUpperCase() === "BR") {
      if (!isTrailingBreak(node)) {
        value += "\n";
        offset += 1;
      }
      return;
    }

    const children = node.childNodes;
    for (let i = 0; i < children.length; i += 1) {
      mark(node, i);
      walkInline(children[i]!);
    }
    if (start === null && range.startContainer === node && range.startOffset >= children.length) {
      start = offset;
    }
    if (end === null && range.endContainer === node && range.endOffset >= children.length) {
      end = offset;
    }
  };

  const topNodes = editor.childNodes;
  if (editor.children.length === 0) {
    walkInline(editor);
  } else {
    let blockCount = 0;
    for (let i = 0; i < topNodes.length; i += 1) {
      const child = topNodes[i]!;
      if (isElementNode(child) && blockCount > 0) {
        value += "\n";
        offset += 1;
      }
      mark(editor, i);
      if (isElementNode(child)) {
        blockCount += 1;
      }
      walkInline(child);
    }
    if (start === null && range.startContainer === editor && range.startOffset >= topNodes.length) {
      start = offset;
    }
    if (end === null && range.endContainer === editor && range.endOffset >= topNodes.length) {
      end = offset;
    }
  }

  if (start === null || end === null) return null;
  return { value, start, end };
}

/** Resolves a plain-text character offset inside `[data-prompt-editor]` to a DOM boundary. */
export function resolvePromptEditorOffset(
  editor: DomElementLike,
  targetOffset: number,
): DomBoundary | null {
  const clamped = Math.max(0, targetOffset);
  let remaining = clamped;

  const findInElement = (el: DomElementLike): DomBoundary | null => {
    const children = el.childNodes;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i]!;
      if (child.nodeType === TEXT_NODE) {
        const len = (child.nodeValue ?? "").length;
        if (remaining <= len) {
          return { node: child, offset: remaining };
        }
        remaining -= len;
        continue;
      }
      if (!isElementNode(child)) continue;

      const tokenSource = child.getAttribute("data-token-source");
      if (tokenSource !== null) {
        if (remaining === 0) return { node: el, offset: i };
        if (remaining <= tokenSource.length) return { node: el, offset: i + 1 };
        remaining -= tokenSource.length;
        continue;
      }

      if (child.tagName.toUpperCase() === "BR") {
        if (isTrailingBreak(child)) {
          if (remaining === 0) return { node: el, offset: i };
        } else {
          if (remaining === 0) return { node: el, offset: i };
          remaining -= 1;
        }
        continue;
      }

      const nested = findInElement(child);
      if (nested) return nested;
    }
    if (remaining === 0) {
      return { node: el, offset: children.length };
    }
    return null;
  };

  const blocks = editor.children;
  if (blocks.length === 0) {
    return findInElement(editor) ?? { node: editor, offset: editor.childNodes.length };
  }

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    const hit = findInElement(block);
    if (hit) return hit;
    if (i < blocks.length - 1) {
      if (remaining === 0) return { node: block, offset: block.childNodes.length };
      remaining -= 1;
    }
  }

  const last = blocks[blocks.length - 1]!;
  return { node: last, offset: last.childNodes.length };
}
