import { Platform } from "react-native";
import { computeLineBreakEdit, computeSpaceIndentEdit, type TextEdit } from "./list";
import {
  isElementNode,
  isNewlineEnterKey,
  readPromptEditorSnapshot,
  readPromptEditorText,
  resolvePromptEditorOffset,
  type DomElementLike,
  type DomNodeLike,
  type DomRangeLike,
  type DomSelectionLike,
} from "./prompt-editor";

const LEGACY_COMPOSER_SELECTOR = "textarea[data-composer-input]";
const PROMPT_EDITOR_SELECTOR = "[data-prompt-editor]";
const AUTOCOMPLETE_POPUP_SELECTOR =
  '[data-testid="composer-autocomplete-popover"], [role="listbox"]';
const APP_SETTINGS_KEYS = ["@paseo:app-settings", "@paseo:settings"] as const;

export interface ComposerHandleLike {
  readonly prompt: string;
  setPrompt(text: string): void;
  focus(options?: { selection?: { start: number; end: number } }): Promise<void>;
}

export interface PluginClientLike {
  composers?(selector: { focused: true }): readonly ComposerHandleLike[];
}

interface TextArea extends DomElementLike {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly readOnly: boolean;
  readonly disabled: boolean;
  scrollTop: number;
  scrollLeft: number;
  setSelectionRange(start: number, end: number): void;
}

interface BeforeInputEvent {
  readonly target: unknown;
  readonly inputType: string;
  readonly data: string | null;
  readonly isComposing: boolean;
  readonly defaultPrevented: boolean;
  readonly cancelable: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface KeyDownEvent {
  readonly target: unknown;
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly isComposing: boolean;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface StaticRangeInitLike {
  readonly startContainer: DomNodeLike;
  readonly startOffset: number;
  readonly endContainer: DomNodeLike;
  readonly endOffset: number;
}

interface StaticRangeLike {
  readonly startContainer: DomNodeLike;
  readonly startOffset: number;
  readonly endContainer: DomNodeLike;
  readonly endOffset: number;
}

interface InputEventInitLike {
  readonly bubbles?: boolean;
  readonly cancelable?: boolean;
  readonly inputType: string;
  readonly data?: string | null;
  readonly targetRanges?: readonly StaticRangeLike[];
}

interface DispatchedInputEventLike {
  readonly defaultPrevented: boolean;
}

declare const HTMLTextAreaElement: (new () => TextArea) | undefined;
declare const InputEvent: (new (type: string, init?: InputEventInitLike) => DispatchedInputEventLike) | undefined;
declare const StaticRange: (new (init: StaticRangeInitLike) => StaticRangeLike) | undefined;
declare const window: {
  getSelection(): DomSelectionLike | null;
};
declare const localStorage: { getItem(key: string): string | null } | undefined;
declare const document: {
  readonly activeElement: DomNodeLike | null;
  createRange(): DomRangeLike;
  querySelectorAll(selector: string): ArrayLike<DomElementLike>;
  execCommand(command: "delete" | "insertText", showUI?: boolean, value?: string): boolean;
  addEventListener(name: "beforeinput", listener: (event: BeforeInputEvent) => void, capture?: boolean): void;
  removeEventListener(name: "beforeinput", listener: (event: BeforeInputEvent) => void, capture?: boolean): void;
  addEventListener(name: "keydown", listener: (event: KeyDownEvent) => void, capture?: boolean): void;
  removeEventListener(name: "keydown", listener: (event: KeyDownEvent) => void, capture?: boolean): void;
};

function readSendShortcut(): "enter" | "mod-enter" {
  if (typeof localStorage === "undefined") return "enter";
  for (const key of APP_SETTINGS_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      const value = (JSON.parse(raw) as { sendShortcut?: unknown }).sendShortcut;
      return value === "mod-enter" ? "mod-enter" : "enter";
    } catch {
      // Unreadable settings fall through to Paseo's default ("enter").
    }
  }
  return "enter";
}

function setPromptEditorCaret(editor: DomElementLike, offset: number): void {
  const selection = window.getSelection();
  if (!selection) return;
  const pos = resolvePromptEditorOffset(editor, offset);
  if (!pos) return;
  const range = document.createRange();
  range.setStart(pos.node, pos.offset);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function hasOpenAutocomplete(): boolean {
  const popups = document.querySelectorAll(AUTOCOMPLETE_POPUP_SELECTOR);
  for (let i = 0; i < popups.length; i += 1) {
    if (popups[i]!.getClientRects().length > 0) return true;
  }
  return false;
}

function activeLegacyComposer(target: unknown): TextArea | null {
  if (
    typeof HTMLTextAreaElement === "undefined" ||
    !(target instanceof HTMLTextAreaElement) ||
    target !== document.activeElement ||
    !target.matches(LEGACY_COMPOSER_SELECTOR) ||
    target.readOnly ||
    target.disabled
  ) {
    return null;
  }
  return target;
}

function activePromptEditor(target: unknown): DomElementLike | null {
  const node = target as DomNodeLike | null;
  const el = node ? (isElementNode(node) ? node : node.parentElement) : null;
  const editor = el?.closest(PROMPT_EDITOR_SELECTOR) ?? null;
  if (!editor) return null;
  const active = document.activeElement;
  if (!active || (active !== editor && !editor.contains(active))) return null;
  if (editor.getAttribute("aria-readonly") === "true") return null;
  if (editor.getAttribute("contenteditable") === "false") return null;
  return editor;
}

function applyLegacyTextAreaEdit(input: TextArea, edit: TextEdit): boolean {
  const prevStart = input.selectionStart;
  const prevEnd = input.selectionEnd;
  const prevValue = input.value;
  const prevScrollTop = input.scrollTop;
  const prevScrollLeft = input.scrollLeft;
  const expected = prevValue.slice(0, edit.start) + edit.replacement + prevValue.slice(edit.end);

  // Use a single browser editing command so draft sync and one-step undo keep working.
  input.setSelectionRange(edit.start, edit.end);
  const ok =
    edit.replacement.length === 0
      ? document.execCommand("delete")
      : document.execCommand("insertText", false, edit.replacement);

  if ((!ok && input.value !== expected) || input.value === prevValue) {
    if (input.value === prevValue) input.setSelectionRange(prevStart, prevEnd);
    return false;
  }

  input.setSelectionRange(edit.caret, edit.caret);
  // Keep viewport anchored when renumbering touches lines below the caret.
  if (edit.end > prevEnd) {
    input.scrollTop = prevScrollTop;
    input.scrollLeft = prevScrollLeft;
  }
  return true;
}

function dispatchPromptBeforeInput(
  editor: DomElementLike & { dispatchEvent?(event: DispatchedInputEventLike): boolean },
  rangeInit: StaticRangeInitLike,
  data: string,
): boolean {
  if (
    typeof InputEvent !== "function" ||
    typeof StaticRange !== "function" ||
    typeof editor.dispatchEvent !== "function" ||
    !/[\r\n]/.test(data)
  ) {
    return false;
  }
  try {
    const targetRange = new StaticRange(rangeInit);
    const ev = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data,
      targetRanges: [targetRange],
    });
    editor.dispatchEvent(ev);
    return ev.defaultPrevented;
  } catch {
    return false;
  }
}

function applyPromptEditorEdit(
  client: PluginClientLike | undefined,
  editor: DomElementLike,
  value: string,
  edit: TextEdit,
): boolean {
  const expected = value.slice(0, edit.start) + edit.replacement + value.slice(edit.end);

  // Preferred path: Paseo's official composer API uses PromptSession.replace with single-step undo.
  try {
    const composer = client?.composers?.({ focused: true })?.[0];
    if (composer && composer.prompt === value) {
      composer.setPrompt(expected);
      if (readPromptEditorText(editor) === expected) {
        setPromptEditorCaret(editor, edit.caret);
        void composer
          .focus({ selection: { start: edit.caret, end: edit.caret } })
          .catch(() => {});
        return true;
      }
    }
  } catch {
    // Fall back to PromptSession beforeinput / DOM editing for remote hosts and drafts.
  }

  // Secondary path for remote-host and draft composers: dispatch a synthetic `beforeinput`
  // with `StaticRange` so Paseo 0.23+'s `PromptSession.handleBeforeInput` applies the edit
  // synchronously inside ProseMirror without Chromium splitting newlines in `execCommand`.
  const dispatchable = editor as DomElementLike & {
    dispatchEvent?(event: DispatchedInputEventLike): boolean;
  };
  const startPos = resolvePromptEditorOffset(editor, edit.start);
  const endPos = resolvePromptEditorOffset(editor, edit.end);
  if (startPos && endPos && /[\r\n]/.test(edit.replacement)) {
    if (
      dispatchPromptBeforeInput(
        dispatchable,
        {
          startContainer: startPos.node,
          startOffset: startPos.offset,
          endContainer: endPos.node,
          endOffset: endPos.offset,
        },
        edit.replacement,
      ) &&
      readPromptEditorText(editor) === expected
    ) {
      setPromptEditorCaret(editor, edit.caret);
      return true;
    }
  } else if (/[\r\n]/.test(expected)) {
    if (
      dispatchPromptBeforeInput(
        dispatchable,
        {
          startContainer: editor,
          startOffset: 0,
          endContainer: editor,
          endOffset: editor.childNodes.length,
        },
        expected,
      ) &&
      readPromptEditorText(editor) === expected
    ) {
      setPromptEditorCaret(editor, edit.caret);
      return true;
    }
  }

  const selection = window.getSelection();
  if (!selection || !startPos || !endPos) return false;

  const range = document.createRange();
  range.setStart(startPos.node, startPos.offset);
  range.setEnd(endPos.node, endPos.offset);
  selection.removeAllRanges();
  selection.addRange(range);

  const ok =
    edit.replacement.length === 0
      ? document.execCommand("delete")
      : document.execCommand("insertText", false, edit.replacement);
  const actual = readPromptEditorText(editor);
  if ((!ok && actual !== expected) || actual === value) {
    return false;
  }

  setPromptEditorCaret(editor, edit.caret);
  return true;
}

export function installListContinuation(client?: PluginClientLike): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};
  let applying = false;

  // ProseMirror intercepts Enter / Shift+Enter in bubble-phase keydown before beforeinput fires.
  function onKeyDown(event: KeyDownEvent): void {
    if (applying || event.defaultPrevented || event.isComposing) return;
    if (!isNewlineEnterKey(event, readSendShortcut())) return;

    const editor = activePromptEditor(event.target);
    if (!editor || hasOpenAutocomplete()) return;

    const snap = readPromptEditorSnapshot(editor, window.getSelection());
    if (!snap) return;

    const edit = computeLineBreakEdit(snap.value, snap.start, snap.end);
    if (!edit) return;

    applying = true;
    try {
      if (applyPromptEditorEdit(client, editor, snap.value, edit)) {
        event.preventDefault();
        event.stopPropagation();
      }
    } finally {
      applying = false;
    }
  }

  function onBeforeInput(event: BeforeInputEvent): void {
    if (applying || !event.cancelable || event.defaultPrevented || event.isComposing) return;

    const isLineBreak =
      event.inputType === "insertLineBreak" || event.inputType === "insertParagraph";
    const isSpace = event.inputType === "insertText" && event.data === " ";
    if (!isLineBreak && !isSpace) return;

    const legacyInput = activeLegacyComposer(event.target);
    if (legacyInput) {
      const edit = isLineBreak
        ? computeLineBreakEdit(
            legacyInput.value,
            legacyInput.selectionStart,
            legacyInput.selectionEnd,
          )
        : computeSpaceIndentEdit(
            legacyInput.value,
            legacyInput.selectionStart,
            legacyInput.selectionEnd,
          );
      if (!edit) return;

      applying = true;
      try {
        if (applyLegacyTextAreaEdit(legacyInput, edit)) event.preventDefault();
      } finally {
        applying = false;
      }
      return;
    }

    const editor = activePromptEditor(event.target);
    if (!editor || hasOpenAutocomplete()) return;

    const snap = readPromptEditorSnapshot(editor, window.getSelection());
    if (!snap) return;

    const edit = isLineBreak
      ? computeLineBreakEdit(snap.value, snap.start, snap.end)
      : computeSpaceIndentEdit(snap.value, snap.start, snap.end);
    if (!edit) return;

    applying = true;
    try {
      if (applyPromptEditorEdit(client, editor, snap.value, edit)) {
        event.preventDefault();
        event.stopPropagation();
      }
    } finally {
      applying = false;
    }
  }

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("beforeinput", onBeforeInput, true);
  return () => {
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("beforeinput", onBeforeInput, true);
  };
}
