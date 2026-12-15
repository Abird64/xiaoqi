#requires -Version 5.1
<#
  小栖步数 · 一键重装脚本
  ============================================================
  把「构建 → 安装 → 启动 → 看日志」串成一条命令，
  解决"手机上跑的不是最新代码"的问题。

  前置：
    - JDK 17+（构建需要）
    - Android SDK：platform android-34 + build-tools 34.x + platform-tools（adb）
    - 设备已连接（USB 调试已开，或已 adb connect 无线连接）

  用法（在 android 目录下）：
    powershell -ExecutionPolicy Bypass -File tools\rebuild-install.ps1
    powershell ... -SkipBuild                 # 不重新构建，直接装现有 APK
    powershell ... -Serial emulator-5554      # 指定设备（多设备时必须）
    powershell ... -Log                       # 装完跟随 XiaoqiSteps 日志
    powershell ... -NoStart                   # 装完不自动打开 App
    powershell ... -VersionName 1.1.0 -VersionCode 2
#>
param(
    [string]$Serial = "",
    [switch]$SkipBuild,
    [switch]$NoStart,
    [switch]$Log,
    [string]$VersionName = "1.0.0",
    [int]$VersionCode = 1
)

$ErrorActionPreference = "Stop"

$scriptDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$androidDir = Split-Path -Parent $scriptDir
$package    = "com.xiaoqi.steps"
$activity   = "$package/.MainActivity"
$apkPath    = Join-Path $androidDir "release\xiaoqi-steps-$VersionName.apk"

function Write-Step([string]$text) {
    Write-Host ""
    Write-Host "==> $text" -ForegroundColor Cyan
}

function Fail([string]$text) {
    Write-Host ""
    Write-Host "[失败] $text" -ForegroundColor Red
    exit 1
}

# ---------- 1. 找 adb ----------
function Find-Adb {
    $candidates = @()
    if ($env:ANDROID_HOME)     { $candidates += (Join-Path $env:ANDROID_HOME "platform-tools\adb.exe") }
    if ($env:ANDROID_SDK_ROOT) { $candidates += (Join-Path $env:ANDROID_SDK_ROOT "platform-tools\adb.exe") }
    $candidates += (Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe")
    foreach ($root in @("C:\Android\Sdk", "D:\Android\Sdk", "P:\Android\Sdk", "D:\Android\android-sdk")) {
        $candidates += (Join-Path $root "platform-tools\adb.exe")
    }
    foreach ($c in $candidates) {
        if ($c -and (Test-Path $c)) { return $c }
    }
    $cmd = Get-Command adb.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

$adb = Find-Adb
if (-not $adb) {
    Fail @"
找不到 adb（Android SDK Platform-Tools）。
请先安装 Android SDK 的 Platform-Tools，并设置环境变量 ANDROID_HOME，例如：
  setx ANDROID_HOME "D:\Android\Sdk"
装好后重开终端再运行本脚本。
"@
}
Write-Host "adb: $adb" -ForegroundColor DarkGray

# ---------- 2. 构 建 ----------
if ($SkipBuild) {
    Write-Step "跳过构建（-SkipBuild）"
    if (-not (Test-Path $apkPath)) {
        Fail "找不到现成 APK：$apkPath`n去掉 -SkipBuild 重新构建，或检查 -VersionName 是否与已有产物一致。"
    }
} else {
    Write-Step "构建 APK（免 Gradle：aapt2 → javac → d8 → zipalign → apksigner）"
    $buildScript = Join-Path $scriptDir "build-apk.ps1"
    if (-not (Test-Path $buildScript)) { Fail "找不到构建脚本：$buildScript" }
    & powershell -NoProfile -ExecutionPolicy Bypass -File $buildScript `
        -VersionName $VersionName -VersionCode $VersionCode
    if ($LASTEXITCODE -ne 0) { Fail "构建失败（exit $LASTEXITCODE）。往上翻日志看是哪一步。" }
    if (-not (Test-Path $apkPath)) { Fail "构建结束但没找到 APK：$apkPath" }
}

$apkInfo = Get-Item $apkPath
Write-Host ("APK: {0}  ({1:N0} 字节)" -f $apkInfo.FullName, $apkInfo.Length) -ForegroundColor DarkGray

# ---------- 3. 找设备 ----------
Write-Step "检查设备连接"
$devicesRaw = & $adb devices 2>&1 | Out-String
$lines = $devicesRaw -split "`r?`n"
$online = @()
foreach ($line in $lines) {
    if ($line -match "^\s*(\S+)\s+device\s*$") { $online += $matches[1] }
    elseif ($line -match "^\s*(\S+)\s+unauthorized\s*$") {
        Fail "设备 $($matches[1]) 未授权：请在手机上点「允许 USB 调试」，然后重跑。"
    }
}

if ($online.Count -eq 0) {
    Fail @"
没有检测到已连接的设备。三选一：
 1) USB：数据线连电脑 → 手机「开发者选项」打开「USB 调试」→ 手机上点「允许」
 2) 无线：先插线执行  adb tcpip 5555  → 拔线  →  adb connect 手机IP:5555
 3) 模拟器：先在 Android Studio 的 Device Manager 里启动一个 AVD
"@
}

if ($Serial -and ($online -notcontains $Serial)) {
    Fail "指定的设备 $Serial 不在线。当前在线：$($online -join ', ')"
}
if (-not $Serial) {
    if ($online.Count -gt 1) {
        Fail "检测到多台设备：$($online -join ', ')`n请用 -Serial <序列号> 指定一台。"
    }
    $Serial = $online[0]
}
Write-Host "目标设备: $Serial" -ForegroundColor DarkGray

# ---------- 4. 安 装 ----------
Write-Step "安装（adb install -r，覆盖安装，保留已填的地址/令牌）"
$installRaw = & $adb -s $Serial install -r $apkPath 2>&1 | Out-String
Write-Host $installRaw.Trim() -ForegroundColor DarkGray
if ($installRaw -notmatch "Success") {
    if ($installRaw -match "INSTALL_FAILED_UPDATE_INCOMPATIBLE") {
        Fail "签名不一致，无法覆盖安装。旧包可能来自另一台机器构建。`n可执行：adb -s $Serial uninstall $package  然后重跑（注意：会清空 App 里已填的配置）。"
    }
    Fail "安装失败，见上面的 adb 输出。"
}

# ---------- 5. 启 动 ----------
if (-not $NoStart) {
    Write-Step "启动 App"
    & $adb -s $Serial shell am start -n $activity 2>&1 | Out-Null
}
else {
    Write-Step "跳过启动（-NoStart）"
}

# ---------- 6. 日志 ----------
if ($Log) {
    Write-Step "跟随日志（Ctrl+C 退出）"
    & $adb -s $Serial logcat -s XiaoqiSteps
}

# ---------- 收尾提示 ----------
Write-Host ""
Write-Host "完成。下一步：" -ForegroundColor Green
if ($Serial -like "emulator-*") {
    Write-Host "  模拟器里打开 App → 设置 → 电脑地址填  http://10.0.2.2:8000"
}
else {
    Write-Host "  手机上打开 App → 设置 → 电脑地址填  http://<电脑局域网IP>:8000"
}
Write-Host "  令牌：浏览器打开 http://127.0.0.1:8000/api/token 复制，或点 App 里「自动获取令牌」"
Write-Host ""
