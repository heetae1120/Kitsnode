#requires -Version 7.0
param([Parameter(Mandatory)][string]$ManifestPath)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'autostart-common.ps1')
$job=$null;$server=$null;$desktop=$null;$settingsLease=$null;$bundleLocks=[Collections.Generic.List[IO.FileStream]]::new();$stage='manifest'
function Write-KitsnodeAutostartStatus {
 param([ValidateSet('starting','ready','stopped','blocked')][string]$State,[string]$Reason)
 try{$directory=[IO.Path]::GetDirectoryName($ManifestPath);Assert-KitsnodeAutostartDirectory $directory;$target=Join-Path $directory 'launch-status.json';if((Test-Path -LiteralPath $target) -and -not(Test-KitsnodeAutostartStatusFile $target)){return};
  $value=[ordered]@{version=1;state=$State;reason=$Reason;updatedAtMs=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()};$temporary=Join-Path $directory ('status-'+[Guid]::NewGuid().ToString('N')+'.tmp');$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($value|ConvertTo-Json -Compress));$stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None);try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()};[IO.File]::Move($temporary,$target,$true)
 }catch{}
}
function Get-KitsnodeAutostartHealth {
 param($Plan)
 $info=[Diagnostics.ProcessStartInfo]::new($Plan.nodeExecutable);$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true;$info.ArgumentList.Add((Join-Path $PSScriptRoot 'autostart-health.mjs'));$info.Environment['KITS_AUTOSTART_CLIENT']=Join-Path $Plan.settingsDirectory 'admin-client.json'
 foreach($name in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','KITS_AUTOBID_DATABASE_URL','KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID')){$info.Environment.Remove($name)|Out-Null}
 $child=[Diagnostics.Process]::Start($info)
 try{$text=$child.StandardOutput.ReadToEndAsync();$errors=$child.StandardError.ReadToEndAsync();if(-not $child.WaitForExit(5000)){$child.Kill();throw 'health_timeout'};$output=$text.GetAwaiter().GetResult();$null=$errors.GetAwaiter().GetResult();if($output.Length -gt 1024){throw 'invalid_health'};$value=$output|ConvertFrom-Json;if($value.status -notin @('absent','healthy')){throw 'health_unavailable'};return $value.status}finally{$child.Dispose()}
}
try{
 if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($ManifestPath)){throw 'invalid_manifest'}
 Assert-KitsnodeAutostartManifestFile $ManifestPath
 Write-KitsnodeAutostartStatus starting 'manifest'
 $settingsDirectory=[IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($ManifestPath));$data=Invoke-KitsnodeAutostartPlan -SettingsDirectory $settingsDirectory -Action verify -ManifestPath $ManifestPath
 $plan=$data.plan;$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 . (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
 $settingsLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $settingsDirectory
 if($plan.ownerSid -cne $sid -or $plan.repositoryRoot -cne [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')) -or $plan.settingsDirectory -cne $settingsDirectory){throw 'invalid_identity'}
 foreach($file in $plan.files){$handle=[IO.File]::Open($file.path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$bundleLocks.Add($handle);$observed=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($handle)).ToLowerInvariant();if($observed -cne $file.sha256){throw 'changed_bundle'}}
 Add-Type -Path (Join-Path $PSScriptRoot 'autostart-job.cs')
 $identity=([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($sid)))).Substring(0,16).ToLowerInvariant()
 $stage='job';$job=[KitsnodeAutostartJob]::new($identity)
 $stage='server_preflight'
 if((Get-KitsnodeAutostartHealth $plan) -cne 'absent'){throw 'existing_server'}
 . (Join-Path $PSScriptRoot 'start-admin-server-windows.ps1') -SettingsDirectory $settingsDirectory
 function Start-KitsnodeAutostartServer {
  $info=New-KitsnodeAdminServerProcessInfo -SettingsDirectory $settingsDirectory
  if($info.FileName -cne $plan.nodeExecutable){throw 'changed_node'}
  try{return $job.Start($info.FileName,[string[]]@($info.ArgumentList),$info.Environment,$plan.repositoryRoot,$true)}finally{foreach($name in @('KITS_AUTOBID_DATABASE_URL','KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID')){$info.Environment.Remove($name)|Out-Null}}
 }
 $stage='server_launch';$server=Start-KitsnodeAutostartServer
 function Wait-KitsnodeAutostartReady {
  $deadline=[DateTime]::UtcNow.AddSeconds(20)
  while([DateTime]::UtcNow -lt $deadline){if($null -ne $desktop -and $desktop.HasExited){return $false};if($server.HasExited){throw 'server_start_failed'};if((Get-KitsnodeAutostartHealth $plan) -ceq 'healthy'){return $true};Start-Sleep -Milliseconds 500}
  throw 'server_readiness_timeout'
 }
 $stage='server_readiness';if(-not(Wait-KitsnodeAutostartReady)){throw 'server_not_ready'}
 $desktopRoot=Join-Path $plan.repositoryRoot 'desktop-admin';$desktopInfo=[Diagnostics.ProcessStartInfo]::new((Join-Path $desktopRoot 'node_modules\electron\dist\electron.exe'));$desktopInfo.ArgumentList.Add($desktopRoot);$desktopInfo.Environment['KITS_ADMIN_CONFIG']=Join-Path $settingsDirectory 'admin-client.json'
 foreach($name in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','ELECTRON_RUN_AS_NODE','KITS_AUTOBID_DATABASE_URL','KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID')){$desktopInfo.Environment.Remove($name)|Out-Null}
 $stage='desktop_launch';$desktop=$job.Start($desktopInfo.FileName,[string[]]@($desktopInfo.ArgumentList),$desktopInfo.Environment,$desktopRoot,$false);Write-KitsnodeAutostartStatus ready 'none'
 $restarts=0
 while(-not $desktop.Wait(1000)){
  if($server.HasExited){$stage='restart_limit';if($restarts -ge 3){throw 'restart_limit'};$server.Dispose();$restarts++;Start-Sleep -Seconds ([Math]::Pow(2,$restarts-1));if($desktop.HasExited){break};if((Get-KitsnodeAutostartHealth $plan) -cne 'absent'){throw 'server_conflict'};$server=Start-KitsnodeAutostartServer;if(-not(Wait-KitsnodeAutostartReady)){break};Write-KitsnodeAutostartStatus ready 'none'}
 }
 Write-KitsnodeAutostartStatus stopped 'none'
}catch{Write-KitsnodeAutostartStatus blocked $stage;Write-Output '{"ok":false,"code":"autostart_launch_blocked"}';exit 1}
finally{if($null -ne $job){$job.Dispose()};if($null -ne $desktop){$desktop.Dispose()};if($null -ne $server){$server.Dispose()};foreach($handle in $bundleLocks){$handle.Dispose()};if($null -ne $settingsLease){Close-KitsnodePublicSettingsLease $settingsLease}}
