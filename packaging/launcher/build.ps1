param(
  [string]$OutDir = "",
  [string]$IconPath = ""
)

$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir "..\..")).Path

if (-not $OutDir) { $OutDir = Join-Path $scriptDir "bin" }
if (-not $IconPath) { $IconPath = Join-Path $repoRoot "packaging\assets\mpm-icon.ico" }

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) {
  throw "找不到 .NET Framework 4.8 编译器：$csc"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$exePath = Join-Path $OutDir "MyPhotoMap.exe"
$manifestPath = Join-Path $scriptDir "app.manifest"
$configSrc = Join-Path $scriptDir "MyPhotoMap.exe.config"
$configDst = Join-Path $OutDir "MyPhotoMap.exe.config"

$sources = @(
  (Join-Path $scriptDir "Logger.cs"),
  (Join-Path $scriptDir "LauncherConfig.cs"),
  (Join-Path $scriptDir "BrowserLauncher.cs"),
  (Join-Path $scriptDir "ServerManager.cs"),
  (Join-Path $scriptDir "Updater.cs"),
  (Join-Path $scriptDir "ControlPanelForm.cs"),
  (Join-Path $scriptDir "Program.cs")
)

$args = @(
  "/nologo",
  "/target:winexe",
  "/platform:x64",
  "/optimize+",
  "/utf8output",
  "/out:$exePath",
  "/win32icon:$IconPath",
  "/win32manifest:$manifestPath",
  "/r:System.dll",
  "/r:System.Core.dll",
  "/r:System.Drawing.dll",
  "/r:System.Windows.Forms.dll",
  "/r:System.IO.Compression.dll",
  "/r:System.IO.Compression.FileSystem.dll",
  "/r:System.Web.Extensions.dll"
) + $sources

Write-Host "编译控制程序：$exePath"
& $csc @args
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe 编译失败（退出码 $LASTEXITCODE）"
}

Copy-Item $configSrc $configDst -Force
Write-Host "编译完成：$exePath"
