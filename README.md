# Paseo Plugins

面向 [Paseo](https://paseo.sh) 桌面版与网页版的个人插件合集，包含 **7 个自研 / 定制本地插件**（纯源码、零运行时 `npm` 依赖、无需构建步骤），并提供 **macOS** 与 **Windows** 一键部署脚本（可选同步安装 **2 个官方商店插件**）。

> **安全提醒**：Paseo 插件属于**受信任的未沙箱代码**。服务端代码可访问守护进程所在机器的文件、进程与网络；客户端代码运行在 Paseo 应用内。安装前请确认你已阅读并信任相关源码。

---

## 目录结构

```text
.
├── README.md                    # 本文档
├── plugins.manifest.json        # 插件清单（含运行时 ID、版本与商店源）
├── install-macos.sh             # macOS 一键安装 / 重载脚本
├── install-windows.ps1          # Windows PowerShell 一键安装 / 重载脚本
├── paseo-copy-workspace-id/     # 复制工作区 ID
├── paseo-cua-always-allow/      # Computer Use 按应用“总是允许”
├── paseo-image-lightbox/        # 会话悬浮图库与多图灯箱
├── paseo-list-continuation/     # 列表自动续号（顺延 / 无序 / 空格缩进）
├── paseo-quote/                 # 划词引用（AGY 风格）
├── paseo-slash-command-zh/      # 内置斜杠命令说明汉化
└── paseo-thinking-translate/    # 思考过程翻译（本地定制版）
```

---

## 包含的插件

### 一、仓库内置本地插件（7 个）

所有内置插件均无运行时 `dependencies`，运行时模块由 Paseo 宿主直接提供，**部署时无需执行 `npm install` 或构建**（`package.json` 中的 `devDependencies` 仅用于本地 `tsc` 类型检查与开发）。

| 运行时 ID | 目录 | 名称 | 版本 | 最低 Paseo | 运行端 | 兼容性 | 核心功能 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `copy-workspace-id` | `paseo-copy-workspace-id` | 复制工作区 ID | `1.0.0` | `>=0.17.4` | 客户端 | macOS / Windows | 侧栏工作区右键/三点菜单、命令面板（`⌘K`/`Ctrl+K`）与 `/workspace-id` 一键复制工作区 ID |
| `cua-always-allow` | `paseo-cua-always-allow` | 桌面控制总是允许 | `0.1.0` | `>=0.17.0` | 客户端 + 服务端 | macOS / Windows | 在 Codex Computer Use 授权弹窗增加按单个应用的“总是允许”按钮，支持在插件设置中撤销 |
| `image-lightbox` | `paseo-image-lightbox` | 悬浮图片灯箱 | `0.1.0` | `>=0.17.0` | 客户端 + 服务端 | macOS 完整 / Windows 部分限制 | 会话右上角悬浮图库胶囊与多图灯箱，支持左右切图、滚轮缩放、拖拽、旋转、复制与下载 |
| `list-continuation` | `paseo-list-continuation` | 列表自动续号 | `1.0.0` | `>=0.17.4` | 客户端 | macOS / Windows | 有序/无序列表换行续行、中间加插自动顺延后续序号、空行回退、按空格缩进子层级 |
| `quote` | `paseo-quote` | 划词引用（AGY 风格） | `0.2.0` | `>=0.17.0` | 客户端 | macOS / Windows | 划词引用、输入框顶部单行蓝色引用条、AGY 风格圆角引用气泡（可展开/收起）、快捷回复与侧聊 |
| `slash-command-zh` | `paseo-slash-command-zh` | 内置斜杠命令说明汉化 | `1.0.0` | `>=0.17.0` | 客户端 | macOS / Windows | 将 `/` 补全菜单中的内置命令英文说明汉化为中文，保留原命令名、技能项与第三方插件命令 |
| `paseo-thinking-translate-local` | `paseo-thinking-translate` | 思考翻译（本地版） | `0.1.3` | `>=0.17.1` | 客户端 + 服务端 | macOS 完整 / Windows 需留意 | 翻译 Agent 思考过程，支持段落稳定呈现、同语种跳过、本地缓存、双语切换与自定义完整接口路径 |

#### 各插件简要说明与上游出处

- **`copy-workspace-id`**：桌面版与网页版在侧栏工作区右键菜单和三点菜单注入“复制工作区 ID”；全平台（含移动端）注册命令面板项与 `/workspace-id` 斜杠命令。
- **`cua-always-allow`**：针对 Codex Computer Use 权限请求（`MCP approval: cua_repl`）记住已授权的单个应用名称并自动放行；可在 **Settings → Plugins → Computer Use Always Allow** 管理或撤销。
- **`image-lightbox`**：扫描当前 Agent 时间线中的本地图片、Markdown 图片、`file://` 链接、关联 Markdown 文档中的图片、`http(s)` 图片和工具返回的 inline base64 图片；也可通过 `⌘K` / `Ctrl+K` 执行 *Open floating image gallery* 打开。
- **`list-continuation`**：
  - 有序编号支持数字、英文字母、罗马数字（如 `1.`、`1)`、`1、`、`a.`、`A)`、`I.`、`iv)`），保留缩进、分隔符、大小写与前导零。
  - 无序符号支持 `·`、`•`、`・`、`‧`、`◦`、`▪`（支持无空格如 `·第一项`，不误触 `···`）及 `- `、`* `、`+ `（不误触 `---`、`- - -`、`* * *` 分隔线）。
  - 在有序列表中间换行插入时自动顺延后续连续同级序号；删除空项或缩进时自动回退；单次编辑支持 `⌘Z` / `Ctrl+Z` 一步撤销。
  - 在上方已有相邻列表项时，于空项末尾（如 `2. |`、`· |`）、行首（如 `|2. 内容`）或标记空格后正文前（如 `2. |内容`）按**空格**缩进一层（有序按 `1. -> a. -> i. -> 1.` 切换），保留 Paseo 原生 `Tab` / `Shift+Tab` 快捷键；空子项行末再次换行退回上一级。
- **`quote`**：基于 [keefeere/paseo-quote](https://github.com/keefeere/paseo-quote)（MIT）改造为 AGY 风格。
- **`slash-command-zh`**：覆盖 Paseo 原生及 Antigravity、Codex、Pi、Claude Code、OpenCode 等内置 `/` 命令；纯客户端运行，停用后自动恢复原英文说明。
- **`paseo-thinking-translate-local`**：基于 [kogekiplay/paseo-thinking-translate](https://github.com/kogekiplay/paseo-thinking-translate)（MIT，commit `c6e3ccc`）本地定制，主要新增 **`openai-custom`（自定义路径）** 服务商协议，支持直接填写完整 HTTP(S) 接口地址发送 OpenAI Chat Completions 请求。运行时 ID 设为 `paseo-thinking-translate-local` 以便与官方商店版区分。

### 二、配套官方商店插件（2 个，在线安装）

以下插件源码不在本仓库中，一键脚本会通过 Paseo 插件商店自动安装（加跳过参数可忽略）：

| 运行时 ID | 商店源 | 导出时版本 / Commit | 名称 | 说明 |
| --- | --- | --- | --- | --- |
| `paseo-bytheway` | `casonmo/bytheway` | `e6b82fc` | ByTheWay 侧聊 | `/btw` 旁路侧聊、多线程、实时执行流与附件支持 |
| `switch-provider` | `anh-chu/switch-provider` | `0.2.1` | Switch provider | 保留完整历史并在不同 provider / 模型间切换会话 |

> **说明**：原官方版 `paseo-thinking-translate`（`kogekiplay/thinking-translate`）已由本地定制版 `paseo-thinking-translate-local` 替代，默认不重复安装。

---

## 安装前准备（macOS 与 Windows 通用）

1. **升级 Paseo 到 `>= 0.17.4`**，并确保 Paseo Desktop（或本地 daemon）正在运行。
2. **开启插件总开关**：打开 Paseo → **Settings → Plugins → Enable plugins**（对应 `~/.paseo/config.json` 或 `%USERPROFILE%\.paseo\config.json` 中的 `"pluginsEnabled": true`）。一键脚本**不会**静默改写该开关。
3. **将仓库放到固定目录**：本地插件由 Paseo 按**绝对路径**直接加载，请把仓库 clone 或解压到不会随意移动/删除的位置（**不要**放在临时目录 `Temp` 或压缩包预览窗口中直接安装）。
4. **网络说明**：安装 7 个本地插件完全离线；安装 2 个官方商店插件需要可访问 GitHub 与 npm（离线时可跳过商店插件）。

---

## macOS 部署安装

### 方式一：一键脚本（推荐）

```bash
# 1. 克隆仓库到固定目录
git clone https://github.com/zein-superagent/paseo_common_plugin.git ~/paseo_common_plugin
cd ~/paseo_common_plugin

# 2. 执行一键安装（需要已开启 pluginsEnabled）
chmod +x ./install-macos.sh
./install-macos.sh
```

**常用参数：**

```bash
# 仅安装 7 个本地插件（跳过商店插件）
./install-macos.sh --skip-registry

# 仅安装指定插件（按运行时 ID 逗号分隔）
./install-macos.sh --only list-continuation,quote

# 手动指定 paseo CLI 路径
./install-macos.sh --paseo-bin /Applications/Paseo.app/Contents/Resources/bin/paseo
```

> 若终端提示找不到 `paseo`，脚本会自动回退使用桌面版内置 CLI：`/Applications/Paseo.app/Contents/Resources/bin/paseo`。
> 建议不要放在 `~/Documents`、`~/Desktop`、`~/Downloads` 等受 macOS 隐私权限保护的目录，以免后台 daemon 读取插件时遇到 `Operation not permitted`（如需放在这些目录，请在 **系统设置 → 隐私与安全性** 为 Paseo 授权）。

### 方式二：手动逐条安装

进入仓库根目录后执行（若 `paseo` 不在 `PATH`，将 `paseo` 替换为 `/Applications/Paseo.app/Contents/Resources/bin/paseo`）：

```bash
ROOT="$(pwd)"

# 安装 7 个本地插件
paseo plugin install "$ROOT/paseo-copy-workspace-id" --id copy-workspace-id
paseo plugin install "$ROOT/paseo-cua-always-allow" --id cua-always-allow
paseo plugin install "$ROOT/paseo-image-lightbox" --id image-lightbox
paseo plugin install "$ROOT/paseo-list-continuation" --id list-continuation
paseo plugin install "$ROOT/paseo-quote" --id quote
paseo plugin install "$ROOT/paseo-slash-command-zh" --id slash-command-zh
paseo plugin install "$ROOT/paseo-thinking-translate" --id paseo-thinking-translate-local

# 安装 2 个商店插件（可选）
paseo plugin install casonmo/bytheway --id paseo-bytheway
paseo plugin install anh-chu/switch-provider --id switch-provider
```

---

## Windows 部署安装

### 方式一：PowerShell 一键脚本（推荐）

打开 **PowerShell**（兼容 Windows PowerShell 5.1 与 PowerShell 7+）：

```powershell
# 1. 克隆仓库到固定目录（或下载 ZIP 解压到此路径）
git clone https://github.com/zein-superagent/paseo_common_plugin.git "$env:USERPROFILE\paseo_common_plugin"
cd "$env:USERPROFILE\paseo_common_plugin"

# 2. 执行一键安装（需要已开启 pluginsEnabled）
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1
```

**常用参数：**

```powershell
# 仅安装 7 个本地插件（跳过商店插件）
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -SkipRegistry

# 仅安装指定插件（按运行时 ID 逗号分隔）
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -Only list-continuation,quote

# 手动指定 paseo.cmd 路径
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -PaseoBin "D:\Apps\Paseo\resources\bin\paseo.cmd"
```

> 若 `paseo` 不在 `PATH`，脚本会依次自动查找：
> - `C:\Program Files\Paseo\resources\bin\paseo.cmd`
> - `%LOCALAPPDATA%\Programs\Paseo\resources\bin\paseo.cmd`

### 方式二：手动逐条安装（PowerShell）

进入仓库根目录后执行：

```powershell
$Root = (Get-Location).Path

# 安装 7 个本地插件
paseo plugin install "$Root\paseo-copy-workspace-id" --id copy-workspace-id
paseo plugin install "$Root\paseo-cua-always-allow" --id cua-always-allow
paseo plugin install "$Root\paseo-image-lightbox" --id image-lightbox
paseo plugin install "$Root\paseo-list-continuation" --id list-continuation
paseo plugin install "$Root\paseo-quote" --id quote
paseo plugin install "$Root\paseo-slash-command-zh" --id slash-command-zh
paseo plugin install "$Root\paseo-thinking-translate" --id paseo-thinking-translate-local

# 安装 2 个商店插件（可选）
paseo plugin install casonmo/bytheway --id paseo-bytheway
paseo plugin install anh-chu/switch-provider --id switch-provider
```

---

## 仅从 GitHub 单独安装某一个插件（托管模式）

如果你不想克隆整个仓库，也可以用 Paseo CLI 直接指定子目录安装单个插件（该方式由 Paseo 托管在 `~/.paseo/plugins/` 中，支持 `paseo plugin update`）：

```bash
# 语法：paseo plugin install git:zein-superagent/paseo_common_plugin:<插件目录>
paseo plugin install git:zein-superagent/paseo_common_plugin:paseo-list-continuation
paseo plugin install git:zein-superagent/paseo_common_plugin:paseo-thinking-translate --id paseo-thinking-translate-local
```

> 如果你打算在本地修改插件代码并用 `git pull` / `git push` 跨端同步，仍建议使用前文的 `git clone` + 本地目录安装方式。

---

## 验证安装是否成功

执行：

```bash
paseo plugin ls
```

当已安装的插件满足以下条件即表示部署成功：

- `STATUS` 为 `running`
- `ENABLED` 为 `yes`
- `ERROR` 列为空

如某个插件加载失败或报错，查看其日志定位原因（修改插件后**不要**重启 daemon，用 `reload` 即可）：

```bash
paseo plugin logs <运行时ID>
```

---

## 后续更新、停用与卸载

### 跨端同步更新（本地目录安装）

拉取最新代码后，重新运行对应平台的一键脚本（已安装在同一目录的插件会自动执行 `reload`），或按需重载单个插件：

```bash
git pull

# macOS 重载全部
./install-macos.sh --skip-registry

# Windows (PowerShell) 重载全部
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -SkipRegistry

# 或仅重载指定插件
paseo plugin reload list-continuation
```

### 更新官方商店插件

```bash
paseo plugin update paseo-bytheway
paseo plugin update switch-provider
```

### 停用 / 启用 / 卸载

```bash
paseo plugin disable <运行时ID>
paseo plugin enable <运行时ID>
paseo plugin remove <运行时ID>
```

> `paseo plugin remove` 会保留你的本地源码目录，但会清除该插件已保存的设置。

---

## 安装后配置与已知注意事项

1. **`paseo-thinking-translate-local` 密钥配置**
   - 本仓库**不包含**任何 API 密钥、个人设置或翻译缓存（对应宿主上的 `translation.json`、`secrets.json`、`cache.json`）。
   - 首次部署后，请打开 Paseo → **Settings → Plugins → 思考翻译（本地版）** 重新选择翻译服务并填写 API Key。
2. **Windows 下 `image-lightbox` 的裸路径限制**
   - `server/scanner.ts` 中的 macOS `sips` 缩略图生成已做平台判断，在 Windows 下会安全降级不影响运行。
   - 但纯文本裸路径与引号路径正则当前仅匹配 `file://`、`~/` 与 `/`，暂不识别 `C:\...\image.png` 这类 Windows 盘符裸路径；Markdown 图片链接、`file:///C:/...`、`http(s)://` 与 `data:` 内联图均正常。
3. **Windows 下 `paseo-thinking-translate-local` 的文件权限调用**
   - `server/credentials.ts` 中调用了 POSIX 的 `chmodSync(..., 0o700)` 与 `fchmodSync(..., 0o600)`；如在 Windows 端保存或读取付费翻译 API Key 时报错，需对 `process.platform === "win32"` 跳过 `fchmodSync`。

---

## 开源协议与致谢

- `paseo-quote` 衍生自 [keefeere/paseo-quote](https://github.com/keefeere/paseo-quote)，遵循其目录内 `LICENSE`（MIT）。
- `paseo-thinking-translate` 衍生自 [kogekiplay/paseo-thinking-translate](https://github.com/kogekiplay/paseo-thinking-translate)，遵循其目录内 `LICENSE`（MIT）。
- 其余各插件协议见各自目录下的 `package.json`。
