import assert from "node:assert/strict";
import test from "node:test";
import {
  isBuiltInCommandTag,
  parseCommandAriaLabel,
  translateCommandDescription,
} from "../client/dictionary.ts";
import {
  createRowTranslator,
  inspectCommandRow,
  type ElementLike,
  type MutationRecordLike,
  type NodeLike,
  type ObserverLike,
  type ObserverOptionsLike,
  type TextNodeLike,
} from "../client/row-translator.ts";

class FakeText implements TextNodeLike {
  readonly nodeType = 3;
  parentElement: FakeElement | null = null;
  readonly childNodes: NodeLike[] = [];
  private value: string;

  constructor(value: string) {
    this.value = value;
  }

  get isConnected(): boolean {
    return this.parentElement?.isConnected ?? false;
  }

  get data(): string {
    return this.value;
  }

  set data(next: string) {
    this.value = next;
  }

  get textContent(): string {
    return this.value;
  }

  set textContent(next: string | null) {
    this.value = next ?? "";
  }
}

class FakeElement implements ElementLike {
  readonly nodeType = 1;
  readonly tagName: string;
  parentElement: FakeElement | null = null;
  readonly childNodes: Array<FakeElement | FakeText> = [];
  connectedRoot = false;
  private readonly attrs = new Map<string, string>();

  constructor(tagName = "div", attrs?: Record<string, string>) {
    this.tagName = tagName.toLowerCase();
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        this.attrs.set(key, value);
      }
    }
  }

  get isConnected(): boolean {
    if (this.connectedRoot) return true;
    return this.parentElement?.isConnected ?? false;
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node instanceof FakeElement);
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get textContent(): string {
    return this.childNodes.map((node) => node.textContent ?? "").join("");
  }

  set textContent(next: string | null) {
    for (const child of this.childNodes) {
      child.parentElement = null;
    }
    this.childNodes.length = 0;
    if (next) {
      this.append(new FakeText(next));
    }
  }

  append(...nodes: Array<FakeElement | FakeText>): this {
    for (const node of nodes) {
      node.parentElement = this;
      this.childNodes.push(node);
    }
    return this;
  }

  removeChild(target: FakeElement | FakeText): void {
    const idx = this.childNodes.indexOf(target);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      target.parentElement = null;
    }
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  matches(selector: string): boolean {
    if (selector === '[aria-label^="/"]') {
      const value = this.attrs.get("aria-label");
      return typeof value === "string" && value.startsWith("/");
    }
    if (selector === "svg") {
      return this.tagName === "svg";
    }
    return false;
  }

  closest(selector: string): ElementLike | null {
    let cursor: FakeElement | null = this;
    while (cursor) {
      if (cursor.matches(selector)) return cursor;
      cursor = cursor.parentElement;
    }
    return null;
  }

  querySelector(selector: string): ElementLike | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): ElementLike[] {
    const out: ElementLike[] = [];
    const walk = (el: FakeElement) => {
      for (const child of el.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

class FakeMutationObserver implements ObserverLike {
  static instances: FakeMutationObserver[] = [];

  readonly callback: (records: readonly MutationRecordLike[]) => void;
  readonly observed = new Map<NodeLike, ObserverOptionsLike>();
  disconnectedCount = 0;

  constructor(callback: (records: readonly MutationRecordLike[]) => void) {
    this.callback = callback;
    FakeMutationObserver.instances.push(this);
  }

  observe(target: NodeLike, options: ObserverOptionsLike): void {
    this.observed.set(target, options);
  }

  disconnect(): void {
    this.disconnectedCount += 1;
    this.observed.clear();
  }

  emit(records: MutationRecordLike[]): void {
    this.callback(records);
  }
}

function buildRow(options: {
  label: string;
  description: string;
  argumentHint?: string;
  tag?: string;
  highlightedPrefixLength?: number;
}): { row: FakeElement; descEl: FakeElement; descText: FakeText; hintEl?: FakeElement } {
  const row = new FakeElement("div", {
    "aria-label": `${options.label}, ${options.description}`,
  });

  const iconWrap = new FakeElement("div").append(new FakeElement("svg"));
  const labelEl = new FakeElement("div");
  if (options.highlightedPrefixLength && options.highlightedPrefixLength > 0) {
    labelEl.append(
      new FakeElement("span").append(
        new FakeText(options.label.slice(0, options.highlightedPrefixLength)),
      ),
      new FakeText(options.label.slice(options.highlightedPrefixLength)),
    );
  } else {
    labelEl.append(new FakeText(options.label));
  }

  row.append(iconWrap, labelEl);

  let hintEl: FakeElement | undefined;
  if (options.argumentHint) {
    hintEl = new FakeElement("div").append(new FakeText(options.argumentHint));
    row.append(hintEl);
  }

  const descText = new FakeText(options.description);
  const descEl = new FakeElement("div").append(descText);
  row.append(descEl);

  if (options.tag) {
    const badge = new FakeElement("div").append(
      new FakeElement("div").append(new FakeText(options.tag)),
    );
    row.append(badge);
  }

  return { row, descEl, descText, hintEl };
}

test("parseCommandAriaLabel parses slash commands and keeps commas in descriptions", () => {
  assert.deepEqual(
    parseCommandAriaLabel("/goal, Set, pause, resume, or clear the agent's goal"),
    {
      label: "/goal",
      commandName: "goal",
      description: "Set, pause, resume, or clear the agent's goal",
    },
  );
  assert.equal(parseCommandAriaLabel("src/index.ts"), null);
  assert.equal(parseCommandAriaLabel("/compact"), null);
  assert.equal(parseCommandAriaLabel("/bad cmd, Something"), null);
  assert.equal(parseCommandAriaLabel(null), null);
});

test("translateCommandDescription translates screenshot Antigravity commands, Codex, Pi, and Paseo built-ins", () => {
  const cases: Array<[string, string, string | null, string]> = [
    ["grill-me", "Interview me to align on a plan.", null, "通过逐一提问对齐方案与设计决策。"],
    ["plan", "Plan carefully before executing a task.", null, "执行任务前先制定详细的实施计划。"],
    ["browser", "Invoke a browser agent for web tasks.", null, "调用浏览器子 Agent 执行网页操作与验证任务。"],
    [
      "schedule",
      "Run an instruction on a recurring schedule or as a one-time timer.",
      null,
      "按定时计划或一次性计时器自动执行指令。",
    ],
    [
      "compact",
      "Compact the conversation now (summarize history to free up the context window).",
      null,
      "立即压缩当前对话（总结历史以释放上下文窗口）。",
    ],
    ["goal", "Run until the specified goal is completely finished.", null, "持续自主执行，直到指定目标彻底完成。"],
    ["teamwork", "Launch collaborative multi-agent teams.", null, "启动多 Agent 协作团队，并行推进大型项目。"],
    ["boost", "Run deep multi-agent reasoning.", null, "开启多 Agent 深度推理，进行多视角规划与严格验证。"],
    ["learn", "Capture session corrections as rules or skills.", null, "将本次对话中的纠偏或经验沉淀为持久化规则或技能。"],
    ["compact", "Summarize conversation to prevent hitting the context limit", null, "总结对话历史以避免触及上下文上限。"],
    ["goal", "Set, pause, resume, or clear the agent's goal", null, "设置、暂停、恢复或清除 Agent 目标。"],
    ["compact", "Manually compact the session context", null, "手动压缩当前会话上下文。"],
    ["autocompact", "Toggle automatic context compaction", null, "切换自动压缩上下文开关。"],
    ["exit", "Archive the current agent", "Paseo", "归档当前 Agent"],
    ["clear", "Archive this agent and start a fresh draft", "Paseo", "归档此 Agent 并开始新的草稿"],
  ];

  for (const [commandName, description, tag, expected] of cases) {
    assert.equal(translateCommandDescription({ commandName, description, tag }), expected);
  }
});

test("translateCommandDescription skips Skill rows, third-party plugin rows, and already-Chinese rows", () => {
  assert.equal(isBuiltInCommandTag(null), true);
  assert.equal(isBuiltInCommandTag("Paseo"), true);
  assert.equal(isBuiltInCommandTag("Skill"), false);
  assert.equal(isBuiltInCommandTag("ByTheWay"), false);

  assert.equal(
    translateCommandDescription({
      commandName: "plan",
      description: "Plan carefully before executing a task.",
      tag: "Skill",
    }),
    null,
  );
  assert.equal(
    translateCommandDescription({
      commandName: "fork",
      description: "Clone the current session into a parallel agent",
      tag: "ByTheWay",
    }),
    null,
  );
  assert.equal(
    translateCommandDescription({
      commandName: "compact",
      description: "已经汉化好的说明",
      tag: null,
    }),
    null,
  );
  assert.equal(
    translateCommandDescription({
      commandName: "custom-user-cmd",
      description: "My personal custom prompt",
      tag: null,
    }),
    null,
  );
});

test("inspectCommandRow handles all 4 AutocompleteRow layouts and HighlightedText spans", () => {
  const plain = buildRow({
    label: "/compact",
    description: "Compact the conversation now (summarize history to free up the context window).",
    highlightedPrefixLength: 3,
  });
  const plainInspected = inspectCommandRow(plain.row);
  assert.ok(plainInspected);
  assert.equal(plainInspected.tag, null);
  assert.equal(plainInspected.descEl, plain.descEl);

  const withHint = buildRow({
    label: "/goal",
    argumentHint: "[<objective>|pause|resume|clear]",
    description: "Set, pause, resume, or clear the agent's goal",
  });
  const withHintInspected = inspectCommandRow(withHint.row);
  assert.ok(withHintInspected);
  assert.equal(withHintInspected.tag, null);
  assert.equal(withHintInspected.descEl, withHint.descEl);

  const withPaseoTag = buildRow({
    label: "/exit",
    description: "Archive the current agent",
    tag: "Paseo",
  });
  const paseoInspected = inspectCommandRow(withPaseoTag.row);
  assert.ok(paseoInspected);
  assert.equal(paseoInspected.tag, "Paseo");
  assert.equal(paseoInspected.descEl, withPaseoTag.descEl);

  const withSkillTag = buildRow({
    label: "/paseo-advisor",
    argumentHint: "[--profile <name>]",
    description: "Spin up a single agent as an advisor",
    tag: "Skill",
  });
  const skillInspected = inspectCommandRow(withSkillTag.row);
  assert.ok(skillInspected);
  assert.equal(skillInspected.tag, "Skill");
  assert.equal(skillInspected.descEl, withSkillTag.descEl);
});

test("createRowTranslator translates dynamically added popovers, survives React resets, handles recycling, and restores on cleanup", () => {
  FakeMutationObserver.instances = [];
  const root = new FakeElement("body");
  root.connectedRoot = true;

  // Existing built-in row present before plugin starts
  const existingCompact = buildRow({
    label: "/compact",
    description: "Compact the conversation now (summarize history to free up the context window).",
  });
  root.append(existingCompact.row);

  const cleanup = createRowTranslator(root, FakeMutationObserver);
  assert.equal(
    existingCompact.descText.data,
    "立即压缩当前对话（总结历史以释放上下文窗口）。",
  );
  assert.equal(FakeMutationObserver.instances.length, 2);
  const [descObserver, bodyObserver] = FakeMutationObserver.instances;
  assert.ok(descObserver && bodyObserver);

  // Dynamically mount popup with built-in, hint, Skill, and plugin rows
  const popup = new FakeElement("div");
  const goalRow = buildRow({
    label: "/goal",
    argumentHint: "[<objective>]",
    description: "Set, pause, resume, or clear the agent's goal",
  });
  const skillRow = buildRow({
    label: "/plan",
    description: "Plan carefully before executing a task.",
    tag: "Skill",
  });
  const pluginRow = buildRow({
    label: "/fork",
    description: "Clone session transcript",
    tag: "ByTheWay",
  });
  popup.append(goalRow.row, skillRow.row, pluginRow.row);
  root.append(popup);

  bodyObserver.emit([
    {
      type: "childList",
      target: root,
      addedNodes: [popup],
      removedNodes: [],
    },
  ]);

  assert.equal(goalRow.descText.data, "设置、暂停、恢复或清除 Agent 目标。");
  assert.equal(goalRow.hintEl?.textContent, "[<objective>]");
  assert.equal(skillRow.descText.data, "Plan carefully before executing a task.");
  assert.equal(pluginRow.descText.data, "Clone session transcript");

  // Simulate React resetting the text node back to English
  goalRow.descText.data = "Set, pause, resume, or clear the agent's goal";
  descObserver.emit([
    {
      type: "characterData",
      target: goalRow.descText,
      addedNodes: [],
      removedNodes: [],
    },
  ]);
  assert.equal(goalRow.descText.data, "设置、暂停、恢复或清除 Agent 目标。");

  // Simulate FlatList recycling goalRow into a custom non-built-in command
  goalRow.row.setAttribute("aria-label", "/my-custom, Custom prompt description");
  goalRow.row.children[1]!.textContent = "/my-custom";
  bodyObserver.emit([
    {
      type: "attributes",
      target: goalRow.row,
      addedNodes: [],
      removedNodes: [],
    },
  ]);
  assert.equal(goalRow.descText.data, "Custom prompt description");

  // Removing popup prunes disconnected desc observers without breaking still-connected rows
  root.removeChild(popup);
  bodyObserver.emit([
    {
      type: "childList",
      target: root,
      addedNodes: [],
      removedNodes: [popup],
    },
  ]);
  assert.equal(descObserver.observed.has(goalRow.descEl), false);
  assert.equal(descObserver.observed.has(existingCompact.descEl), true);

  // Cleanup disconnects observers and restores English original on still-connected row
  cleanup();
  assert.equal(
    existingCompact.descText.data,
    "Compact the conversation now (summarize history to free up the context window).",
  );
  assert.equal(bodyObserver.observed.size, 0);
  assert.equal(descObserver.observed.size, 0);
});
