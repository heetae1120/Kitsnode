#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[string]$OutputDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin/diagnostics/qp1000c'),[switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Output 'inspect-qp1000c-pilot-windows.ps1 [-SettingsDirectory <private settings directory>] [-OutputDirectory <absolute report directory>]';Write-Output 'Fixed QP1000C owner diagnostics only. READ ONLY transaction, no Auth impersonation, no advertising API. Stores one sanitized immutable JSON per invocation.';return}
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory
. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
$qpPilotInfo=$null;$qpPilotChild=$null;$qpPilotLease=$null
try{
 if(-not [IO.Path]::IsPathFullyQualified($OutputDirectory)){throw 'invalid_output_directory'}
 $qpPilotInfo=New-KitsnodeStandaloneProcessInfo -Directory $SettingsDirectory
 $qpPilotInfo.WorkingDirectory=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
 $qpPilotInfo.Environment['KITS_QP_PILOT_DIAGNOSTICS']='readonly_v1';$qpPilotInfo.Environment['KITS_QP_PILOT_OUTPUT']=[IO.Path]::GetFullPath($OutputDirectory)
 $qpPilotInfo.ArgumentList.Clear();$qpPilotInfo.ArgumentList.Add((Join-Path $PSScriptRoot 'inspect-qp1000c-pilot.mjs'))
 $qpPilotLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $SettingsDirectory
 $qpPilotChild=[Diagnostics.Process]::Start($qpPilotInfo)
 $qpPilotInfo.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null
 $qpPilotOutput=$qpPilotChild.StandardOutput.ReadToEndAsync();$qpPilotErrors=$qpPilotChild.StandardError.ReadToEndAsync()
 if(-not $qpPilotChild.WaitForExit(25000)){$qpPilotChild.Kill();throw 'diagnostics_timeout'}
 $text=$qpPilotOutput.GetAwaiter().GetResult();$null=$qpPilotErrors.GetAwaiter().GetResult()
 if($text.Length -gt 32768){throw 'diagnostics_report_oversize'}
 # Forward the already sanitized JSON verbatim; do not rewrite timestamps.
 $value=$text|ConvertFrom-Json
 if($value.ok -isnot [bool] -or $value.readOnly -ne $true -or $value.requestsAdvertising -ne $false){throw 'invalid_diagnostics_report'}
 Write-Output $text.Trim();exit $qpPilotChild.ExitCode
}catch{Write-Output '{"ok":false,"code":"qp_readonly_diagnostics_unavailable","readOnly":true,"requestsAdvertising":false}';exit 1}
finally{if($null -ne $qpPilotInfo){$qpPilotInfo.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null};if($null -ne $qpPilotChild){if(-not $qpPilotChild.HasExited){$qpPilotChild.Kill()};$qpPilotChild.Dispose()};Close-KitsnodePublicSettingsLease $qpPilotLease}
