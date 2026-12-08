#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[string]$InstallRoot=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'),[string]$SnapshotPath=(Join-Path $PSScriptRoot '../docs/pilots/supervisor-report-20261204-maintenance.json'),[string]$RuleId,[ValidateSet('pause','restore')][string]$Action='pause',[string]$ExpectedReleaseSha256,[switch]$Apply,[switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Output 'manage-maintenance-rule-windows.ps1 -RuleId <snapshot rule UUID> -ExpectedReleaseSha256 <reviewed installed SHA> [-Action pause|restore] [-SnapshotPath <snapshot>] [-Apply]';Write-Output 'Default is read-only preview. Owner pause supports snapshot rules. Restore supports legacy rules only; saved-profile rules require authenticated UI ON. No advertising PUT.';return}
$maintenanceApplyRequested=[bool]$Apply
if($RuleId -cnotmatch '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' -or $ExpectedReleaseSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'explicit_rule_and_release_required'}
$SnapshotPath=[IO.Path]::GetFullPath($SnapshotPath)
. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
Assert-KitsnodeSettingsPath $SnapshotPath
$snapshot=Get-Content -Raw -LiteralPath $SnapshotPath|ConvertFrom-Json
$snapshotRules=@($snapshot.rules|Where-Object{$_.id -ceq $RuleId})
if($snapshot.schemaVersion -ne 1 -or $snapshotRules.Count -ne 1 -or $snapshotRules[0].running -ne $true){throw 'snapshot_running_rule_required'}
if($Action -ceq 'restore' -and @($snapshot.selectedProfiles|Where-Object{$_.connection_id -ceq $snapshotRules[0].connection_id -and $_.group_id -ceq $snapshotRules[0].group_id}).Count){throw 'profile_restore_requires_authenticated_ui'}
$maintenanceServerInfo=$null
if($Action -ceq 'restore'){
 . (Join-Path $PSScriptRoot 'start-admin-server-windows.ps1') -SettingsDirectory $SettingsDirectory
 $maintenanceServerInfo=New-KitsnodeAdminServerProcessInfo -SettingsDirectory $SettingsDirectory
}
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory
$maintenanceInfo=New-KitsnodeStandaloneProcessInfo -Directory $SettingsDirectory
$maintenanceInfo.WorkingDirectory=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if($Action -ceq 'restore'){foreach($name in @('KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID','KITS_AUTOBID_WORKER_DATABASE_URL','KITS_ADMIN_WORKER_OPERATION_ID')){if(-not $maintenanceServerInfo.Environment.ContainsKey($name)){throw 'protected_restore_credential_unavailable'};$maintenanceInfo.Environment[$name]=$maintenanceServerInfo.Environment[$name]}}
$maintenanceInfo.Environment['KITS_MAINTENANCE_RULE_TOOL']='reviewed_snapshot_rule';$maintenanceInfo.Environment['KITS_MAINTENANCE_RULE_ID']=$RuleId;$maintenanceInfo.Environment['KITS_MAINTENANCE_ACTION']=$Action
$maintenanceInfo.Environment['KITS_MAINTENANCE_SETTINGS']=$SettingsDirectory;$maintenanceInfo.Environment['KITS_MAINTENANCE_INSTALL']=$InstallRoot;$maintenanceInfo.Environment['KITS_MAINTENANCE_SNAPSHOT']=$SnapshotPath;$maintenanceInfo.Environment['KITS_MAINTENANCE_EXPECTED_RELEASE']=$ExpectedReleaseSha256
$maintenanceInfo.Environment.Remove('KITS_MAINTENANCE_APPLY')|Out-Null;if($maintenanceApplyRequested){$maintenanceInfo.Environment['KITS_MAINTENANCE_APPLY']='reviewed_change'}
$maintenanceInfo.ArgumentList.Clear();$maintenanceInfo.ArgumentList.Add((Join-Path $PSScriptRoot 'maintenance-rule-runner.mjs'))
$maintenanceLease=$null;$maintenanceChild=$null
try{
 $maintenanceLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $SettingsDirectory
 $maintenanceChild=[Diagnostics.Process]::Start($maintenanceInfo)
 foreach($name in @('KITS_AUTOBID_DATABASE_URL','KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID','KITS_AUTOBID_WORKER_DATABASE_URL','KITS_ADMIN_RANK_COLLECTOR_SECRET')){$maintenanceInfo.Environment.Remove($name)|Out-Null;if($null -ne $maintenanceServerInfo){$maintenanceServerInfo.Environment.Remove($name)|Out-Null}}
 $stdout=$maintenanceChild.StandardOutput.ReadToEndAsync();$stderr=$maintenanceChild.StandardError.ReadToEndAsync();if(-not $maintenanceChild.WaitForExit(120000)){$maintenanceChild.Kill();throw 'maintenance_timeout'}
 $result=$stdout.GetAwaiter().GetResult();$null=$stderr.GetAwaiter().GetResult();if($result.Length -gt 16384){throw 'maintenance_report_oversize'};Write-Output $result;exit $maintenanceChild.ExitCode
}finally{if($null -ne $maintenanceChild){if(-not $maintenanceChild.HasExited){$maintenanceChild.Kill()};$maintenanceChild.Dispose()};Close-KitsnodePublicSettingsLease $maintenanceLease}
