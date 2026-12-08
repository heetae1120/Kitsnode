#requires -Version 7.0
param([switch]$Apply,[string]$SourceSha256,[string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'))
$ErrorActionPreference='Stop'
$enrollmentApply=[bool]$Apply;$enrollmentSha=$SourceSha256
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory
$info=New-KitsnodeStandaloneProcessInfo -Directory $SettingsDirectory
$info.ArgumentList.Clear();$info.ArgumentList.Add((Join-Path $PSScriptRoot 'update-online-enrollment.mjs'))
if($enrollmentApply){if($enrollmentSha -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_review'};$info.Environment['KITS_ONLINE_ENROLLMENT_APPLY']='reviewed';$info.Environment['KITS_ONLINE_ENROLLMENT_SHA256']=$enrollmentSha}
$child=[Diagnostics.Process]::Start($info)
$info.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null
$output=$child.StandardOutput.ReadToEndAsync();$errors=$child.StandardError.ReadToEndAsync()
try{if(-not $child.WaitForExit(30000)){$child.Kill();throw 'update_timeout'};$text=$output.GetAwaiter().GetResult();$null=$errors.GetAwaiter().GetResult();if($text.Length -gt 4096){throw 'invalid_report'};Write-Output $text;exit $child.ExitCode}finally{$child.Dispose()}
