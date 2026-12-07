import { Platform } from "react-native";
import { computeLineBreakEdit, computeSpaceIndentEdit, type TextEdit } from "./list";

const COMPOSER_SELECTOR = "textarea[data-composer-input]";

interface TextArea {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly readOnly: boolean;
  readonly disabled: boolean;
  scrollTop: number;
  scrollLeft: number;
  matches(selector: string): boolean;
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
}

declare const HTMLTextAreaElement: { new (): TextArea };
declare const document: {
  readonly activeElement: unknown;
  execCommand(command: "delete" | "insertText", showUI?: boolean, value?: string): boolean;
  addEventListener(name: "beforeinput", listener: (event: BeforeInputEvent) => void): void;
  removeEventListener(name: "beforeinput", listener: (event: BeforeInputEvent) => void): void;
};

function activeComposer(target: unknown): TextArea | null {
  if (
    !(target instanceof HTMLTextAreaElement) ||
    target !== document.activeElement ||
    !target.matches(COMPOSER_SELECTOR) ||
    target.readOnly ||
    target.disabled
  ) {
    return null;
  }
  return target;
}

function applyEdit(input: TextArea, edit: TextEdit): boolean {
  const prevStart = input.selectionStart;
  const prevEnd = input.selectionEnd;
  const prevValue = input.value;
  const prevScrollTop = input.scrollTop;
  const prevScrollLeft = input.scrollLeft;
  const expected = prevValue.slice(0, edit.start) + edit.replacement + prevValue.slice(edit.end);

  // Use a single browser editing command so draft sync and one-step undo keep working.
  input.setSelectionRange(edit.start, edit.end);
  const ok = edit.replacement.length === 0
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

export function installListContinuation(): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};
  let applying = false;

  function onBeforeInput(event: BeforeInputEvent): void {
    // Paseo's send shortcut consumes the key before the browser inserts a line break.
    if (applying || !event.cancelable || event.defaultPrevented || event.isComposing) return;

    const isLineBreak = event.inputType === "insertLineBreak";
    const isSpace = event.inputType === "insertText" && event.data === " ";
    if (!isLineBreak && !isSpace) return;

    const input = activeComposer(event.target);
    if (!input) return;

    const edit = isLineBreak
      ? computeLineBreakEdit(input.value, input.selectionStart, input.selectionEnd)
      : computeSpaceIndentEdit(input.value, input.selectionStart, input.selectionEnd);
    if (!edit) return;

    applying = true;
    try {
      if (applyEdit(input, edit)) event.preventDefault();
    } finally {
      applying = false;
    }
  }

  document.addEventListener("beforeinput", onBeforeInput);
  return () => document.removeEventListener("beforeinput", onBeforeInput);
}
