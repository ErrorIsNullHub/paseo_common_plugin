# Quote for Paseo (AGY Style)

一个面向 [Paseo](https://paseo.sh) 的划词引用插件，基于 [keefeere/paseo-quote](https://github.com/keefeere/paseo-quote) 改造，将引用前后的视觉与交互体验统一为 **Antigravity (AGY)** 风格。

相比原版直接把原始 `> ...` Markdown 塞进输入框和消息气泡的方式，本插件在**输入框**与**已发送消息**两处做了定制化呈现：

- **发送前（输入框）**：在输入框顶部展示一行紧凑的蓝色 `“` 单行截断引用条，不占用正文编辑区。
- **发送后（消息气泡）**：通过 Paseo 原生 Timeline Transformer / Renderer 将带引用的用户消息渲染为圆角气泡，顶部为单行蓝色 `“` 截断引用（点击可展开/收起原文），下方为正常正文。

---

## 功能特性

### 1. 划词引用（Quote）
- 在任意对话消息中选中文本，上方自动弹出快捷工具条：**Quote** / **Reply** / **Side chat** / **Copy**。
- 点击 **Quote** 后，引用内容会以单行蓝色 `“` 引用条出现在当前对话输入框顶部，并自动聚焦输入框方便直接输入回复：
  - 支持连续划词添加多条引用；
  - 鼠标悬停可查看完整引用内容，点击引用条可展开/收起原文；
  - 点击右侧 `×`，或在输入框为空时按 `Backspace`，即可移除引用；
  - 输入回复后按 `Enter` 或点击发送按钮，会自动以标准 Markdown 引用格式拼接发送（若当前同时附带了原生图片/文件附件，会自动回退拼接进输入框，确保附件不丢失）。

### 2. AGY 风格消息气泡渲染
- 自动识别以 `>` 引用块开头的用户消息（包括历史对话中已发送的引用消息），渲染为 AGY 风格圆角气泡：
  - 顶部展示柔和蓝色的 `“` 图标与单行省略预览；
  - 点击顶部引用行可展开查看完整引用原文，再次点击收起；
  - 支持深色与浅色主题自适应；
  - 基于 Paseo 原生 Timeline 扩展实现，在桌面端、Web 与移动端（iOS / Android）均可正常渲染。

### 3. 快捷回复（Reply）
- 在选中文本附近直接弹出内联回复框，顶部带 AGY 风格蓝色单行引用预览。
- 按 `Enter` 立即发送（遵循 Paseo **Settings → Sending → Default send** 的 `steer` / `interrupt` / `queue` 策略）；按 `Ctrl/⌘+Enter` 将引用条与草稿加入主输入框。

### 4. 侧聊（Side chat）
- 围绕选中片段在右侧 Explorer 面板新开一个子 Agent 对话，不打断主线上下文。
- 自动继承主对话的 Provider、模型、模式与思考级别，并携带选中片段及主对话近期上下文；支持点击 **Open as tab** 转为常规标签页。

### 5. 复制为 Markdown（Copy）
- 保留列表、粗体、行内代码与代码块等 Markdown 结构直接复制选中内容。

---

## 环境要求

- **Paseo >= 0.17.0**（桌面端或 Web 端）
- 已在 **Settings → Plugins** 开启插件功能

> 本插件为纯客户端插件，仅使用 Paseo 宿主内置模块，**无需额外依赖或构建步骤**，也不会在本地启动后端子进程。

---

## 安装指南

### 方式一：Paseo 客户端图形界面安装（推荐）

1. 打开 Paseo，进入 **Settings → Plugins**，确认已开启插件开关。
2. 在 **Plugin source** 输入框中粘贴本仓库的 Git 地址：
   - GitHub 简写：`git:<owner>/<repo>`
   - 或完整 Git 地址：`https://your-git-host/<owner>/<repo>.git` / `ssh://git@your-git-host/<owner>/<repo>.git`
3. 点击 **Install plugin**，等待状态变为 `running` 即可使用。

### 方式二：CLI 命令行安装

```bash
# 从 GitHub 安装
paseo plugin add git:<owner>/<repo>

# 从公司内部 / 私有 Git 仓库安装（HTTPS 或 SSH）
paseo plugin add https://your-git-host/<owner>/<repo>.git
paseo plugin add ssh://git@your-git-host/<owner>/<repo>.git

# 指定分支、Tag 或 Commit
paseo plugin add git:<owner>/<repo> --ref main
```

### 如果此前安装过原版 `keefeere/quote`

本插件默认 `id` 与原版一致（`quote`），安装前二选一即可：

```bash
# 选项 A：卸载原版后替换安装（推荐）
paseo plugin remove quote
paseo plugin add <仓库地址>

# 选项 B：使用独立 ID 安装（与原版区分，注意不要同时启用以免浮窗重复）
paseo plugin add <仓库地址> --id agy-quote
```

### 更新与卸载

```bash
# 检查运行状态
paseo plugin ls

# 拉取最新版本更新
paseo plugin update quote

# 卸载插件
paseo plugin remove quote
```

---

## 快捷键速查

| 场景 | 快捷键 | 行为 |
| --- | --- | --- |
| 主输入框（空内容且存在待发送引用） | `Backspace` | 删除最后一条待发送引用 |
| 主输入框（存在待发送引用） | `Enter` | 自动携带引用并发送消息 |
| 主输入框 | `Shift+Enter` | 换行 |
| Reply 浮窗 | `Enter` | 直接发送引用与回复 |
| Reply 浮窗 | `Ctrl/⌘+Enter` | 将引用条与回复草稿加入主输入框 |
| Side chat 浮窗 | `Enter` | 发起侧聊 |
| 浮窗输入 | `Shift+Enter` | 换行 |
| 浮窗输入 | `Esc` | 关闭浮窗 |

---

## 项目结构

```text
paseo-quote/
├── paseo-plugin.json        # Paseo 插件清单（ID、中英文元信息、最低版本要求）
├── package.json             # 类型检查脚本与开发期类型依赖
├── tsconfig.json            # 无 DOM 全局依赖的严格 TypeScript 配置
├── index.client.tsx         # 客户端入口：注册 Timeline Transformer/Renderer、侧聊面板与划词栏
└── client/
    ├── web.ts               # Web/桌面端划词浮窗、输入框顶部 AGY 引用条与发送拦截
    ├── quote-bubble.tsx     # AGY 风格已发送引用消息气泡（React Native 跨端组件）
    ├── quote-mark.svg       # 蓝色的 “ 引用图标
    ├── format.ts            # 引用 Markdown 格式化、单行预览提取与消息解析（纯函数）
    ├── actions.ts           # 回复发送（steer/interrupt/queue）与侧聊子 Agent 创建
    ├── side-chat-panel.tsx  # 侧聊右侧面板 UI
    └── svg.d.ts             # SVG 模块类型声明
```

---

## 本地开发与调试

```bash
# 1. 安装开发期类型检查依赖
npm install

# 2. 运行 TypeScript 严格检查
npm run typecheck

# 3. 以本地目录方式安装到当前 Paseo daemon
paseo plugin install "$PWD" --id quote

# 4. 修改代码后热重载（无需重启 daemon）
paseo plugin reload quote

# 5. 查看插件状态与日志
paseo plugin ls
paseo plugin logs quote
```

---

## 已知限制与排查

- **平台差异**：划词浮窗与输入框顶部引用条仅在桌面端与 Web 端可用（iOS / Android 系统选区菜单暂不支持插件扩展）；但已发送消息的 AGY 引用气泡在所有平台（含移动端）均可正常渲染。
- **宿主 DOM 契约**：输入框顶部引用条与划词定位依赖 Paseo 0.17 的少量 DOM 选择器（集中声明在 `client/web.ts` 顶部 `Host DOM contract` 区块）。若未来 Paseo 升级导致引用条无法挂载，更新该区块选择器即可，且异常时会自动降级为普通文本插入。
- **Queue 模式下的内联回复**：当 **Default send** 设为 `queue` 且在 Agent 运行中通过 Reply 浮窗发送时，排队状态由插件内维护，刷新客户端前请勿重载页面。
- **安装后未生效**：执行 `paseo plugin ls` 确认 `quote` 状态为 `running` 且 `ERROR` 列为空；如刚更新代码可执行 `paseo plugin reload quote` 刷新。

---

## 致谢与协议

本项目衍生自 [keefeere/paseo-quote](https://github.com/keefeere/paseo-quote)，遵循 [MIT License](./LICENSE)。
