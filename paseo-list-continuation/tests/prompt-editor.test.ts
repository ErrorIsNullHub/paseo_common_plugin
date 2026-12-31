import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeLineBreakEdit, computeSpaceIndentEdit } from "../client/list.ts";
import {
  isNewlineEnterKey,
  readPromptEditorSnapshot,
  readPromptEditorText,
  resolvePromptEditorOffset,
  type DomElementLike,
  type DomNodeLike,
  type DomSelectionLike,
} from "../client/prompt-editor.ts";

class FakeNode implements DomNodeLike {
  readonly nodeType: number;
  readonly nodeValue: string | null;
  parentElement: FakeElement | null = null;
  readonly childNodes: FakeNode[] = [];

  constructor(nodeType: number, nodeValue: string | null = null) {
    this.nodeType = nodeType;
    this.nodeValue = nodeValue;
  }
}

class FakeElement extends FakeNode implements DomElementLike {
  readonly tagName: string;
  private readonly attrs: Map<string, string>;

  constructor(tagName: string, attrs: Record<string, string> = {}, children: FakeNode[] = []) {
    super(1, null);
    this.tagName = tagName.toUpperCase();
    this.attrs = new Map(Object.entries(attrs));
    for (const child of children) {
      child.parentElement = this;
      this.childNodes.push(child);
    }
  }

  get children(): DomElementLike[] {
    return this.childNodes.filter((n): n is FakeElement => n.nodeType === 1);
  }

  matches(): boolean {
    return false;
  }

  closest(): DomElementLike | null {
    return null;
  }

  contains(node: DomNodeLike | null): boolean {
    let cur: DomNodeLike | null = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  getClientRects(): ArrayLike<unknown> {
    return [{}];
  }
}

const text = (value: string) => new FakeNode(3, value);
const el = (tag: string, attrs: Record<string, string> = {}, children: FakeNode[] = []) =>
  new FakeElement(tag, attrs, children);

function sel(
  startContainer: DomNodeLike,
  startOffset: number,
  endContainer: DomNodeLike = startContainer,
  endOffset: number = startOffset,
): DomSelectionLike {
  return {
    rangeCount: 1,
    getRangeAt: () => ({
      startContainer,
      startOffset,
      endContainer,
      endOffset,
      setStart() {},
      setEnd() {},
      collapse() {},
    }),
    removeAllRanges() {},
    addRange() {},
  };
}

describe("PromptEditor DOM snapshot and offset resolution", () => {
  it("treats data-empty editor as empty text with zeroed caret", () => {
    const trailingBr = el("br", { class: "ProseMirror-trailingBreak" });
    const p = el("p", {}, [trailingBr]);
    const editor = el("div", { "data-prompt-editor": "", "data-empty": "" }, [p]);

    assert.equal(readPromptEditorText(editor), "");
    assert.deepEqual(readPromptEditorSnapshot(editor, sel(p, 0)), {
      value: "",
      start: 0,
      end: 0,
    });
  });

  it("maps multi-paragraph text, empty middle lines, and token pills accurately", () => {
    const t1 = text("1. check ");
    const tok = el("span", { "data-token-source": "@src/app.ts", contenteditable: "false" }, [
      text("app.ts"),
    ]);
    const p1 = el("p", {}, [t1, tok]);
    const p2 = el("p", {}, [el("br", { class: "ProseMirror-trailingBreak" })]);
    const t3 = text("2. ");
    const p3 = el("p", {}, [t3]);
    const editor = el("div", { "data-prompt-editor": "" }, [p1, p2, p3]);

    const expected = "1. check @src/app.ts\n\n2. ";
    assert.equal(readPromptEditorText(editor), expected);

    // Caret at end of line 3 ("2. ")
    const snap = readPromptEditorSnapshot(editor, sel(t3, 3));
    assert.deepEqual(snap, { value: expected, start: expected.length, end: expected.length });

    // Space indent at end of "2. " produces nested "    a. "
    const spaceEdit = computeSpaceIndentEdit(snap!.value, snap!.start, snap!.end);
    assert.ok(spaceEdit);
    assert.equal(
      snap!.value.slice(0, spaceEdit.start) + spaceEdit.replacement + snap!.value.slice(spaceEdit.end),
      "1. check @src/app.ts\n\n    a. ",
    );

    // Caret on empty middle paragraph (p2, 0) maps to offset 21 (right after first \n)
    const midSnap = readPromptEditorSnapshot(editor, sel(p2, 0));
    assert.deepEqual(midSnap, { value: expected, start: 21, end: 21 });

    // Caret after token pill expressed as (p1, 2) maps to offset 20
    const afterTok = readPromptEditorSnapshot(editor, sel(p1, 2));
    assert.deepEqual(afterTok, { value: expected, start: 20, end: 20 });

    // Enter after token pill continues list with "2. " and renumbers existing "2. " -> "3. "
    const enterEdit = computeLineBreakEdit(afterTok!.value, afterTok!.start, afterTok!.end);
    assert.ok(enterEdit);
    assert.equal(
      afterTok!.value.slice(0, enterEdit.start) +
        enterEdit.replacement +
        afterTok!.value.slice(enterEdit.end),
      "1. check @src/app.ts\n2. \n\n3. ",
    );
  });

  it("resolves plain-text offsets back to DOM boundaries across paragraphs and tokens", () => {
    const t1 = text("1. first");
    const p1 = el("p", {}, [t1]);
    const t2 = text("2. ");
    const p2 = el("p", {}, [t2]);
    const editor = el("div", { "data-prompt-editor": "" }, [p1, p2]);

    assert.deepEqual(resolvePromptEditorOffset(editor, 0), { node: t1, offset: 0 });
    assert.deepEqual(resolvePromptEditorOffset(editor, 8), { node: t1, offset: 8 });
    assert.deepEqual(resolvePromptEditorOffset(editor, 9), { node: t2, offset: 0 });
    assert.deepEqual(resolvePromptEditorOffset(editor, 12), { node: t2, offset: 3 });
  });

  it("respects Paseo sendShortcut for Enter vs Shift+Enter", () => {
    const base = { key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false };
    assert.equal(isNewlineEnterKey(base, "enter"), false);
    assert.equal(isNewlineEnterKey({ ...base, shiftKey: true }, "enter"), true);
    assert.equal(isNewlineEnterKey(base, "mod-enter"), true);
    assert.equal(isNewlineEnterKey({ ...base, metaKey: true }, "mod-enter"), false);
    assert.equal(isNewlineEnterKey({ ...base, ctrlKey: true }, "mod-enter"), false);
    assert.equal(isNewlineEnterKey({ ...base, shiftKey: true, isComposing: true }, "enter"), false);
  });
});
