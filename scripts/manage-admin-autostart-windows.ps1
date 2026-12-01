#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[ValidateSet('Preview','Install','Enable','Disable','Remove')][string]$Action='Preview',[string]$ManifestSha256,[Alias('?')][switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Host 'manage-admin-autostart-windows.cmd [-Action Preview|Install|Enable|Disable|Remove] [-ManifestSha256 <reviewed digest>]';Write-Host 'Install always registers a DISABLED current-user logon task. No automatic login or bidding is enabled.';return}
. (Join-Path $PSScriptRoot 'autostart-common.ps1')

function Invoke-KitsnodeAutostartManagement {
 param([string]$Directory,[string]$Mode='Preview',[string]$ReviewedManifestSha256,$Backend,$BuildPlan)
 $mutating=$Mode -ne 'Preview';$changed=$false;$phase='failed'
 try{
  if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory) -or $Mode -notin @('Preview','Install','Enable','Disable','Remove')){throw 'invalid_autostart_configuration'}
  Assert-KitsnodeAutostartDirectory $Directory
  if($null -eq $BuildPlan){$BuildPlan={param($settings,$mode,$manifest)Invoke-KitsnodeAutostartPlan -SettingsDirectory $settings -Action $mode -ManifestPath $manifest}}
  $manifest=Join-Path $Directory 'autostart\manifest.json';$stored=$null
  if(Test-Path -LiteralPath $manifest){Assert-KitsnodeAutostartManifestFile $manifest;$stored=& $BuildPlan $Directory 'spec' $manifest}
  if($Mode -in @('Disable','Remove') -and $null -ne $stored){$fresh=$stored}else{try{$fresh=& $BuildPlan $Directory 'preview' $null}catch{if($Mode -eq 'Preview' -and $null -ne $stored){$fresh=$stored;$bundleUnavailable=$true}else{throw}}}
  $data=$fresh
  if($null -eq $Backend){$Backend=New-KitsnodeAutostartBackend}
  $task=& $Backend.Read $fresh.spec.taskName
  if($null -ne $task -and ($null -eq $stored -or -not(Test-KitsnodeAutostartTask -Task $task -Data $stored))){$why=if($null -eq $stored){'manifest_missing'}else{(Get-KitsnodeAutostartTaskDiagnostic -Task $task -Data $stored).reason};return [pscustomobject]@{ok=$false;phase='blocked';code='foreign_or_changed_task';diagnostic=$why}}
  if($null -ne $stored -and $null -ne $task){$data=$stored}
  if($mutating -and ($ReviewedManifestSha256 -cnotmatch '^[a-f0-9]{64}$' -or $ReviewedManifestSha256 -cne $data.plan.sha256)){return [pscustomobject]@{ok=$false;phase='blocked';code='review_mismatch'}}
  $same=-not $bundleUnavailable -and ($null -eq $stored -or $stored.plan.sha256 -ceq $fresh.plan.sha256)
  if($Mode -in @('Install','Enable') -and -not $same){return [pscustomobject]@{ok=$false;phase='blocked';code='bundle_changed'}}
  if($Mode -eq 'Preview'){$phase=if($null -eq $task){'preview'}elseif($same){'verified'}else{'bundle_changed'};return [pscustomobject]@{ok=($phase -ne 'bundle_changed');phase=$phase;manifestSha256=$data.plan.sha256;taskName=$data.spec.taskName;enabled=($null -ne $task -and $task.enabled);fileCount=$fresh.plan.files.Count;startup='current_user_logon'}}
  if($Mode -eq 'Install'){
   if($null -ne $task){return [pscustomobject]@{ok=$true;phase='verified';manifestSha256=$data.plan.sha256;taskName=$data.spec.taskName;enabled=[bool]$task.enabled}}
   $directory=Join-Path $Directory 'autostart';Initialize-KitsnodeAutostartDirectory $directory
   if(Get-ChildItem -LiteralPath $directory -Force|Where-Object{$_.Name -notin @('manifest.json','launch-status.json') -or $_.PSIsContainer}){throw 'unexpected_autostart_files'}
   $statusPath=Join-Path $directory 'launch-status.json';if((Test-Path -LiteralPath $statusPath) -and -not(Test-KitsnodeAutostartStatusFile $statusPath)){throw 'invalid_autostart_status'}
   if($null -eq $stored){
    $temporary=Join-Path $directory ('manifest-'+[Guid]::NewGuid().ToString('N')+'.tmp');$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($fresh.plan|ConvertTo-Json -Depth 8 -Compress));$stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()};[IO.File]::Move($temporary,$manifest)
   }
   $changed=$true;& $Backend.Register $fresh.spec.taskName $fresh.spec.taskXml $fresh.plan.ownerSid
   $created=& $Backend.Read $fresh.spec.taskName
   if(-not(Test-KitsnodeAutostartTask $created $fresh) -or $created.enabled){throw 'registration_unconfirmed'}
   return [pscustomobject]@{ok=$true;phase='registered_disabled';manifestSha256=$fresh.plan.sha256;taskName=$fresh.spec.taskName;enabled=$false}
  }
  if($null -eq $task){if($Mode -eq 'Remove' -and $null -ne $stored){[IO.File]::Delete($manifest);return [pscustomobject]@{ok=$true;phase='removed';taskName=$data.spec.taskName;enabled=$false}};return [pscustomobject]@{ok=$false;phase='blocked';code='owned_task_missing'}}
  if($Mode -eq 'Remove'){
   if($task.running){return [pscustomobject]@{ok=$false;phase='blocked';code='task_running'}}
   $changed=$true;& $Backend.Remove $data.spec.taskName
   if($null -ne (& $Backend.Read $data.spec.taskName)){throw 'removal_unconfirmed'}
   [IO.File]::Delete($manifest)
   return [pscustomobject]@{ok=$true;phase='removed';taskName=$data.spec.taskName;enabled=$false}
  }
  $enable=$Mode -eq 'Enable';$changed=$true;& $Backend.SetEnabled $data.spec.taskName $enable
  $updated=& $Backend.Read $data.spec.taskName
  if(-not(Test-KitsnodeAutostartTask $updated $data) -or $updated.enabled -ne $enable){throw 'task_change_unconfirmed'}
  return [pscustomobject]@{ok=$true;phase=$(if($enable){'enabled'}else{'disabled'});manifestSha256=$data.plan.sha256;taskName=$data.spec.taskName;enabled=$enable}
 }catch{return [pscustomobject]@{ok=$false;phase=$(if($changed){'change_unconfirmed'}else{'failed'});code='autostart_management_failed'}}
}
if($MyInvocation.InvocationName -ne '.'){
 $report=Invoke-KitsnodeAutostartManagement -Directory $SettingsDirectory -Mode $Action -ReviewedManifestSha256 $ManifestSha256
 Write-Output ($report|ConvertTo-Json -Depth 4 -Compress);exit $(if($report.ok){0}else{1})
}
