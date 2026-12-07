param(
  [string]$PaseoBin = "",
  [string[]]$Only = @(),
  [switch]$SkipRegistry,
  [switch]$SkipEnableCheck,
  [switch]$AllowTempPath
)

$ErrorActionPreference = "Stop"

function Resolve-PaseoCli {
  param([string]$ExplicitPath)

  if ($ExplicitPath -ne "") {
    if (Test-Path -LiteralPath $ExplicitPath) {
      return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }
    throw "指定的 Paseo CLI 不存在: $ExplicitPath"
  }

  $cmd = Get-Command paseo -ErrorAction SilentlyContinue
  if ($null -ne $cmd) {
    return $cmd.Source
  }

  $candidates = @(
    (Join-Path $env:ProgramFiles "Paseo\resources\bin\paseo.cmd"),
    (Join-Path $env:LOCALAPPDATA "Programs\Paseo\resources\bin\paseo.cmd")
  )
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) {
      return $candidate
    }
  }

  throw "未找到 paseo 命令。请确认已安装 Paseo Desktop 或 CLI，或通过 -PaseoBin 指定 paseo.cmd 路径。"
}

function Normalize-DirPath {
  param([string]$PathValue)
  if ([string]::IsNullOrWhiteSpace($PathValue)) {
    return ""
  }
  return ([System.IO.Path]::GetFullPath($PathValue)).TrimEnd("\", "/").ToLowerInvariant()
}

$rootDir = (Resolve-Path -LiteralPath $PSScriptRoot).Path

if (-not $AllowTempPath) {
  $tempNorm = Normalize-DirPath $env:TEMP
  $rootNorm = Normalize-DirPath $rootDir
  if ($tempNorm -ne "" -and ($rootNorm -eq $tempNorm -or $rootNorm.StartsWith($tempNorm + "\"))) {
    Write-Host "[错误] 当前目录位于临时文件夹 ($rootDir)。" -ForegroundColor Red
    Write-Host "请先将压缩包完整解压到固定目录（例如 C:\Users\$env:USERNAME\PaseoPlugins），再运行本脚本。" -ForegroundColor Yellow
    Write-Host "如确需在此路径安装，可附加参数 -AllowTempPath。" -ForegroundColor Yellow
    exit 1
  }
}

$paseo = Resolve-PaseoCli -ExplicitPath $PaseoBin
Write-Host "使用 Paseo CLI: $paseo" -ForegroundColor Cyan

# Check global pluginsEnabled flag without modifying config.json silently.
if (-not $SkipEnableCheck) {
  $paseoHome = Join-Path $env:USERPROFILE ".paseo"
  try {
    $statusJson = & $paseo daemon status --json 2>$null
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace(($statusJson -join ""))) {
      $statusObj = ($statusJson -join "`n") | ConvertFrom-Json
      if ($null -ne $statusObj.home -and $statusObj.home -ne "") {
        $paseoHome = [string]$statusObj.home
      }
    }
  } catch {
    # Fall back to default ~/.paseo when status probe fails.
  }

  $configPath = Join-Path $paseoHome "config.json"
  $pluginsEnabled = $false
  if (Test-Path -LiteralPath $configPath) {
    try {
      $cfg = (Get-Content -LiteralPath $configPath -Raw -Encoding UTF8) | ConvertFrom-Json
      if ($cfg.pluginsEnabled -eq $true) {
        $pluginsEnabled = $true
      }
    } catch {
      Write-Host "[警告] 无法解析 $configPath，请手动确认 pluginsEnabled 已开启。" -ForegroundColor Yellow
    }
  }

  if (-not $pluginsEnabled) {
    Write-Host "[已停止] 检测到插件总开关未开启（$configPath 中 pluginsEnabled 不为 true）。" -ForegroundColor Red
    Write-Host "插件属于受信任的未沙箱代码，请先在 Paseo 桌面端开启: Settings -> Plugins -> Enable plugins，然后重新运行本脚本。" -ForegroundColor Yellow
    exit 1
  }
}

$manifestPath = Join-Path $rootDir "plugins.manifest.json"
if (-not (Test-Path -LiteralPath $manifestPath)) {
  throw "缺少清单文件: $manifestPath"
}
$manifest = (Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8) | ConvertFrom-Json

# Read currently installed plugins for idempotent install/reload.
$existingById = @{}
$lsRaw = & $paseo plugin ls --json
if ($LASTEXITCODE -ne 0) {
  throw "无法读取当前插件列表，请确认 Paseo daemon 正在运行。"
}
$lsText = ($lsRaw -join "`n").Trim()
if ($lsText -ne "" -and $lsText -ne "[]") {
  $parsed = @($lsText | ConvertFrom-Json)
  foreach ($item in $parsed) {
    if ($null -ne $item.id) {
      $existingById[[string]$item.id] = $item
    }
  }
}

# Normalize optional -Only filter (supports comma-separated string or array).
$filterSet = @{}
$hasFilter = $false
foreach ($entry in $Only) {
  foreach ($part in ($entry -split ",")) {
    $trimmed = $part.Trim()
    if ($trimmed -ne "") {
      $filterSet[$trimmed] = $true
      $hasFilter = $true
    }
  }
}

$installed = 0
$reloaded = 0
$skipped = 0
$failed = @()

Write-Host "`n=== 安装本地目录插件 ===" -ForegroundColor Cyan
foreach ($plugin in @($manifest.activePlugins.local)) {
  $id = [string]$plugin.id
  if ($hasFilter -and -not $filterSet.ContainsKey($id)) {
    continue
  }

  $pluginDir = Join-Path $rootDir ([string]$plugin.dir)
  if (-not (Test-Path -LiteralPath $pluginDir)) {
    Write-Host "[失败] $id - 找不到目录: $pluginDir" -ForegroundColor Red
    $failed += $id
    continue
  }
  $fullDir = (Resolve-Path -LiteralPath $pluginDir).Path

  if ($existingById.ContainsKey($id)) {
    $cur = $existingById[$id]
    $curKind = ""
    if ($null -ne $cur.installation -and $null -ne $cur.installation.identity) {
      $curKind = [string]$cur.installation.identity.kind
    }
    if ($curKind -eq "directory" -and (Normalize-DirPath ([string]$cur.path)) -eq (Normalize-DirPath $fullDir)) {
      Write-Host "[重载] $id (已安装于相同目录)" -ForegroundColor Green
      & $paseo plugin reload $id
      if ($LASTEXITCODE -eq 0) {
        $reloaded += 1
      } else {
        $failed += $id
      }
      continue
    }

    Write-Host "[跳过] $id 已存在但来源不同（$($cur.path)）。如需替换请先手动执行: paseo plugin remove $id" -ForegroundColor Yellow
    $skipped += 1
    continue
  }

  Write-Host "[安装] $id <- $fullDir" -ForegroundColor Green
  & $paseo plugin install $fullDir --id $id
  if ($LASTEXITCODE -eq 0) {
    $installed += 1
  } else {
    $failed += $id
  }
}

if (-not $SkipRegistry) {
  Write-Host "`n=== 安装商店托管插件 ===" -ForegroundColor Cyan
  foreach ($plugin in @($manifest.activePlugins.registry)) {
    $id = [string]$plugin.id
    $source = [string]$plugin.source
    if ($hasFilter -and -not $filterSet.ContainsKey($id)) {
      continue
    }

    if ($existingById.ContainsKey($id)) {
      Write-Host "[跳过] $id 已安装（如需升级可执行: paseo plugin update $id）" -ForegroundColor Yellow
      $skipped += 1
      continue
    }

    Write-Host "[安装] $id <- $source" -ForegroundColor Green
    & $paseo plugin install $source --id $id
    if ($LASTEXITCODE -eq 0) {
      $installed += 1
    } else {
      $failed += $id
    }
  }
} else {
  Write-Host "`n已按参数跳过商店托管插件 (-SkipRegistry)。" -ForegroundColor Yellow
}

Write-Host "`n=== 当前插件状态 ===" -ForegroundColor Cyan
& $paseo plugin ls

Write-Host "`n完成汇总: 新装 $installed 个 | 重载 $reloaded 个 | 跳过 $skipped 个 | 失败 $($failed.Count) 个" -ForegroundColor Cyan
if ($failed.Count -gt 0) {
  Write-Host "失败插件: $($failed -join ', ')" -ForegroundColor Red
  Write-Host "请运行 paseo plugin logs <插件ID> 查看具体报错。" -ForegroundColor Yellow
  exit 1
}

Write-Host "提醒: 思考翻译（paseo-thinking-translate-local）未打包 API 密钥，请在 Settings -> Plugins 中重新配置。" -ForegroundColor Yellow
exit 0
