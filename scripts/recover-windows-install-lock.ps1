#requires -Version 7.0
param([string]$InstallRoot=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'),[string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[switch]$Apply,[string]$ReviewDigest,[long]$ReviewedAtMs,[Alias('?')][switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Host 'recover-windows-install-lock.cmd [-InstallRoot <directory>] [-SettingsDirectory <directory>] [-Apply -ReviewDigest <reviewed digest> -ReviewedAtMs <timestamp>]';Write-Host 'Default preview. Recovers only a known, ownerless installation lock. No program start, settings, credentials, database or advertising changes.';return}

function Get-KitsnodeInstallRecoveryHostState {
 param([string]$InstallDirectory,[string]$SettingsDirectory)
 try{
  $roots=@($InstallDirectory,$SettingsDirectory,[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')));$busy=$false
  foreach($process in @(Get-CimInstance Win32_Process -ErrorAction Stop)){
   if($process.ProcessId -eq $PID){continue};$name=[string]$process.Name;$command=[string]$process.CommandLine;$executable=[string]$process.ExecutablePath
   if($name -ieq 'KitsnodeAdmin.exe'){$busy=$true;continue}
   if($name -notmatch '^(node|electron|pwsh|powershell)\.exe$'){continue}
   if(-not $command -or -not $executable){throw 'process_metadata_unavailable'}
   if($command -match '(admin-server\.mjs|run-admin-installed-windows\.ps1|run-admin-autostart-windows\.ps1|run-installed-autostart-windows\.ps1|start-admin-server-windows\.ps1)'){$busy=$true;continue}
   $related=$false;foreach($root in $roots){if(($command -and $command.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0) -or ($executable -and $executable.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0)){$related=$true}}
   if($related -and ($name -ieq 'electron.exe' -or -not $command)){$busy=$true}
  }
  $activeTask=$false;foreach($task in @(Get-ScheduledTask -ErrorAction Stop)){if($task.TaskName -like 'KitsnodeAdmin*'){if($task.Settings.Enabled -isnot [bool] -or [string]$task.State -cnotin @('Disabled','Ready','Running','Queued')){throw 'task_metadata_unavailable'};if($task.Settings.Enabled -eq $true -or [string]$task.State -cin @('Running','Queued')){$activeTask=$true}}}
  return [pscustomobject]@{idle=(-not $busy -and -not $activeTask);reason=$(if($busy){'program_running'}elseif($activeTask){'autostart_active'}else{'none'})}
 }catch{return [pscustomobject]@{idle=$false;reason='host_metadata_unavailable'}}
}
function Assert-KitsnodeInstallRecoveryLayout {
 param([string]$InstallDirectory,[string]$SettingsDirectory)
 Assert-KitsnodeInstalledRegularPath $InstallDirectory -Directory
 $root=[IO.Path]::GetFullPath($InstallDirectory);$settings=[IO.Path]::GetFullPath($SettingsDirectory)
 if($root -ceq [IO.Path]::GetPathRoot($root) -or $root.Equals($settings,[StringComparison]::OrdinalIgnoreCase) -or $root.StartsWith($settings.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) -or $settings.StartsWith($root.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'invalid_recovery_directory'}
 foreach($entry in Get-ChildItem -LiteralPath $root -Force){
  if($entry.Name -cin @('current.json','.install.lock','releases')){continue}
  if($entry.Name -cin @('open-admin.ps1','KitsnodeAdmin.ico') -or $entry.Name -cmatch '^\.install\.lock\.stale-[0-9]{8}-[0-9]{6}\.bak$'){
   Assert-KitsnodeInstalledRegularPath $entry.FullName
   continue
  }
  throw 'partial_installation_state'
 }
 $releases=Join-Path $root 'releases';Assert-KitsnodeInstalledRegularPath $releases -Directory
 foreach($entry in Get-ChildItem -LiteralPath $releases -Force){if(-not $entry.PSIsContainer -or $entry.Name -cnotmatch '^[a-f0-9]{64}$' -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'partial_installation_state'}}
}
function Invoke-KitsnodeInstallLockRecovery {
 param([string]$InstallDirectory,[string]$SettingsDirectory,[switch]$ApplyChanges,[string]$ReviewedDigest,[long]$ReviewedTime,$InspectHost,$Now)
 $handles=[Collections.Generic.List[IO.FileStream]]::new();$native=$null;$mutating=$false
 try{
  if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($InstallDirectory) -or -not [IO.Path]::IsPathFullyQualified($SettingsDirectory) -or [IO.Path]::GetFullPath($InstallDirectory) -cne $InstallDirectory -or [IO.Path]::GetFullPath($SettingsDirectory) -cne $SettingsDirectory){throw 'invalid_recovery_directory'}
  if($ApplyChanges -and ($ReviewedDigest -cnotmatch '^[a-f0-9]{64}$' -or $ReviewedTime -lt 0 -or $ReviewedTime -gt 9007199254740991)){throw 'invalid_recovery_review'}
  if($null -eq $Now){$Now={return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}}
  $started=& $Now;$reviewTime=if($ApplyChanges){$ReviewedTime}else{$started}
  if(($started -isnot [long] -and $started -isnot [int]) -or $started -lt 0 -or $started -gt 9007199254740991 -or $started -lt $reviewTime -or $started-$reviewTime -gt 120000){throw 'recovery_review_expired'}
  . (Join-Path $PSScriptRoot 'run-admin-installed-windows.ps1') -InstallRoot $InstallDirectory -SettingsDirectory $SettingsDirectory -ExpectedSha256 ('0'*64)
  Assert-KitsnodeInstalledRegularPath $InstallDirectory -Directory
  $lockPath=Join-Path $InstallDirectory '.install.lock'
  if(-not(Test-Path -LiteralPath $lockPath)){return [pscustomobject]@{ok=$true;phase='no_lock_present';changesSettings=$false;startsProgram=$false;installationVerified=$false}}
  Assert-KitsnodeInstallRecoveryLayout -InstallDirectory $InstallDirectory -SettingsDirectory $SettingsDirectory
  Assert-KitsnodeInstalledRegularPath $lockPath
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$owner=(Get-Acl -LiteralPath $lockPath).Owner
  if($owner -cne $sid.Translate([Security.Principal.NTAccount]).Value){throw 'foreign_install_lock'}
  if(-not('KitsnodeInstallLockRecovery' -as [type])){Add-Type -Path (Join-Path $PSScriptRoot 'install-lock-recovery.cs')}
  $identity=([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($sid.Value)))).Substring(0,16).ToLowerInvariant()
  $native=[KitsnodeInstallLockRecovery]::new($lockPath,$identity)
  [byte[]]$bytes=$native.ReadBytes();$text=[Text.UTF8Encoding]::new($false,$true).GetString($bytes);$record=$text|ConvertFrom-Json
  $keys=@($record.PSObject.Properties.Name);$guid='^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$'
  $knownInstall=$keys.Count -eq 3 -and @($keys|Where-Object{$_ -cnotin @('schemaVersion','pid','operationId')}).Count -eq 0 -and $record.operationId -is [string] -and $record.operationId -cmatch $guid
  $knownLaunch=$keys.Count -eq 4 -and @($keys|Where-Object{$_ -cnotin @('schemaVersion','pid','nonce','purpose')}).Count -eq 0 -and $record.nonce -is [string] -and $record.nonce -cmatch $guid -and $record.purpose -ceq 'launch'
  if(-not($knownInstall -or $knownLaunch) -or ($record.schemaVersion -isnot [int] -and $record.schemaVersion -isnot [long]) -or $record.schemaVersion -ne 1 -or ($record.pid -isnot [int] -and $record.pid -isnot [long]) -or $record.pid -lt 1 -or $record.pid -gt 4294967295){throw 'unknown_install_lock'}
  $pointerPath=Join-Path $InstallDirectory 'current.json';Assert-KitsnodeInstalledRegularPath $pointerPath
  $pointerInfo=Get-Item -LiteralPath $pointerPath -Force;if($pointerInfo.Length -lt 2 -or $pointerInfo.Length -gt 4096){throw 'invalid_recovery_pointer'}
  $pointer=Get-Content -LiteralPath $pointerPath -Raw|ConvertFrom-Json
  if($pointer.aggregateSha256 -isnot [string] -or $pointer.aggregateSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_recovery_pointer'}
  $release=Open-KitsnodeInstalledVerifiedRelease -InstallRoot $InstallDirectory -ExpectedSha256 $pointer.aggregateSha256 -Handles $handles -ForMaintenance
  $pointerSha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([IO.File]::ReadAllBytes($pointerPath))).ToLowerInvariant()
  $lockSha=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
  if($null -eq $InspectHost){$InspectHost={param($install,$settings)Get-KitsnodeInstallRecoveryHostState -InstallDirectory $install -SettingsDirectory $settings}}
  $state=& $InspectHost $InstallDirectory $SettingsDirectory
  if($state.idle -isnot [bool] -or -not $state.idle -or $state.reason -cne 'none'){throw 'recovery_host_not_idle'}
  $value=[ordered]@{schemaVersion=1;ownerSid=$sid.Value;installRoot=$InstallDirectory;settingsDirectory=$SettingsDirectory;lockSha256=$lockSha;pointerSha256=$pointerSha;releaseSha256=$pointer.aggregateSha256;reviewedAtMs=$reviewTime}
  $digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.UTF8Encoding]::new($false).GetBytes(($value|ConvertTo-Json -Compress)))).ToLowerInvariant()
  $finished=& $Now;if(($finished -isnot [long] -and $finished -isnot [int]) -or $finished -lt $started -or $finished -lt $reviewTime -or $finished-$reviewTime -gt 120000){throw 'recovery_review_expired'}
  if($ApplyChanges -and $digest -cne $ReviewedDigest){return [pscustomobject]@{ok=$false;phase='blocked';code='recovery_review_mismatch';changesSettings=$false;startsProgram=$false}}
  $report=[ordered]@{ok=$true;phase='ready_to_recover';lockSha256=$lockSha;pointerSha256=$pointerSha;releaseSha256=$pointer.aggregateSha256;reviewedAtMs=$reviewTime;reviewDigest=$digest;changesSettings=$false;startsProgram=$false;installationVerified=$true}
  if($ApplyChanges){
   $state=& $InspectHost $InstallDirectory $SettingsDirectory;if($state.idle -isnot [bool] -or -not $state.idle -or $state.reason -cne 'none'){throw 'recovery_host_not_idle'}
   Assert-KitsnodeInstallRecoveryLayout -InstallDirectory $InstallDirectory -SettingsDirectory $SettingsDirectory
   if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($native.ReadBytes())).ToLowerInvariant() -cne $lockSha){throw 'install_lock_changed'}
   $last=& $Now;if(($last -isnot [long] -and $last -isnot [int]) -or $last -lt $finished -or $last -lt $reviewTime -or $last-$reviewTime -gt 120000){throw 'recovery_review_expired'}
   $mutating=$true;$native.RemoveReviewedHandle();$report.phase='recovered'
  }
  return [pscustomobject]$report
 }catch{return [pscustomobject]@{ok=$false;phase=$(if($mutating){'recovery_change_unconfirmed'}else{'blocked'});code=$(if($mutating){'install_lock_remove_unconfirmed'}else{'install_lock_recovery_blocked'});changesSettings=$false;startsProgram=$false}}
 finally{foreach($handle in $handles){$handle.Dispose()};if($null -ne $native){$native.Dispose()}}
}
if($MyInvocation.InvocationName -ne '.'){
 $report=Invoke-KitsnodeInstallLockRecovery -InstallDirectory $InstallRoot -SettingsDirectory $SettingsDirectory -ApplyChanges:$Apply -ReviewedDigest $ReviewDigest -ReviewedTime $ReviewedAtMs
 Write-Output ($report|ConvertTo-Json -Depth 4 -Compress);exit $(if($report.ok){0}else{1})
}
