#!/usr/bin/env bash
set -euo pipefail

PASEO_BIN=""
ONLY_FILTER=""
SKIP_REGISTRY=0
SKIP_ENABLE_CHECK=0

usage() {
  cat <<'EOF'
用法: ./install-macos.sh [选项]

选项:
  --paseo-bin <path>   指定 paseo 可执行文件路径
  --only <id1,id2>     仅安装/重载指定的插件运行时 ID（逗号分隔）
  --skip-registry      跳过官方商店托管插件，仅安装仓库内本地插件
  --skip-enable-check  跳过 config.json 中 pluginsEnabled 开关检查
  -h, --help           显示此帮助信息
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --paseo-bin)
      [[ $# -ge 2 ]] || { echo "[错误] --paseo-bin 需要参数" >&2; exit 1; }
      PASEO_BIN="$2"
      shift 2
      ;;
    --only)
      [[ $# -ge 2 ]] || { echo "[错误] --only 需要参数" >&2; exit 1; }
      ONLY_FILTER="${ONLY_FILTER:+$ONLY_FILTER,}$2"
      shift 2
      ;;
    --skip-registry)
      SKIP_REGISTRY=1
      shift
      ;;
    --skip-enable-check)
      SKIP_ENABLE_CHECK=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[错误] 未知参数: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
MANIFEST_PATH="$SCRIPT_DIR/plugins.manifest.json"
[[ -f "$MANIFEST_PATH" ]] || { echo "[错误] 缺少清单文件: $MANIFEST_PATH" >&2; exit 1; }

resolve_paseo() {
  if [[ -n "$PASEO_BIN" ]]; then
    if [[ -x "$PASEO_BIN" ]]; then
      printf '%s\n' "$PASEO_BIN"
      return 0
    fi
    echo "[错误] 指定的 Paseo CLI 不存在或不可执行: $PASEO_BIN" >&2
    exit 1
  fi
  if command -v paseo >/dev/null 2>&1; then
    command -v paseo
    return 0
  fi
  local bundled="/Applications/Paseo.app/Contents/Resources/bin/paseo"
  if [[ -x "$bundled" ]]; then
    printf '%s\n' "$bundled"
    return 0
  fi
  echo "[错误] 未找到 paseo 命令。请确认已安装 Paseo Desktop 或 CLI，或通过 --paseo-bin 指定路径。" >&2
  exit 1
}

# Read structured JSON fields with node (preferred) or python3 to avoid extra dependencies.
json_eval() {
  local mode="$1"
  shift
  if command -v node >/dev/null 2>&1; then
    case "$mode" in
      home)
        node -e 'try{const d=JSON.parse(require("fs").readFileSync(0,"utf8"));if(d&&d.home)process.stdout.write(String(d.home));}catch{}'
        ;;
      enabled)
        node -e 'try{const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(d&&d.pluginsEnabled===true?"true":"false");}catch{process.stdout.write("false");}' "$1"
        ;;
      existing)
        node -e 'const fs=require("fs");const list=JSON.parse(fs.readFileSync(0,"utf8")||"[]");for(const item of list){if(!item||!item.id)continue;const kind=item.installation&&item.installation.identity?item.installation.identity.kind||"":"";let p=item.path||"";if(kind==="directory"&&p){try{p=fs.realpathSync(p);}catch{}}console.log([item.id,kind,p].join("\t"));}'
        ;;
      local)
        node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const p of (m.activePlugins?.local||[]))console.log(`${p.id}\t${p.dir}`);' "$1"
        ;;
      registry)
        node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));for(const p of (m.activePlugins?.registry||[]))console.log(`${p.id}\t${p.source}`);' "$1"
        ;;
    esac
  elif command -v python3 >/dev/null 2>&1; then
    case "$mode" in
      home)
        python3 -c 'import json,sys
try:
  d=json.load(sys.stdin)
  if d and d.get("home"): sys.stdout.write(str(d["home"]))
except Exception: pass'
        ;;
      enabled)
        python3 -c 'import json,sys
try:
  with open(sys.argv[1],encoding="utf-8") as f: d=json.load(f)
  sys.stdout.write("true" if d.get("pluginsEnabled") is True else "false")
except Exception: sys.stdout.write("false")' "$1"
        ;;
      existing)
        python3 -c 'import json,os,sys
raw=sys.stdin.read().strip() or "[]"
for item in json.loads(raw):
  if not item or not item.get("id"): continue
  kind=((item.get("installation") or {}).get("identity") or {}).get("kind") or ""
  p=item.get("path") or ""
  if kind=="directory" and p and os.path.exists(p): p=os.path.realpath(p)
  print(item["id"], kind, p, sep="\t")'
        ;;
      local)
        python3 -c 'import json,sys
with open(sys.argv[1],encoding="utf-8") as f: m=json.load(f)
for p in (m.get("activePlugins") or {}).get("local") or []:
  print(p["id"], p["dir"], sep="\t")' "$1"
        ;;
      registry)
        python3 -c 'import json,sys
with open(sys.argv[1],encoding="utf-8") as f: m=json.load(f)
for p in (m.get("activePlugins") or {}).get("registry") or []:
  print(p["id"], p["source"], sep="\t")' "$1"
        ;;
    esac
  else
    echo "[错误] 需要 node 或 python3 来解析 plugins.manifest.json。" >&2
    exit 1
  fi
}

matches_filter() {
  local id="$1"
  [[ -z "$ONLY_FILTER" ]] && return 0
  local IFS=','
  local part trimmed
  for part in $ONLY_FILTER; do
    trimmed="${part#"${part%%[![:space:]]*}"}"
    trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
    [[ "$trimmed" == "$id" ]] && return 0
  done
  return 1
}

PASEO="$(resolve_paseo)"
echo "使用 Paseo CLI: $PASEO"

if [[ "$SKIP_ENABLE_CHECK" -eq 0 ]]; then
  PASEO_HOME="$HOME/.paseo"
  if STATUS_JSON="$("$PASEO" daemon status --json 2>/dev/null)"; then
    DETECTED_HOME="$(printf '%s' "$STATUS_JSON" | json_eval home)"
    [[ -n "$DETECTED_HOME" ]] && PASEO_HOME="$DETECTED_HOME"
  fi
  CONFIG_PATH="$PASEO_HOME/config.json"
  if [[ ! -f "$CONFIG_PATH" ]] || [[ "$(json_eval enabled "$CONFIG_PATH")" != "true" ]]; then
    echo "[已停止] 检测到插件总开关未开启（$CONFIG_PATH 中 pluginsEnabled 不为 true）。" >&2
    echo "插件属于受信任的未沙箱代码，请先在 Paseo 桌面端开启: Settings -> Plugins -> Enable plugins，然后重新运行本脚本。" >&2
    exit 1
  fi
fi

LS_JSON="$("$PASEO" plugin ls --json)" || {
  echo "[错误] 无法读取当前插件列表，请确认 Paseo daemon 正在运行。" >&2
  exit 1
}
EXISTING_TABLE="$(printf '%s' "$LS_JSON" | json_eval existing)"

lookup_existing() {
  local target_id="$1"
  local line eid ekind epath
  while IFS=$'\t' read -r eid ekind epath; do
    if [[ "$eid" == "$target_id" ]]; then
      printf '%s\t%s\n' "$ekind" "$epath"
      return 0
    fi
  done <<< "$EXISTING_TABLE"
  return 1
}

installed=0
reloaded=0
skipped=0
failed=()

echo ""
echo "=== 安装本地目录插件 ==="
while IFS=$'\t' read -r id dir; do
  [[ -n "$id" ]] || continue
  matches_filter "$id" || continue

  plugin_dir="$SCRIPT_DIR/$dir"
  if [[ ! -d "$plugin_dir" ]]; then
    echo "[失败] $id - 找不到目录: $plugin_dir" >&2
    failed+=("$id")
    continue
  fi
  full_dir="$(cd "$plugin_dir" && pwd -P)"

  if existing_info="$(lookup_existing "$id")"; then
    IFS=$'\t' read -r cur_kind cur_path <<< "$existing_info"
    if [[ "$cur_kind" == "directory" && "$cur_path" == "$full_dir" ]]; then
      echo "[重载] $id (已安装于相同目录)"
      if "$PASEO" plugin reload "$id"; then
        reloaded=$((reloaded + 1))
      else
        failed+=("$id")
      fi
    else
      echo "[跳过] $id 已存在但来源不同（$cur_path）。如需替换请先手动执行: paseo plugin remove $id"
      skipped=$((skipped + 1))
    fi
    continue
  fi

  echo "[安装] $id <- $full_dir"
  if "$PASEO" plugin install "$full_dir" --id "$id"; then
    installed=$((installed + 1))
  else
    failed+=("$id")
  fi
done < <(json_eval local "$MANIFEST_PATH")

if [[ "$SKIP_REGISTRY" -eq 0 ]]; then
  echo ""
  echo "=== 安装商店托管插件 ==="
  while IFS=$'\t' read -r id source; do
    [[ -n "$id" ]] || continue
    matches_filter "$id" || continue

    if lookup_existing "$id" >/dev/null; then
      echo "[跳过] $id 已安装（如需升级可执行: paseo plugin update $id）"
      skipped=$((skipped + 1))
      continue
    fi

    echo "[安装] $id <- $source"
    if "$PASEO" plugin install "$source" --id "$id"; then
      installed=$((installed + 1))
    else
      failed+=("$id")
    fi
  done < <(json_eval registry "$MANIFEST_PATH")
else
  echo ""
  echo "已按参数跳过商店托管插件 (--skip-registry)。"
fi

echo ""
echo "=== 当前插件状态 ==="
"$PASEO" plugin ls

echo ""
echo "完成汇总: 新装 $installed 个 | 重载 $reloaded 个 | 跳过 $skipped 个 | 失败 ${#failed[@]} 个"
if [[ "${#failed[@]}" -gt 0 ]]; then
  echo "失败插件: ${failed[*]}" >&2
  echo "请运行 paseo plugin logs <插件ID> 查看具体报错。" >&2
  exit 1
fi

echo "提醒: 思考翻译（paseo-thinking-translate-local）不含 API 密钥，请在 Settings -> Plugins 中重新配置。"
