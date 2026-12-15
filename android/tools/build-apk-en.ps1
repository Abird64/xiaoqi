#requires -Version 5.1
<#
  小栖步数 · 在英文路径下构建 APK
  ------------------------------------------------
  为什么需要这个：
    Android 的 aapt2 无法处理含中文的目录名，构建时会报
      error: failed to open directory: 系统找不到指定的文件。 (2)
    而本仓库经常放在 P:\小栖\... 这类中文目录里。

  做法：
    把 app/ 与 tools/ 同步到一个固定的英文工作目录（默认
    %LOCALAPPDATA%\XiaoqiBuild\android），在那里跑 build-apk.ps1，
    再把产出的 APK 拷回仓库的 release/。

  签名一致性：
    工作目录里的 build\xiaoqi-debug.keystore 会被保留，所以同一台电脑、
    同一个工作目录多次构建，签名不变，可以直接覆盖安装。
    注意：它与仓库里 release\xiaoqi-steps-1.0.0.apk 的签名**不同**
    （那个是别的机器签的），第一次装到已装过该 APK 的手机上，
    需要先卸载旧版，否则会报 INSTALL_FAILED_UPDATE_INCOMPATIBLE。

  用法：
    powershell -ExecutionPolicy Bypass -File tools\build-apk-en.ps1
    powershell ... -VersionName 1.1.0 -VersionCode 2
#>
param(
    [string]$VersionName = "1.0.0",
    [int]$VersionCode = 1,
    [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version 2.0

function Write-Step([string]$text) {
    Write-Host ""
    Write-Host "==> $text" -ForegroundColor Cyan
}

function Sync-Dir([string]$source, [string]$target) {
    $robocopy = Join-Path $env:SystemRoot "System32\robocopy.exe"
    if (-not (Test-Path $robocopy)) {
        throw "找不到 robocopy.exe，无法建立英文构建目录。"
    }
    & $robocopy $source $target /MIR /NFL /NDL /NJH /NJS /NC /NS /NP | Out-Null
    # robocopy 的 0~7 都是成功，>=8 才是失败
    if ($LASTEXITCODE -ge 8) {
        throw "同步失败（robocopy exit $LASTEXITCODE）：$source -> $target"
    }
}

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$mirrorRoot = Join-Path $env:LOCALAPPDATA "XiaoqiBuild\android"
$mirrorRelease = Join-Path $mirrorRoot "release"
$realRelease = if ($OutputDir) { $OutputDir } else { Join-Path $root "release" }

Write-Host "小栖步数 · 英文路径构建" -ForegroundColor Green
Write-Host "  源码   : $root"
Write-Host "  构建处 : $mirrorRoot"
Write-Host "  产物   : $realRelease"
Write-Host "  版本   : $VersionName ($VersionCode)"

Write-Step "同步源码到英文目录（保留签名证书）"
New-Item -ItemType Directory -Force $mirrorRoot | Out-Null
Sync-Dir (Join-Path $root "app") (Join-Path $mirrorRoot "app")
Sync-Dir (Join-Path $root "tools") (Join-Path $mirrorRoot "tools")

Write-Step "构建 APK"
$buildScript = Join-Path $mirrorRoot "tools\build-apk.ps1"
if (-not (Test-Path $buildScript)) {
    throw "镜像目录缺少 tools\build-apk.ps1"
}
& $buildScript -VersionName $VersionName -VersionCode $VersionCode -OutputDir $mirrorRelease

$apkName = "xiaoqi-steps-$VersionName.apk"
$builtApk = Join-Path $mirrorRelease $apkName
if (-not (Test-Path $builtApk)) {
    throw "构建结束但没找到 APK：$builtApk"
}

Write-Step "拷回仓库"
New-Item -ItemType Directory -Force $realRelease | Out-Null
Copy-Item $builtApk (Join-Path $realRelease $apkName) -Force
$info = Join-Path $mirrorRelease "BUILD-INFO.txt"
# 刻意不把 BUILD-INFO.txt 拷回仓库：release/ 里那一份描述的是已提交的历史产物，
# 属被 git 跟踪的记录，不能因为本地构建就被改掉。本次构建的元信息留在工作目录里。

$size = [math]::Round((Get-Item (Join-Path $realRelease $apkName)).Length / 1KB, 1)
Write-Host ""
Write-Host "完成：$(Join-Path $realRelease $apkName)（$size KB）" -ForegroundColor Green
Write-Host "签名证书：$(Join-Path $mirrorRoot 'build\xiaoqi-debug.keystore')" -ForegroundColor DarkGray
