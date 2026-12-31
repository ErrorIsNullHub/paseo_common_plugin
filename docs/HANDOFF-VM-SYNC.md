# 跨设备同步交接：Paseo 0.23.2 插件适配与 `agentvm` 部署

> **交接日期**：2026-12-31  
> **目标角色**：`agentvm`（Linux 远端 Paseo 主机）上的接手 Agent  
> **仓库**：`ErrorIsNullHub/paseo_common_plugin`（`main` 分支）

## 1. 背景与目标

Mac 端 Paseo 已升级至 `0.23.2`，该版本引入了两项直接影响插件的宿主变更：
1. 客户端输入框由 `<textarea data-composer-input>` 切换为基于 TipTap/ProseMirror 的富文本编辑器 `[data-prompt-editor]`。
2. 服务端 `agent.permission.before` 升级为前置决策钩子（在写入 `pendingPermissions` 之前求值，需直接返回 `{ type: "allow" }`，不再在钩子内调用 `respondToPermission`）。

目前 Mac 端已完成全部本地插件的排查、修复、类型检查、测试与重载；但在 Mac 上查看 `agentvm` 远端会话时，由于 `agentvm` 尚未安装/同步最新版 `paseo-quote`（及其它已修复插件），会导致：
- `agentvm` 会话发出的引用消息仅按原生纯文本显示 `> ...`，无法渲染为 **AGY 蓝色可折叠引用芯片**；
- `agentvm` 会话无法使用 `paseo-quote` 的 **Side chat** 功能；
- 两台主机插件版本不一致。

**本次接手目标**：在 `agentvm` 主机上同步本仓库最新 `main` 分支，安装或重载仓库内的本地插件，使 Mac 与 `agentvm` 两端能力完全一致。

---

## 2. 本次仓库改动一览

| 插件运行时 ID | 目录 | 改动要点 |
| --- | --- | --- |
| `quote` | `paseo-quote` | 适配 `[data-prompt-editor]`（保留旧 `<textarea>` 兜底）；优先走 `client.composers()` 读写；支持 `sendShortcut`（`enter`/`mod-enter`）；兼容 Portal 挂载的 `composer-autocomplete-popover`；支持跨主机原生发送兜底与多主机双端同装时的自动协调让位（不弹出重复划词栏）。 |
| `list-continuation` | `paseo-list-continuation` | 适配 `[data-prompt-editor]`，在捕获阶段拦截换行 `Enter`/`Shift+Enter` 与 `Space` 缩进；新增 ProseMirror DOM 文本/光标映射及单测（38/38 通过）；补齐远端/草稿输入框的 `beforeinput` + `StaticRange` 同步编辑。 |
| `cua-always-allow` | `paseo-cua-always-allow` | 修复 `agent.permission.before` 决策钩子，白名单应用直接返回 `{ type: "allow" }`，避免调用未入队的 `respondToPermission` 并防止 `pendingRequests` 泄漏（5/5 单测通过）。 |
| `image-lightbox` | `paseo-image-lightbox` | 客户端按当前主机过滤会话 ID，服务端对 `AgentNotFoundError` 平滑返回空列表，消除跨主机切换时在 `daemon.log` 刷 Level-50 报错；保留桌面端 `no-drag` 修复。 |
| `matrix-theme` | `paseo-matrix-theme` | 新增并纳入 `plugins.manifest.json`，补齐 `[data-prompt-editor]` 的 `--paseo-prompt-caret` 荧光绿光标样式。 |

以下 3 个本地插件已对照 Paseo `0.23.2` 验证正常，无须改动，同步保持开启即可：
- `copy-workspace-id`（6/6 单测通过）
- `slash-command-zh`（5/5 单测通过）
- `paseo-thinking-translate-local`（100/100 单测通过）

---

## 3. `agentvm` 接手执行步骤

> **注意**：不要重启 Paseo daemon（会中断当前会话）；插件变更统一用 `paseo plugin install` / `paseo plugin reload` 热加载。也不要手动修改 `~/.paseo/plugins/` 下的托管商店插件目录。

### 步骤 1：核查环境与现有插件状态

```bash
paseo --version
paseo daemon status --json
paseo plugin ls
```

确认：
1. `agentvm` 上 Paseo daemon 正在运行，记录其版本与 `PASEO_HOME`（通常为 `~/.paseo`）。
2. 检查 `<PASEO_HOME>/config.json` 中 `"pluginsEnabled": true`（若为 `false` 或缺失，先征得用户确认开启并执行 `paseo reload --json`）。

### 步骤 2：拉取或更新插件仓库

先检查 `agentvm` 是否已有 `paseo_common_plugin` 本地克隆（例如 `~/paseo_common_plugin` 或 `paseo plugin ls` 中 `DIRECTORY` 列指向的路径）：

```bash
# 情况 A：已有克隆目录（请替换为实际路径）
cd <EXISTING_REPO_DIR>
git status --short
git pull --ff-only origin main

# 情况 B：尚未克隆（放到固定目录，不要放 /tmp）
git clone https://github.com/ErrorIsNullHub/paseo_common_plugin.git ~/paseo_common_plugin
cd ~/paseo_common_plugin
```

> 若旧目录有本地未提交修改，请先核对差异再决定保留或合并，切勿直接丢弃用户改动。

### 步骤 3：安装 / 同步仓库内 8 个本地插件

仓库内的 `install-macos.sh` 实际基于标准 `bash` + `node`/`python3` + `plugins.manifest.json` 编写，兼容 Linux；也可以按需逐条执行以下命令（`ROOT` 为仓库绝对路径）：

```bash
ROOT="$(pwd -P)"

# 逐条安装（若同 ID 已指向相同目录，直接改为 reload；若指向旧路径，先 remove 再 install）
paseo plugin install "$ROOT/paseo-copy-workspace-id" --id copy-workspace-id
paseo plugin install "$ROOT/paseo-cua-always-allow" --id cua-always-allow
paseo plugin install "$ROOT/paseo-image-lightbox" --id image-lightbox
paseo plugin install "$ROOT/paseo-list-continuation" --id list-continuation
paseo plugin install "$ROOT/paseo-matrix-theme" --id matrix-theme
paseo plugin install "$ROOT/paseo-quote" --id quote
paseo plugin install "$ROOT/paseo-slash-command-zh" --id slash-command-zh
paseo plugin install "$ROOT/paseo-thinking-translate" --id paseo-thinking-translate-local
```

若某些插件此前已经通过本目录安装过，统一执行重载使最新源码生效：

```bash
for id in copy-workspace-id cua-always-allow image-lightbox list-continuation matrix-theme quote slash-command-zh paseo-thinking-translate-local; do
  paseo plugin reload "$id"
done
```

> **说明**：
> - `paseo-thinking-translate-local` 不包含 API 密钥，如在 `agentvm` 使用付费翻译接口需在 **Settings → Plugins → 思考翻译（本地版）** 确认配置；如 `agentvm` 之前装过商店版 `paseo-thinking-translate`，建议保持禁用以免与本地版冲突。
> - 若 `agentvm` 上也希望与 Mac 同步两个商店插件，可检查/安装：
>   - `paseo-bytheway`（`casonmo/bytheway`）
>   - `switch-provider`（`anh-chu/switch-provider`）
>   已安装的话可先运行 `paseo plugin update --all --check` 查看上游更新，再经用户确认是否升级。

### 步骤 4：自检与验收

```bash
paseo plugin ls
for id in quote list-continuation cua-always-allow image-lightbox matrix-theme copy-workspace-id slash-command-zh paseo-thinking-translate-local; do
  echo "=== $id ==="
  paseo plugin logs "$id" | tail -n 10
done
```

**验收成功标准**：
1. `paseo plugin ls` 中上述 8 个本地插件全部处于 `running`、`ENABLED=yes`、`ERROR` 为空，且 `DIRECTORY` 指向最新拉取的仓库目录。
2. 各插件日志均出现 `[paseo] Plugin ready`，无编译或运行时报错。
3. 通知用户在 Mac 端 Paseo Desktop 切换到 `agentvm` 会话复核：
   - 划词只弹出 **1 个** 工具条（Mac 与 `agentvm` 实例自动协调让位）；
   - **Quote**、**Reply**、**Side chat** 按钮全部点亮可用；
   - 发送引用消息后，用户消息气泡渲染为 **AGY 蓝色可折叠引用芯片**（不再显示原始 `> ...` 纯文本）；
   - 输入框内 `1. 测试` + `Shift+Enter` 续行 `2. `，按空格缩进为 `a. `。
