import {
  parseCommandAriaLabel,
  translateCommandDescription,
  type ParsedCommandAriaLabel,
} from "./dictionary.ts";

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const ROW_SELECTOR = '[aria-label^="/"]';

export interface NodeLike {
  readonly nodeType: number;
  readonly isConnected: boolean;
  readonly parentElement: ElementLike | null;
  readonly childNodes: ArrayLike<NodeLike>;
  textContent: string | null;
}

export interface TextNodeLike extends NodeLike {
  data: string;
}

export interface ElementLike extends NodeLike {
  readonly children: ArrayLike<ElementLike>;
  readonly childElementCount: number;
  getAttribute(name: string): string | null;
  matches(selector: string): boolean;
  closest(selector: string): ElementLike | null;
  querySelector(selector: string): ElementLike | null;
  querySelectorAll(selector: string): ArrayLike<ElementLike>;
}

export interface MutationRecordLike {
  readonly type: string;
  readonly target: NodeLike;
  readonly addedNodes: ArrayLike<NodeLike>;
  readonly removedNodes: ArrayLike<NodeLike>;
}

export interface ObserverOptionsLike {
  childList?: boolean;
  subtree?: boolean;
  attributes?: boolean;
  attributeFilter?: string[];
  characterData?: boolean;
}

export interface ObserverLike {
  observe(target: NodeLike, options: ObserverOptionsLike): void;
  disconnect(): void;
}

export type ObserverConstructorLike = new (
  callback: (records: readonly MutationRecordLike[]) => void,
) => ObserverLike;

interface TranslationRecord {
  readonly original: string;
  readonly translated: string;
}

interface InspectedRow {
  readonly parsed: ParsedCommandAriaLabel;
  readonly descEl: ElementLike;
  readonly tag: string | null;
}

function isElement(node: NodeLike | null): node is ElementLike {
  return node !== null && node.nodeType === ELEMENT_NODE;
}

function findFirstTextNode(element: ElementLike): TextNodeLike | null {
  for (let index = 0; index < element.childNodes.length; index += 1) {
    const child = element.childNodes[index];
    if (child && child.nodeType === TEXT_NODE) {
      return child as TextNodeLike;
    }
  }
  return null;
}

/**
 * Matches Paseo's AutocompleteRow DOM structure:
 *   Pressable[aria-label="/cmd, description"]
 *     [0] View > svg (icon)
 *     [1] HighlightedText ("/cmd")
 *     [2?] Text (argumentHint)
 *     [2|3] Text (description, leaf text node)
 *     [last?] StatusBadge (View > Text, childElementCount > 0)
 */
export function inspectCommandRow(row: ElementLike): InspectedRow | null {
  const parsed = parseCommandAriaLabel(row.getAttribute("aria-label"));
  if (!parsed) return null;

  const { children } = row;
  if (children.length < 3 || children.length > 5) return null;

  const iconEl = children[0];
  const labelEl = children[1];
  if (!iconEl || !labelEl) return null;
  if (!iconEl.querySelector("svg")) return null;
  if ((labelEl.textContent ?? "").trim() !== parsed.label) return null;

  const last = children[children.length - 1];
  if (!last) return null;

  let descEl: ElementLike | undefined;
  let tag: string | null;

  if (last.childElementCount > 0) {
    if (children.length < 4) return null;
    tag = (last.textContent ?? "").trim() || null;
    descEl = children[children.length - 2];
  } else {
    tag = null;
    descEl = last;
  }

  if (!descEl || descEl.childElementCount > 0) return null;
  return { parsed, descEl, tag };
}

export function createRowTranslator(
  root: ElementLike,
  ObserverCtor: ObserverConstructorLike,
): () => void {
  const translatedRecords = new WeakMap<ElementLike, TranslationRecord>();
  const observedDescElements = new Set<ElementLike>();

  function pruneObservedDescElements(): void {
    let hasDisconnected = false;
    for (const element of observedDescElements) {
      if (!element.isConnected) {
        hasDisconnected = true;
        break;
      }
    }
    if (!hasDisconnected) return;

    descObserver.disconnect();
    for (const element of [...observedDescElements]) {
      if (!element.isConnected) {
        observedDescElements.delete(element);
      } else {
        descObserver.observe(element, {
          characterData: true,
          childList: true,
          subtree: true,
        });
      }
    }
  }

  function restoreIfStale(descEl: ElementLike, expectedOriginal: string): void {
    const existing = translatedRecords.get(descEl);
    if (!existing) return;

    const textNode = findFirstTextNode(descEl);
    if (textNode && textNode.data === existing.translated) {
      textNode.data = expectedOriginal;
    }
    translatedRecords.delete(descEl);
  }

  function processRow(row: ElementLike): void {
    const inspected = inspectCommandRow(row);
    if (!inspected) return;

    const { parsed, descEl, tag } = inspected;
    const translated = translateCommandDescription({
      commandName: parsed.commandName,
      description: parsed.description,
      tag,
    });

    if (!translated) {
      restoreIfStale(descEl, parsed.description);
      return;
    }

    const textNode = findFirstTextNode(descEl);
    if (!textNode) return;

    const existing = translatedRecords.get(descEl);
    const currentText = textNode.data;
    const isExpectedOriginal = currentText === parsed.description;
    const isPreviousTranslation = existing !== undefined && currentText === existing.translated;
    const isAlreadyTranslated = currentText === translated;

    if (!isExpectedOriginal && !isPreviousTranslation && !isAlreadyTranslated) {
      return;
    }

    translatedRecords.set(descEl, {
      original: parsed.description,
      translated,
    });

    // Mutate only the Text node's `.data` so React keeps its node reference intact.
    if (!isAlreadyTranslated) {
      textNode.data = translated;
    }

    if (!observedDescElements.has(descEl)) {
      observedDescElements.add(descEl);
      descObserver.observe(descEl, {
        characterData: true,
        childList: true,
        subtree: true,
      });
    }
  }

  function processSubtree(node: NodeLike): void {
    if (!isElement(node)) return;

    if (node.matches(ROW_SELECTOR)) {
      processRow(node);
    }

    if (node.childElementCount === 0) return;

    const matches = node.querySelectorAll(ROW_SELECTOR);
    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index];
      if (match) processRow(match);
    }
  }

  const descObserver = new ObserverCtor((records) => {
    const rowsToRefresh = new Set<ElementLike>();
    for (const record of records) {
      const element = isElement(record.target) ? record.target : record.target.parentElement;
      const row = element?.closest(ROW_SELECTOR) ?? null;
      if (row) rowsToRefresh.add(row);
    }
    for (const row of rowsToRefresh) {
      processRow(row);
    }
  });

  const bodyObserver = new ObserverCtor((records) => {
    let sawRemoval = false;
    for (const record of records) {
      if (record.type === "attributes") {
        if (isElement(record.target)) {
          processRow(record.target);
        }
        continue;
      }

      if (record.type !== "childList") continue;

      if (record.removedNodes.length > 0) {
        sawRemoval = true;
      }
      if (isElement(record.target) && record.target.matches(ROW_SELECTOR)) {
        processRow(record.target);
      }
      for (let index = 0; index < record.addedNodes.length; index += 1) {
        const added = record.addedNodes[index];
        if (added) processSubtree(added);
      }
    }

    if (sawRemoval) {
      pruneObservedDescElements();
    }
  });

  processSubtree(root);
  bodyObserver.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-label"],
  });

  return () => {
    bodyObserver.disconnect();
    descObserver.disconnect();
    for (const descEl of observedDescElements) {
      if (!descEl.isConnected) continue;
      const record = translatedRecords.get(descEl);
      const textNode = findFirstTextNode(descEl);
      if (record && textNode && textNode.data === record.translated) {
        textNode.data = record.original;
      }
      translatedRecords.delete(descEl);
    }
    observedDescElements.clear();
  };
}
