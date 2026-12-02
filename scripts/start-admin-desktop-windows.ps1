#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'))
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
$settingsLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $SettingsDirectory
try{
$desktopRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\desktop-admin'))
$electronExecutable = Join-Path $desktopRoot 'node_modules\electron\dist\electron.exe'
$clientConfig = Join-Path $SettingsDirectory 'admin-client.json'
if (-not (Test-Path -LiteralPath $clientConfig -PathType Leaf)) { throw 'Run configure-admin-windows.ps1 first.' }
$processInfo = [Diagnostics.ProcessStartInfo]::new($electronExecutable)
$processInfo.UseShellExecute = $false
$processInfo.ArgumentList.Add($desktopRoot)
$processInfo.Environment['KITS_ADMIN_CONFIG'] = $clientConfig
$processInfo.Environment.Remove('ELECTRON_RUN_AS_NODE') | Out-Null
$desktopProcess = [Diagnostics.Process]::Start($processInfo)
$desktopProcess.Dispose()
}finally{Close-KitsnodePublicSettingsLease $settingsLease}
