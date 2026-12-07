import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeLineBreakEdit, computeSpaceIndentEdit, type TextEdit } from "../client/list.ts";

/** Parses a fixture with `|` marking a collapsed caret. */
function parseFixture(fixture: string): { value: string; start: number; end: number } {
  const caret = fixture.indexOf("|");
  if (caret !== -1) {
    assert.equal(fixture.indexOf("|", caret + 1), -1, "Fixture must contain only one |");
    return {
      value: fixture.slice(0, caret) + fixture.slice(caret + 1),
      start: caret,
      end: caret,
    };
  }
  throw new Error("Fixture must include caret marker |");
}

function renderEdit(value: string, edit: TextEdit): string {
  const next = value.slice(0, edit.start) + edit.replacement + value.slice(edit.end);
  return next.slice(0, edit.caret) + "|" + next.slice(edit.caret);
}

function pressEnter(fixture: string): string | null {
  const { value, start, end } = parseFixture(fixture);
  const edit = computeLineBreakEdit(value, start, end);
  return edit ? renderEdit(value, edit) : null;
}

function pressSpace(fixture: string): string | null {
  const { value, start, end } = parseFixture(fixture);
  const edit = computeSpaceIndentEdit(value, start, end);
  return edit ? renderEdit(value, edit) : null;
}

describe("ordered list continuation and renumbering", () => {
  it("appends next number at the end of a list", () => {
    assert.equal(pressEnter("1. first|"), "1. first\n2. |");
    assert.equal(pressEnter("1) first|"), "1) first\n2) |");
    assert.equal(pressEnter("1、第一项|"), "1、第一项\n2、|");
  });

  it("renumbers subsequent sibling items when inserting in the middle", () => {
    assert.equal(
      pressEnter("1. 一\n2. 二|\n3. 三\n4. 四"),
      "1. 一\n2. 二\n3. |\n4. 三\n5. 四",
    );
  });

  it("inserts at item 1 and cascades across single-to-double digits", () => {
    assert.equal(
      pressEnter("8. a\n9. b|\n10. c\n11. d"),
      "8. a\n9. b\n10. |\n11. c\n12. d",
    );
  });

  it("decrements subsequent siblings when deleting an empty item", () => {
    assert.equal(
      pressEnter("1. 一\n2. 二\n3. |\n4. 三\n5. 四"),
      "1. 一\n2. 二\n|\n3. 三\n4. 四",
    );
  });

  it("preserves individual sibling spacing when renumbering", () => {
    assert.equal(
      pressEnter("1. one\n2. two|\n3.  three\n4.\tfour"),
      "1. one\n2. two\n3. |\n4.  three\n5.\tfour",
    );
  });

  it("does not renumber past a gap when filling a missing number", () => {
    assert.equal(
      pressEnter("1. one\n2. two|\n4. four\n5. five"),
      "1. one\n2. two\n3. |\n4. four\n5. five",
    );
  });

  it("does not renumber a separate list restarting at 1 after a blank line", () => {
    assert.equal(
      pressEnter("1. one\n2. two|\n\n1. other\n2. other two"),
      "1. one\n2. two\n3. |\n\n1. other\n2. other two",
    );
  });

  it("renumbers a loose list separated by blank lines and stops at a new list", () => {
    assert.equal(
      pressEnter("1. one\n2. two|\n\n3. three\n\n4. four\n\n1. next"),
      "1. one\n2. two\n3. |\n\n4. three\n\n5. four\n\n1. next",
    );
  });

  it("stops renumbering at non-list paragraphs or different markers", () => {
    assert.equal(
      pressEnter("1. one\n2. two|\nplain text\n3. three"),
      "1. one\n2. two\n3. |\nplain text\n3. three",
    );
    assert.equal(
      pressEnter("1. one\n2. two|\n3) three\n4. four"),
      "1. one\n2. two\n3. |\n3) three\n4. four",
    );
  });

  it("skips nested sublists and indented code fences while renumbering siblings", () => {
    assert.equal(
      pressEnter(
        "1. A\n2. B|\n    a. sub1\n    ```\n3. inside fence\n    ```\n3. C\n    a. sub2\n4. D",
      ),
      "1. A\n2. B\n3. |\n    a. sub1\n    ```\n3. inside fence\n    ```\n4. C\n    a. sub2\n5. D",
    );
  });

  it("stops renumbering nested sublists at parent boundary", () => {
    assert.equal(
      pressEnter("1. A\n    a. s1|\n    b. s2\n2. B\n    a. s3\n    b. s4"),
      "1. A\n    a. s1\n    b. |\n    c. s2\n2. B\n    a. s3\n    b. s4",
    );
  });

  it("keeps alphabetical c/d/i classification instead of treating them as roman numerals", () => {
    assert.equal(
      pressEnter("a. one\nb. two|\nc. three\nd. four"),
      "a. one\nb. two\nc. |\nd. three\ne. four",
    );
    assert.equal(
      pressEnter("h. eight\ni. nine|\nj. ten"),
      "h. eight\ni. nine\nj. |\nk. ten",
    );
    assert.equal(pressEnter("i. standalone|"), "i. standalone\nii. |");
  });

  it("renumbers roman numeral lists including single-letter v", () => {
    assert.equal(
      pressEnter("iii. 3\niv. 4|\nv. 5\nvi. 6"),
      "iii. 3\niv. 4\nv. |\nvi. 5\nvii. 6",
    );
  });

  it("handles zero-padding without padding non-padded lists on decrement", () => {
    assert.equal(
      pressEnter("08. a\n09. |\n10. b\n11. c"),
      "08. a\n|\n09. b\n10. c",
    );
    assert.equal(
      pressEnter("8. a\n9. |\n10. b\n11. c"),
      "8. a\n|\n9. b\n10. c",
    );
  });

  it("stops safely at upper bounds", () => {
    assert.equal(pressEnter("z. last|"), null);
    assert.equal(pressEnter("x. 1\ny. 2|\nz. 3"), "x. 1\ny. 2\nz. |\nz. 3");
    assert.equal(pressEnter("MMMCMXCIX. max|"), null);
    assert.equal(pressEnter("999999999. max|"), null);
  });

  it("does not trigger mid-line, with a selection, or inside code fences", () => {
    assert.equal(pressEnter("1. ab|cd"), null);
    assert.equal(computeLineBreakEdit("1. abcd", 3, 5), null);
    assert.equal(pressEnter("```\n1. inside|\n```"), null);
    assert.equal(pressEnter("1. A\n    ```\n    a. inside|\n    ```"), null);
  });
});

describe("Space indentation and hierarchy", () => {
  it("turns empty 2. into indented a. on Space", () => {
    assert.equal(pressSpace("1. 标题一\n2. |"), "1. 标题一\n    a. |");
  });

  it("cycles 1. -> a. -> i. -> 1. and I. -> A. -> 1. across repeated Spaces", () => {
    const step1 = pressSpace("1. 一\n2. |");
    assert.equal(step1, "1. 一\n    a. |");
    const step2 = pressSpace(step1!);
    assert.equal(step2, "1. 一\n        i. |");
    const step3 = pressSpace(step2!);
    assert.equal(step3, "1. 一\n            1. |");

    const upper1 = pressSpace("I. One\nII. |");
    assert.equal(upper1, "I. One\n    A. |");
    const upper2 = pressSpace(upper1!);
    assert.equal(upper2, "I. One\n        1. |");
  });

  it("renumbers subsequent parent siblings when indenting a non-empty item at start or after prefix", () => {
    assert.equal(
      pressSpace("1. 一\n|2. 二\n3. 三\n4. 四"),
      "1. 一\n    |a. 二\n2. 三\n3. 四",
    );
    assert.equal(
      pressSpace("1. 一\n2. |二\n3. 三\n4. 四"),
      "1. 一\n    a. |二\n2. 三\n3. 四",
    );
    assert.equal(
      pressSpace("1. 一\n    |a. 二\n2. 三"),
      "1. 一\n        |i. 二\n2. 三",
    );
  });

  it("supports insert-then-Space flow cleanly restoring outer numbering", () => {
    const afterEnter = pressEnter("1. 一\n2. 二|\n3. 三\n4. 四");
    assert.equal(afterEnter, "1. 一\n2. 二\n3. |\n4. 三\n5. 四");
    const afterSpace = pressSpace(afterEnter!);
    assert.equal(afterSpace, "1. 一\n2. 二\n    a. |\n3. 三\n4. 四");
  });

  it("continues existing child numbering and matches existing shallowest indent width", () => {
    assert.equal(
      pressSpace("1. A\n  a. s1\n  b. s2\n    i. deep\n2. |s3\n3. B"),
      "1. A\n  a. s1\n  b. s2\n    i. deep\n  c. |s3\n2. B",
    );
  });

  it("inserts above an existing sublist, adopts its indent, and shifts both levels", () => {
    assert.equal(
      pressSpace("1. A\n2. |\n  a. s1\n  b. s2\n3. B\n4. C"),
      "1. A\n  a. |\n  b. s1\n  c. s2\n2. B\n3. C",
    );
  });

  it("does not intercept Space inside or at the end of item text or inside the marker", () => {
    assert.equal(pressSpace("1. A\n2.| hello"), null);
    assert.equal(pressSpace("1. A\n2. he|llo"), null);
    assert.equal(pressSpace("1. A\n2. hello|"), null);
    assert.equal(pressSpace("1. A\n2.|"), null);
    assert.equal(pressSpace("1.|"), null);
  });

  it("requires an adjacent preceding list item before indenting", () => {
    assert.equal(pressSpace("1. |"), null);
    assert.equal(pressSpace("|1. first"), null);
    assert.equal(pressSpace("· |"), null);
    assert.equal(pressSpace("1. A\nplain text\n2. |"), null);
    assert.equal(pressSpace("1. A\n```\ncode\n```\n2. |"), null);
    assert.equal(pressSpace("1. A\n\n2. |"), "1. A\n\n    a. |");
  });

  it("handles no-space Chinese dunhao and symbol bullet styles without breaking manual typing", () => {
    const dunhao1 = pressSpace("1、一\n2、|");
    assert.equal(dunhao1, "1、一\n    a、|");
    assert.equal(pressSpace(dunhao1!), "1、一\n        i、|");
    assert.equal(pressSpace("1、|"), null);
    assert.equal(pressSpace("1、 一\n2、|"), null);
    assert.equal(pressSpace("1、一\n2、|二"), null);
    assert.equal(pressSpace("1、一\n|2、二"), "1、一\n    |a、二");
    assert.equal(pressSpace("1) one\n2) |two"), "1) one\n    a) |two");
    assert.equal(pressSpace("1. one\n    a.\n2. |two"), "1. one\n    a.\n    b. |two");

    const dot1 = pressSpace("·一\n·|");
    assert.equal(dot1, "·一\n    ·|");
    assert.equal(pressSpace(dot1!), "·一\n        ·|");
    assert.equal(pressSpace("· 一\n·|"), null);
  });

  it("preserves tab indentation or parent's custom indent step", () => {
    assert.equal(pressSpace("1. A\n  a. s1\n  b. |"), "1. A\n  a. s1\n    i. |");
    assert.equal(pressSpace("1. A\n\ta. s1\n\tb. |"), "1. A\n\ta. s1\n\t\ti. |");
    assert.equal(pressSpace("1. A\n\t\ti. |"), "1. A\n\t\t\t1. |");
  });

  it("outdents empty nested items on Enter back to parent, then exits on next Enter", () => {
    const step1 = pressEnter("1. A\n    a. s1\n        i. d1\n        ii. |\n2. B");
    assert.equal(step1, "1. A\n    a. s1\n        i. d1\n    b. |\n2. B");
    const step2 = pressEnter(step1!);
    assert.equal(step2, "1. A\n    a. s1\n        i. d1\n2. |\n3. B");
    const step3 = pressEnter(step2!);
    assert.equal(step3, "1. A\n    a. s1\n        i. d1\n|\n2. B");
  });

  it("falls back to clearing empty nested item when parent is at max label", () => {
    assert.equal(pressEnter("z. last\n    i. |"), "z. last\n|");
  });

  it("ignores Space on non-list lines, with selection, inside code fences, or on overflow", () => {
    assert.equal(pressSpace("plain line|"), null);
    assert.equal(computeSpaceIndentEdit("1. A\n2. B", 5, 7), null);
    assert.equal(pressSpace("```\n1. A\n2. |\n```"), null);
    assert.equal(pressSpace("1. A\n    z. last\n2. |extra"), null);
  });
});

describe("unordered bullet lists", () => {
  it("continues middle dot and other unicode bullets with or without spacing", () => {
    assert.equal(pressEnter("· 第一项|"), "· 第一项\n· |");
    assert.equal(pressEnter("·第一项|"), "·第一项\n·|");
    assert.equal(pressEnter("• bullet|"), "• bullet\n• |");
    assert.equal(pressEnter("・ cjk dot|"), "・ cjk dot\n・ |");
    assert.equal(pressEnter("‧ trad dot|"), "‧ trad dot\n‧ |");
    assert.equal(pressEnter("◦ hollow|"), "◦ hollow\n◦ |");
    assert.equal(pressEnter("▪ square|"), "▪ square\n▪ |");
  });

  it("continues ASCII markdown bullets when followed by whitespace", () => {
    assert.equal(pressEnter("- first|"), "- first\n- |");
    assert.equal(pressEnter("* first|"), "* first\n* |");
    assert.equal(pressEnter("+ first|"), "+ first\n+ |");
  });

  it("does not trigger on repeated dots, horizontal rules, or inline operators", () => {
    assert.equal(pressEnter("···|"), null);
    assert.equal(pressEnter("···无语|"), null);
    assert.equal(pressEnter("•••|"), null);
    assert.equal(pressEnter("-|"), null);
    assert.equal(pressEnter("---|"), null);
    assert.equal(pressEnter("- - -|"), null);
    assert.equal(pressEnter("* * *|"), null);
    assert.equal(pressEnter("-100|"), null);
    assert.equal(pressEnter("+1|"), null);
    assert.equal(pressEnter("*bold*|"), null);
  });

  it("indents with Space, outdents to parent on Enter, and clears empty bullet items", () => {
    const indented = pressSpace("· 一级\n· |");
    assert.equal(indented, "· 一级\n    · |");
    const outdented = pressEnter(indented!);
    assert.equal(outdented, "· 一级\n· |");
    const exited = pressEnter(outdented!);
    assert.equal(exited, "· 一级\n|");
    assert.equal(pressEnter("·|"), "|");
    assert.equal(pressSpace("· 一级\n· tzt|"), null);
    assert.equal(pressSpace("· 一级\n|· tzt"), "· 一级\n    |· tzt");
  });

  it("handles mixed ordered parent and unordered child outdent", () => {
    assert.equal(
      pressEnter("1. 标题\n    · 子项\n    · |\n2. 下一条"),
      "1. 标题\n    · 子项\n2. |\n3. 下一条",
    );
    assert.equal(
      pressEnter("· 标题\n    1. 子项\n    2. |"),
      "· 标题\n    1. 子项\n· |",
    );
  });
});
