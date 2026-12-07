export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
  readonly caret: number;
}

type OrderedKind =
  | "arabic"
  | "alpha-lower"
  | "alpha-upper"
  | "roman-lower"
  | "roman-upper";

interface RawOrderedItem {
  readonly ordered: true;
  readonly indent: string;
  readonly label: string;
  readonly marker: string;
  readonly spacing: string;
  readonly item: string;
  readonly prefixLength: number;
}

interface OrderedItem extends RawOrderedItem {
  readonly kind: OrderedKind;
  readonly value: number;
  readonly padWidth: number;
}

interface UnorderedItem {
  readonly ordered: false;
  readonly indent: string;
  readonly marker: string;
  readonly spacing: string;
  readonly item: string;
  readonly prefixLength: number;
}

type RawListItem = RawOrderedItem | UnorderedItem;
type ListItem = OrderedItem | UnorderedItem;

interface Patch {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface OrderedSequenceTarget {
  readonly indent: string;
  readonly kind: OrderedKind;
  readonly marker: string;
  readonly padWidth: number;
}

const MAX_LIST_NUMBER = 999_999_999;
const MAX_ROMAN_NUMBER = 3_999;
const MAX_ALPHA_NUMBER = 26;
const DEFAULT_INDENT = "    ";
const TAB_WIDTH = 4;

const ORDERED_ITEM =
  /^([ \t]*)([0-9]{1,9}|[A-Za-z]|[IVXLCDM]{2,15}|[ivxlcdm]{2,15})([.)、])([ \t]*)(.*)$/;
const ASCII_BULLET_ITEM = /^([ \t]*)([-*+])([ \t]+)(.*)$/;
const SYMBOL_BULLET_ITEM = /^([ \t]*)([·•・‧◦▪])([ \t]*)(.*)$/;
const THEMATIC_BREAK = /^ {0,3}([-*])(?:[ \t]*\1){2,}[ \t]*$/;
const CODE_FENCE = /^([ \t]*)(`{3,}|~{3,})([^\n]*)$/;

const ROMAN_VALUES = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
  [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
] as const;

function indentWidth(indent: string): number {
  let width = 0;
  for (let i = 0; i < indent.length; i++) {
    width = indent[i] === "\t" ? width + (TAB_WIDTH - (width % TAB_WIDTH)) : width + 1;
  }
  return width;
}

function leadingIndent(line: string): string {
  let i = 0;
  while (i < line.length && (line[i] === " " || line[i] === "\t")) i++;
  return line.slice(0, i);
}

function padWidthOf(label: string): number {
  return label.length > 1 && label.startsWith("0") ? label.length : 0;
}

function insideCodeFence(value: string, lineStart: number): boolean {
  let opening = "";
  let pos = 0;
  while (pos < lineStart) {
    const nextNewline = value.indexOf("\n", pos);
    const lineEnd = nextNewline === -1 || nextNewline > lineStart ? lineStart : nextNewline;
    const fence = CODE_FENCE.exec(value.slice(pos, lineEnd));
    if (fence) {
      const [, , marker, suffix] = fence;
      if (!opening) {
        if (marker[0] === "~" || !suffix.includes("`")) opening = marker;
      } else if (marker[0] === opening[0] && marker.length >= opening.length && !suffix.trim()) {
        opening = "";
      }
    }
    if (nextNewline === -1) break;
    pos = nextNewline + 1;
  }
  return opening !== "";
}

function formatRoman(number: number): string {
  let numeral = "";
  for (const [value, symbol] of ROMAN_VALUES) {
    numeral += symbol.repeat(Math.floor(number / value));
    number %= value;
  }
  return numeral;
}

function parseRoman(label: string): number | null {
  const uppercase = label.toUpperCase();
  let remainder = uppercase;
  let number = 0;
  for (const [value, symbol] of ROMAN_VALUES) {
    while (remainder.startsWith(symbol)) {
      number += value;
      remainder = remainder.slice(symbol.length);
    }
  }
  if (remainder || number < 1 || number > MAX_ROMAN_NUMBER) return null;
  return formatRoman(number) === uppercase ? number : null;
}

function parseRawListItem(line: string): RawListItem | null {
  const ordered = ORDERED_ITEM.exec(line);
  if (ordered) {
    const [, indent, label, marker, spacing, item] = ordered;
    if (item && !spacing && marker !== "、") return null;
    if (/^[A-Za-z]{2,}$/.test(label) && parseRoman(label) === null) return null;
    return {
      ordered: true,
      indent,
      label,
      marker,
      spacing,
      item,
      prefixLength: indent.length + label.length + marker.length + spacing.length,
    };
  }

  const asciiBullet = ASCII_BULLET_ITEM.exec(line);
  if (asciiBullet) {
    if (THEMATIC_BREAK.test(line)) return null;
    const [, indent, marker, spacing, item] = asciiBullet;
    return {
      ordered: false,
      indent,
      marker,
      spacing,
      item,
      prefixLength: indent.length + marker.length + spacing.length,
    };
  }

  const symbolBullet = SYMBOL_BULLET_ITEM.exec(line);
  if (symbolBullet) {
    const [, indent, marker, spacing, item] = symbolBullet;
    // Avoid treating repeated dots like "···" as a bullet list item.
    if (!spacing && item.startsWith(marker)) return null;
    return {
      ordered: false,
      indent,
      marker,
      spacing,
      item,
      prefixLength: indent.length + marker.length + spacing.length,
    };
  }

  return null;
}

function parseValueForKind(label: string, kind: OrderedKind): number | null {
  switch (kind) {
    case "arabic":
      return /^[0-9]{1,9}$/.test(label) ? Number(label) : null;
    case "alpha-lower":
      return /^[a-z]$/.test(label) ? label.charCodeAt(0) - 96 : null;
    case "alpha-upper":
      return /^[A-Z]$/.test(label) ? label.charCodeAt(0) - 64 : null;
    case "roman-lower":
      return /^[ivxlcdm]{1,15}$/.test(label) ? parseRoman(label) : null;
    case "roman-upper":
      return /^[IVXLCDM]{1,15}$/.test(label) ? parseRoman(label) : null;
  }
}

function formatLabel(value: number, kind: OrderedKind, padWidth: number): string | null {
  switch (kind) {
    case "arabic":
      if (value < 0 || value > MAX_LIST_NUMBER) return null;
      return padWidth > 0 ? String(value).padStart(padWidth, "0") : String(value);
    case "alpha-lower":
      if (value < 1 || value > MAX_ALPHA_NUMBER) return null;
      return String.fromCharCode(96 + value);
    case "alpha-upper":
      if (value < 1 || value > MAX_ALPHA_NUMBER) return null;
      return String.fromCharCode(64 + value);
    case "roman-lower":
      if (value < 1 || value > MAX_ROMAN_NUMBER) return null;
      return formatRoman(value).toLowerCase();
    case "roman-upper":
      if (value < 1 || value > MAX_ROMAN_NUMBER) return null;
      return formatRoman(value);
  }
}

function childOrderedKind(kind: OrderedKind): OrderedKind {
  switch (kind) {
    case "arabic":
      return "alpha-lower";
    case "alpha-lower":
      return "roman-lower";
    case "roman-lower":
      return "arabic";
    case "alpha-upper":
      return "arabic";
    case "roman-upper":
      return "alpha-upper";
  }
}

function scanPreviousLines(
  value: string,
  lineStart: number,
  isOuterFence: (fenceWidth: number) => boolean,
  visit: (lineStart: number, line: string, width: number) => boolean,
): void {
  let closingFence = "";
  let end = lineStart - 1;

  while (end > 0) {
    const start = value.lastIndexOf("\n", end - 1) + 1;
    const line = value.slice(start, end);
    end = start - 1;

    if (closingFence) {
      const fence = CODE_FENCE.exec(line);
      if (
        fence &&
        fence[2][0] === closingFence[0] &&
        fence[2].length <= closingFence.length &&
        (fence[2][0] === "~" || !fence[3].includes("`"))
      ) {
        closingFence = "";
      }
      continue;
    }

    if (!line.trim()) continue;

    const fence = CODE_FENCE.exec(line);
    if (fence && !fence[3].trim()) {
      if (isOuterFence(indentWidth(fence[1]))) return;
      closingFence = fence[2];
      continue;
    }

    if (!visit(start, line, indentWidth(leadingIndent(line)))) return;
  }
}

function findPreviousRawSibling(
  value: string,
  lineStart: number,
  targetIndent: string,
): { lineStart: number; raw: RawListItem } | null {
  const targetWidth = indentWidth(targetIndent);
  let found: { lineStart: number; raw: RawListItem } | null = null;

  scanPreviousLines(
    value,
    lineStart,
    (fenceWidth) => fenceWidth <= targetWidth,
    (start, line, width) => {
      if (width > targetWidth) return true;
      if (width === targetWidth) {
        const raw = parseRawListItem(line);
        if (raw && raw.indent === targetIndent) {
          found = { lineStart: start, raw };
        }
      }
      return false;
    },
  );

  return found;
}

function followsAlphabeticalItem(
  value: string,
  lineStart: number,
  indent: string,
  label: string,
  marker: string,
): boolean {
  const previous = findPreviousRawSibling(value, lineStart, indent);
  return previous !== null &&
    previous.raw.ordered &&
    previous.raw.marker === marker &&
    /^[A-Za-z]$/.test(previous.raw.label) &&
    previous.raw.label.charCodeAt(0) + 1 === label.charCodeAt(0);
}

function classifyListItem(value: string, lineStart: number, raw: RawListItem): ListItem | null {
  if (!raw.ordered) return raw;

  const { indent, label, marker } = raw;
  if (/^[0-9]{1,9}$/.test(label)) {
    return { ...raw, kind: "arabic", value: Number(label), padWidth: padWidthOf(label) };
  }

  const roman = parseRoman(label);
  const isLower = label === label.toLowerCase();
  if (label.length === 1) {
    const isAlphabetical =
      roman === null || followsAlphabeticalItem(value, lineStart, indent, label, marker);
    if (isAlphabetical) {
      const kind: OrderedKind = isLower ? "alpha-lower" : "alpha-upper";
      return { ...raw, kind, value: label.charCodeAt(0) - (isLower ? 96 : 64), padWidth: 0 };
    }
    return { ...raw, kind: isLower ? "roman-lower" : "roman-upper", value: roman, padWidth: 0 };
  }

  if (roman === null) return null;
  return { ...raw, kind: isLower ? "roman-lower" : "roman-upper", value: roman, padWidth: 0 };
}

function findParentItem(
  value: string,
  lineStart: number,
  currentIndent: string,
): { lineStart: number; item: ListItem } | null {
  const currentWidth = indentWidth(currentIndent);
  if (currentWidth === 0) return null;

  let found: { lineStart: number; item: ListItem } | null = null;
  scanPreviousLines(
    value,
    lineStart,
    (fenceWidth) => fenceWidth < currentWidth,
    (start, line, width) => {
      if (width >= currentWidth) return true;
      const raw = parseRawListItem(line);
      const item = raw ? classifyListItem(value, start, raw) : null;
      if (item) found = { lineStart: start, item };
      return false;
    },
  );

  return found;
}

function findTargetIndent(
  value: string,
  lineStart: number,
  lineEnd: number,
  currentIndent: string,
): string {
  const currentWidth = indentWidth(currentIndent);

  // Match the shallowest existing child list under the preceding sibling so Tab stays aligned.
  let shallowestIndent: string | null = null;
  let shallowestWidth = Infinity;
  scanPreviousLines(
    value,
    lineStart,
    (fenceWidth) => fenceWidth <= currentWidth,
    (_start, line, width) => {
      if (width <= currentWidth) return false;
      const raw = parseRawListItem(line);
      if (raw && width < shallowestWidth) {
        shallowestWidth = width;
        shallowestIndent = raw.indent;
      }
      return true;
    },
  );

  if (shallowestIndent !== null) return shallowestIndent;

  // When inserting above an existing sublist, adopt its indentation width.
  let pos = lineEnd < value.length ? lineEnd + 1 : value.length;
  while (pos < value.length) {
    const nextNewline = value.indexOf("\n", pos);
    const nextEnd = nextNewline === -1 ? value.length : nextNewline;
    const line = value.slice(pos, nextEnd);
    pos = nextNewline === -1 ? value.length : nextNewline + 1;
    if (!line.trim()) continue;

    if (CODE_FENCE.test(line)) break;
    const raw = parseRawListItem(line);
    if (raw && indentWidth(raw.indent) > currentWidth) return raw.indent;
    break;
  }

  const parent = findParentItem(value, lineStart, currentIndent);
  if (parent && currentIndent.startsWith(parent.item.indent)) {
    const step = currentIndent.slice(parent.item.indent.length);
    // Only reuse the gap as one indent stop when it looks like a single level (not multi-Tab).
    if (step === "\t" || /^ {1,4}$/.test(step)) {
      return currentIndent + step;
    }
  }

  if (currentIndent.endsWith("\t")) return currentIndent + "\t";
  return currentIndent + DEFAULT_INDENT;
}

function collectRenumberPatches(
  value: string,
  scanFrom: number,
  target: OrderedSequenceTarget,
  firstExpected: number,
  delta: 1 | -1,
): Patch[] {
  const patches: Patch[] = [];
  const targetWidth = indentWidth(target.indent);
  let expected = firstExpected;
  let openingFence = "";
  let pos = scanFrom;

  while (pos < value.length) {
    const nextNewline = value.indexOf("\n", pos);
    const lineEnd = nextNewline === -1 ? value.length : nextNewline;
    const line = value.slice(pos, lineEnd);
    const lineStart = pos;
    pos = nextNewline === -1 ? value.length : nextNewline + 1;

    if (openingFence) {
      const fence = CODE_FENCE.exec(line);
      if (
        fence &&
        fence[2][0] === openingFence[0] &&
        fence[2].length >= openingFence.length &&
        !fence[3].trim()
      ) {
        openingFence = "";
      }
      continue;
    }

    if (!line.trim()) continue;

    const fence = CODE_FENCE.exec(line);
    if (fence) {
      if (indentWidth(fence[1]) <= targetWidth) break;
      if (fence[2][0] === "~" || !fence[3].includes("`")) {
        openingFence = fence[2];
      }
      continue;
    }

    const width = indentWidth(leadingIndent(line));
    if (width > targetWidth) continue;
    if (width < targetWidth) break;

    const raw = parseRawListItem(line);
    if (!raw || !raw.ordered || raw.indent !== target.indent || raw.marker !== target.marker) {
      break;
    }

    const currentValue = parseValueForKind(raw.label, target.kind);
    if (currentValue !== expected) break;

    const nextValue = currentValue + delta;
    const padWidth = Math.max(target.padWidth, padWidthOf(raw.label));
    const replacement = formatLabel(nextValue, target.kind, padWidth);
    if (replacement === null) break;

    const labelStart = lineStart + raw.indent.length;
    patches.push({
      start: labelStart,
      end: labelStart + raw.label.length,
      text: replacement,
    });
    expected += 1;
  }

  return patches;
}

function buildSingleEdit(value: string, patches: readonly Patch[], caret: number): TextEdit | null {
  const effective = patches
    .filter((patch) => value.slice(patch.start, patch.end) !== patch.text)
    .sort((a, b) => a.start - b.start);
  if (effective.length === 0) return null;

  const start = effective[0].start;
  const end = effective[effective.length - 1].end;
  let replacement = "";
  let cursor = start;
  for (const patch of effective) {
    if (patch.start < cursor) return null;
    replacement += value.slice(cursor, patch.start) + patch.text;
    cursor = patch.end;
  }
  return { start, end, replacement, caret };
}

function lineBounds(value: string, caret: number): { lineStart: number; lineEnd: number } {
  const lineStart = caret === 0 ? 0 : value.lastIndexOf("\n", caret - 1) + 1;
  const nextNewline = value.indexOf("\n", caret);
  const lineEnd = nextNewline === -1 ? value.length : nextNewline;
  return { lineStart, lineEnd };
}

function nextPrefixForItem(item: ListItem): {
  prefix: string;
  orderedTarget?: { target: OrderedSequenceTarget; value: number };
} | null {
  if (!item.ordered) {
    return { prefix: `${item.indent}${item.marker}${item.spacing}` };
  }

  const nextValue = item.value + 1;
  const nextLabel = formatLabel(nextValue, item.kind, item.padWidth);
  if (nextLabel === null) return null;
  return {
    prefix: `${item.indent}${nextLabel}${item.marker}${item.spacing}`,
    orderedTarget: {
      target: {
        indent: item.indent,
        kind: item.kind,
        marker: item.marker,
        padWidth: item.padWidth,
      },
      value: nextValue,
    },
  };
}

export function computeLineBreakEdit(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): TextEdit | null {
  if (selectionStart !== selectionEnd) return null;
  const caret = selectionStart;
  if (caret < value.length && value[caret] !== "\n") return null;

  const lineStart = caret === 0 ? 0 : value.lastIndexOf("\n", caret - 1) + 1;
  const raw = parseRawListItem(value.slice(lineStart, caret));
  if (!raw || insideCodeFence(value, lineStart)) return null;

  const current = classifyListItem(value, lineStart, raw);
  if (!current) return null;

  const scanFrom = caret < value.length ? caret + 1 : value.length;

  if (!current.item.trim()) {
    const patches: Patch[] = [];
    if (current.ordered) {
      patches.push(
        ...collectRenumberPatches(
          value,
          scanFrom,
          {
            indent: current.indent,
            kind: current.kind,
            marker: current.marker,
            padWidth: current.padWidth,
          },
          current.value + 1,
          -1,
        ),
      );
    }

    // On an empty nested item, step back to the parent level before exiting the list.
    const parent = findParentItem(value, lineStart, current.indent);
    const parentNext = parent ? nextPrefixForItem(parent.item) : null;
    if (parentNext) {
      patches.push({ start: lineStart, end: caret, text: parentNext.prefix });
      if (parentNext.orderedTarget) {
        patches.push(
          ...collectRenumberPatches(
            value,
            scanFrom,
            parentNext.orderedTarget.target,
            parentNext.orderedTarget.value,
            1,
          ),
        );
      }
      return buildSingleEdit(value, patches, lineStart + parentNext.prefix.length);
    }

    patches.push({ start: lineStart, end: caret, text: "" });
    return buildSingleEdit(value, patches, lineStart);
  }

  const next = nextPrefixForItem(current);
  if (!next) return null;

  const inserted = `\n${next.prefix}`;
  const patches: Patch[] = [{ start: caret, end: caret, text: inserted }];
  if (next.orderedTarget) {
    patches.push(
      ...collectRenumberPatches(
        value,
        scanFrom,
        next.orderedTarget.target,
        next.orderedTarget.value,
        1,
      ),
    );
  }
  return buildSingleEdit(value, patches, caret + inserted.length);
}

function findPrecedingListItem(
  value: string,
  lineStart: number,
  currentIndent: string,
): RawListItem | null {
  const currentWidth = indentWidth(currentIndent);
  let found: RawListItem | null = null;
  scanPreviousLines(
    value,
    lineStart,
    (fenceWidth) => fenceWidth <= currentWidth,
    (_start, line, width) => {
      if (width > currentWidth) return true;
      found = parseRawListItem(line);
      return false;
    },
  );
  return found;
}

function allowsEmptySpacing(item: RawListItem): boolean {
  return item.ordered ? item.marker === "、" : !/^[-*+]$/.test(item.marker);
}

export function computeSpaceIndentEdit(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): TextEdit | null {
  if (selectionStart !== selectionEnd) return null;
  const caret = selectionStart;
  const { lineStart, lineEnd } = lineBounds(value, caret);
  const raw = parseRawListItem(value.slice(lineStart, lineEnd));
  if (!raw || insideCodeFence(value, lineStart)) return null;

  const offsetInLine = caret - lineStart;
  const atLineStart = offsetInLine <= raw.indent.length;
  const afterPrefix = offsetInLine === raw.prefixLength;
  if (!atLineStart && !afterPrefix) return null;

  // Require an adjacent sibling or parent list item so accidental leading spaces on a first item stay literal.
  const preceding = findPrecedingListItem(value, lineStart, raw.indent);
  if (!preceding) return null;

  if (afterPrefix && !raw.spacing) {
    // Allow Space to indent empty no-space styles (e.g. "2、" or "·") only when the list omits spacing.
    if (raw.item !== "" || !allowsEmptySpacing(raw) || preceding.spacing !== "") {
      return null;
    }
  }

  const current = classifyListItem(value, lineStart, raw);
  if (!current) return null;

  const targetIndent = findTargetIndent(value, lineStart, lineEnd, current.indent);
  const scanFrom = lineEnd < value.length ? lineEnd + 1 : value.length;

  let newPrefix: string;
  const patches: Patch[] = [];

  if (!current.ordered) {
    newPrefix = `${targetIndent}${current.marker}${current.spacing}`;
  } else {
    const prevSibling = findPreviousRawSibling(value, lineStart, targetIndent);
    const prevClassified = prevSibling
      ? classifyListItem(value, prevSibling.lineStart, prevSibling.raw)
      : null;

    let newTarget: OrderedSequenceTarget;
    let newValue: number;
    let newSpacing: string;

    if (prevClassified && prevClassified.ordered) {
      newValue = prevClassified.value + 1;
      newTarget = {
        indent: targetIndent,
        kind: prevClassified.kind,
        marker: prevClassified.marker,
        padWidth: prevClassified.padWidth,
      };
      newSpacing = prevClassified.spacing;
    } else {
      newValue = 1;
      newTarget = {
        indent: targetIndent,
        kind: childOrderedKind(current.kind),
        marker: current.marker,
        padWidth: 0,
      };
      newSpacing = current.spacing;
    }

    const newLabel = formatLabel(newValue, newTarget.kind, newTarget.padWidth);
    if (newLabel === null) return null;
    if (current.item && !newSpacing && newTarget.marker !== "、") {
      newSpacing = " ";
    }
    newPrefix = `${targetIndent}${newLabel}${newTarget.marker}${newSpacing}`;

    patches.push(
      ...collectRenumberPatches(value, scanFrom, newTarget, newValue, 1),
      ...collectRenumberPatches(
        value,
        scanFrom,
        {
          indent: current.indent,
          kind: current.kind,
          marker: current.marker,
          padWidth: current.padWidth,
        },
        current.value + 1,
        -1,
      ),
    );
  }

  patches.push({
    start: lineStart,
    end: lineStart + current.prefixLength,
    text: newPrefix,
  });

  // Keep caret before the marker when indenting from line start so repeated Space steps further.
  const newCaret = atLineStart
    ? lineStart + targetIndent.length
    : lineStart + newPrefix.length;

  return buildSingleEdit(value, patches, newCaret);
}
