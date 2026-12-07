export interface ParsedCommandAriaLabel {
  readonly label: string;
  readonly commandName: string;
  readonly description: string;
}

export interface CommandTranslationInput {
  readonly commandName: string;
  readonly description: string;
  readonly tag: string | null;
}

const CJK_PATTERN = /[\u4e00-\u9fff]/;
const ASCII_LETTER_PATTERN = /[A-Za-z]/;

// Exact (commandName, normalized English description) translations take priority
// so provider-specific nuances are preserved accurately.
const EXACT_DESCRIPTION_TRANSLATIONS: ReadonlyMap<string, string> = new Map([
  // Paseo built-in client commands
  ["exit\0archive the current agent", "归档当前 Agent"],
  ["quit\0archive the current agent", "归档当前 Agent"],
  ["q\0archive the current agent", "归档当前 Agent"],
  ["clear\0archive this agent and start a fresh draft", "归档此 Agent 并开始新的草稿"],
  ["new\0archive this agent and start a fresh draft", "归档此 Agent 并开始新的草稿"],

  // Antigravity built-in commands
  ["grill-me\0interview me to align on a plan.", "通过逐一提问对齐方案与设计决策。"],
  ["plan\0plan carefully before executing a task.", "执行任务前先制定详细的实施计划。"],
  ["browser\0invoke a browser agent for web tasks.", "调用浏览器子 Agent 执行网页操作与验证任务。"],
  [
    "schedule\0run an instruction on a recurring schedule or as a one-time timer.",
    "按定时计划或一次性计时器自动执行指令。",
  ],
  [
    "compact\0compact the conversation now (summarize history to free up the context window).",
    "立即压缩当前对话（总结历史以释放上下文窗口）。",
  ],
  ["goal\0run until the specified goal is completely finished.", "持续自主执行，直到指定目标彻底完成。"],

  // Codex built-in commands exposed by Paseo
  [
    "compact\0summarize conversation to prevent hitting the context limit",
    "总结对话历史以避免触及上下文上限。",
  ],
  ["goal\0set, pause, resume, or clear the agent's goal", "设置、暂停、恢复或清除 Agent 目标。"],

  // Pi built-in commands exposed by Paseo
  ["compact\0manually compact the session context", "手动压缩当前会话上下文。"],
  ["autocompact\0toggle automatic context compaction", "切换自动压缩上下文开关。"],
]);

// Fallback dictionary for built-in commands (non-Skill, non-plugin rows with English descriptions).
const BUILTIN_COMMAND_TRANSLATIONS: Readonly<Record<string, string>> = {
  // Paseo built-in client commands
  exit: "归档当前 Agent",
  quit: "归档当前 Agent",
  q: "归档当前 Agent",
  clear: "清空并重置当前对话上下文。",
  new: "新建对话会话。",

  // Antigravity built-in commands
  compact: "立即压缩当前对话（总结历史以释放上下文窗口）。",
  goal: "持续自主执行，直到指定目标彻底完成。",
  plan: "执行任务前先制定详细的实施计划。",
  "grill-me": "通过逐一提问对齐方案与设计决策。",
  browser: "调用浏览器子 Agent 执行网页操作与验证任务。",
  schedule: "按定时计划或一次性计时器自动执行指令。",
  teamwork: "启动多 Agent 协作团队，并行推进大型项目。",
  boost: "开启多 Agent 深度推理，进行多视角规划与严格验证。",
  learn: "将本次对话中的纠偏或经验沉淀为持久化规则或技能。",
  swarm: "启动协同 Agent 蜂群在共享面板上分工完成任务。",
  "add-dir": "将指定目录添加到当前工作区。",
  agents: "管理自定义 Agent 与后台子 Agent。",
  artifact: "打开产物（Artifact）审阅面板。",
  btw: "在后台提出旁路问题，不打断当前主对话。",
  changelog: "查看版本更新日志。",
  codesearch: "在当前工作区中交互式搜索代码。",
  config: "打开交互式设置面板。",
  settings: "打开设置面板。",
  context: "查看当前上下文窗口占用明细。",
  copy: "复制最近一条助手回复。",
  credits: "查看剩余 AI 额度与用量。",
  diff: "查看当前变更、回合差异与提交记录。",
  effort: "设置或查看当前模型的推理强度等级。",
  feedback: "提交产品反馈。",
  fork: "将当前对话分叉复制为一个新的并行会话。",
  branch: "将当前对话分叉复制为一个新的并行会话。",
  help: "查看可用命令与快捷键帮助。",
  hooks: "查看或管理已配置的钩子（Hooks）。",
  keybindings: "打开快捷键设置。",
  logout: "退出当前账号登录并清除凭证。",
  login: "登录或切换当前账号。",
  mcp: "管理 Model Context Protocol (MCP) 服务器。",
  model: "查看或切换当前使用的模型。",
  models: "查看或切换可用模型列表。",
  open: "使用系统默认编辑器打开指定路径。",
  permissions: "查看或管理当前工具权限规则。",
  plugin: "管理插件（安装、卸载、启用、禁用、列表）。",
  plugins: "管理插件（安装、卸载、启用、禁用、列表）。",
  rename: "重命名当前会话标题。",
  "remote-control": "开启或关闭当前会话的远程控制。",
  resume: "浏览并恢复之前的历史对话。",
  rewind: "将对话历史回退到之前的某条消息。",
  undo: "撤销上一步更改或回退对话。",
  redo: "重做已撤销的更改。",
  skills: "查看或重新加载已加载的技能（Skills）。",
  statusline: "自定义状态栏显示。",
  tasks: "查看和管理后台任务列表。",
  title: "切换或设置窗口标题更新。",
  usage: "查看当前模型额度与 Token 使用情况。",
  quota: "查看当前模型配额使用情况。",
  voice: "开启语音对话或语音听写输入。",
  record: "开始语音听写输入。",

  // Codex / Pi / Claude Code / OpenCode built-in commands
  autocompact: "切换自动压缩上下文开关。",
  init: "分析项目并初始化项目指南文件。",
  review: "对当前代码改动执行代码审查。",
  "security-review": "审查当前分支变更中的安全隐患。",
  "pr-comments": "查看并处理当前 Pull Request 的评论。",
  status: "查看当前会话、版本、模型与连接状态。",
  cost: "查看当前会话的 Token 消耗与费用统计。",
  stats: "查看使用统计信息。",
  doctor: "诊断当前 CLI 安装与运行环境健康状况。",
  memory: "编辑或查看持久化记忆（Memory）文件。",
  fast: "切换快速推理模式开关。",
  thinking: "切换或调整思考（Reasoning）模式。",
  export: "将当前对话导出为文件或文本。",
  share: "生成当前对话的分享链接。",
  unshare: "取消当前对话的分享链接。",
  tree: "查看并导航会话分支树。",
  reload: "重新加载当前会话配置与扩展。",
  session: "查看或管理当前会话信息。",
  sessions: "查看或切换历史会话列表。",
  name: "为当前会话设置名称。",
  hotkeys: "查看快捷键列表。",
  "scoped-models": "配置当前工作区可用的模型范围。",
  approvals: "设置命令与编辑的审批策略。",
  mentions: "管理提及与上下文引用方式。",
  ps: "查看正在运行的后台进程。",
  experimental: "管理实验性功能开关。",
  todos: "查看当前待办事项列表。",
  "release-notes": "查看版本更新说明。",
  vim: "切换 Vim 编辑模式。",
  bug: "反馈 Bug 或问题。",
  details: "切换工具调用详情展开状态。",
  editor: "在外部编辑器中编写提示词。",
  themes: "切换界面主题。",
  connect: "连接或配置模型提供商。",
  "compact-context": "压缩当前对话上下文。",
};

export function parseCommandAriaLabel(ariaLabel: string | null): ParsedCommandAriaLabel | null {
  if (!ariaLabel || !ariaLabel.startsWith("/")) return null;

  const separatorIndex = ariaLabel.indexOf(", ");
  if (separatorIndex <= 1) return null;

  const label = ariaLabel.slice(0, separatorIndex);
  if (/\s/.test(label)) return null;

  const description = ariaLabel.slice(separatorIndex + 2);
  if (!description.trim()) return null;

  return {
    label,
    commandName: label.slice(1),
    description,
  };
}

export function isBuiltInCommandTag(tag: string | null): boolean {
  return tag === null || tag === "Paseo";
}

export function translateCommandDescription(input: CommandTranslationInput): string | null {
  if (!isBuiltInCommandTag(input.tag)) return null;

  const commandName = input.commandName.trim().toLowerCase();
  const normalizedDescription = input.description.trim();
  if (!commandName || !normalizedDescription) return null;

  const exact = EXACT_DESCRIPTION_TRANSLATIONS.get(
    `${commandName}\0${normalizedDescription.toLowerCase()}`,
  );
  if (exact) return exact;

  // Preserve descriptions that already contain Chinese or have no English letters.
  if (CJK_PATTERN.test(normalizedDescription) || !ASCII_LETTER_PATTERN.test(normalizedDescription)) {
    return null;
  }

  return BUILTIN_COMMAND_TRANSLATIONS[commandName] ?? null;
}
