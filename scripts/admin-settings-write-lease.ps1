#requires -Version 7.0
param([Parameter(Mandatory)][string]$SettingsDirectory)
$ErrorActionPreference='Stop';$guard=$null
try{
 . (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
 Assert-KitsnodeSettingsPath $SettingsDirectory -Directory
 $filename=Join-Path $SettingsDirectory '.operations.guard'
 if(Test-Path -LiteralPath $filename){Assert-KitsnodeSettingsPath $filename}
 $guard=[IO.File]::Open($filename,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::Read)
 Write-Output '{"ok":true,"phase":"leased"}'
 # EOF means the owning Node process exited, even after a forced termination.
 $null=[Console]::ReadLine()
}catch{Write-Output '{"ok":false,"phase":"blocked"}';exit 1}
finally{if($null -ne $guard){$guard.Dispose()}}
