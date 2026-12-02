#requires -Version 7.0
param([string]$InstallRoot=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'),[string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[ValidateSet('Preview','Install','Enable','Disable','Remove')][string]$Action='Preview',[string]$ManifestSha256,[Alias('?')][switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Host 'manage-installed-autostart-windows.cmd [-Action Preview|Install|Enable|Disable|Remove] [-ManifestSha256 <reviewed digest>] [-InstallRoot <directory>]';Write-Host 'Install registers a DISABLED current-user task for one reviewed installed release. No login or bidding is enabled.';return}
. (Join-Path $PSScriptRoot 'autostart-common.ps1')
function Get-KitsnodeInstalledAutostartStoredSpec {
 param([string]$ManifestPath)
 Assert-KitsnodeAutostartManifestFile $ManifestPath
 $plan=Get-Content -LiteralPath $ManifestPath -Raw|ConvertFrom-Json
 $keys=@('version','kind','ownerSid','installRoot','settingsDirectory','releaseSha256','files','sha256')
 if(@($plan.PSObject.Properties.Name).Count -ne 8 -or @($plan.PSObject.Properties.Name|Where-Object{$_ -cnotin $keys}).Count -or $plan.version -ne 2 -or $plan.kind -cne 'installed_release' -or $plan.ownerSid -cne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or $plan.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $plan.releaseSha256 -cnotmatch '^[a-f0-9]{64}$' -or $plan.files -isnot [array] -or $plan.files.Count -lt 1 -or $plan.files.Count -gt 4096){throw 'invalid_stored_installed_plan'}
 foreach($value in @($plan.installRoot,$plan.settingsDirectory)){if($value -isnot [string] -or $value -cnotmatch '^[a-zA-Z]:\\' -or $value.Length -gt 1024 -or $value -match '[\x00-\x1f"<>|?*\x7f]' -or $value.Substring(2).Contains(':') -or [IO.Path]::GetFullPath($value) -cne $value){throw 'invalid_stored_installed_path'}}
 $files=[Collections.Generic.List[object]]::new();$last=$null;$seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($file in $plan.files){
  if(@($file.PSObject.Properties.Name).Count -ne 2 -or @($file.PSObject.Properties.Name|Where-Object{$_ -cnotin @('path','sha256')}).Count -or $file.path -isnot [string] -or $file.path.Length -gt 1024 -or $file.path -cnotmatch '^[a-zA-Z]:\\' -or $file.path -match '[\x00-\x1f"<>|?*\x7f]' -or $file.path.Substring(2).Contains(':') -or $file.path -match '\.(clixml|env|key)$' -or [IO.Path]::GetFullPath($file.path) -cne $file.path -or $file.sha256 -cnotmatch '^[a-f0-9]{64}$' -or -not $seen.Add($file.path) -or ($null -ne $last -and [StringComparer]::Ordinal.Compare($last,$file.path) -ge 0)){throw 'invalid_stored_installed_inventory'}
  $files.Add([ordered]@{path=$file.path;sha256=$file.sha256});$last=$file.path
 }
 $canonical=[ordered]@{version=2;kind='installed_release';ownerSid=$plan.ownerSid;installRoot=$plan.installRoot;settingsDirectory=$plan.settingsDirectory;releaseSha256=$plan.releaseSha256;files=@($files.ToArray())}
 $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($canonical|ConvertTo-Json -Depth 8 -Compress -EscapeHandling Default))
 if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant() -cne $plan.sha256){throw 'stored_installed_review_changed'}
 $release=Join-Path $plan.installRoot ('releases/'+$plan.releaseSha256)
 foreach($filename in @((Join-Path $plan.installRoot 'current.json'),(Join-Path $plan.settingsDirectory 'admin-client.json'),(Join-Path $plan.settingsDirectory 'admin-server.json'),(Join-Path $release 'release-manifest.json'))){if(-not $seen.Contains($filename)){throw 'incomplete_stored_installed_plan'}}
 foreach($relative in @('runtime/node/node.exe','runtime/powershell/pwsh.exe','desktop/KitsnodeAdmin.exe','app/keyword-api/admin-server.mjs','app/scripts/run-installed-autostart-windows.ps1','app/scripts/manage-installed-autostart-windows.ps1','app/scripts/manage-installed-autostart-windows.cmd','app/scripts/installed-autostart-plan.mjs','app/scripts/autostart-common.ps1','app/scripts/admin-settings-guard.ps1','app/scripts/run-admin-installed-windows.ps1')){if(-not $seen.Contains((Join-Path $release $relative))){throw 'incomplete_stored_installed_plan'}}
 $identity=([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($plan.ownerSid)))).Substring(0,16).ToLowerInvariant()
 $script=Join-Path $release 'app/scripts/run-installed-autostart-windows.ps1';$manifest=Join-Path $plan.settingsDirectory 'installed-autostart/manifest.json'
 $arguments='-NoProfile -NonInteractive -WindowStyle Hidden -File "'+$script+'" -ManifestPath "'+$manifest+'" -ExpectedManifestSha256 '+$plan.sha256
 return [pscustomobject]@{ok=$true;plan=$plan;spec=[pscustomobject]@{taskName=('KitsnodeAdmin-Autostart-'+$identity);description=('kitsnode-installed-autostart-v2:'+$plan.sha256);executable=(Join-Path $release 'runtime/powershell/pwsh.exe');argumentsText=$arguments;workingDirectory=$release}}
}
function Invoke-KitsnodeInstalledAutostartPlan {
 param([string]$InstallRoot,[string]$SettingsDirectory,[ValidateSet('preview','spec')][string]$Action='preview',[string]$ManifestPath)
 if($Action -eq 'spec'){return Get-KitsnodeInstalledAutostartStoredSpec -ManifestPath $ManifestPath}
 $node=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../runtime/node/node.exe'));if(-not(Test-Path -LiteralPath $node -PathType Leaf)){$node=Get-KitsnodeAutostartNode}
 $info=[Diagnostics.ProcessStartInfo]::new($node);$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true;$info.ArgumentList.Add((Join-Path $PSScriptRoot 'installed-autostart-plan.mjs'))
 $info.StandardOutputEncoding=[Text.UTF8Encoding]::new($false);$info.StandardErrorEncoding=[Text.UTF8Encoding]::new($false)
 $info.Environment.Clear();foreach($key in @('SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','PATH')){if([Environment]::GetEnvironmentVariable($key)){$info.Environment[$key]=[Environment]::GetEnvironmentVariable($key)}}
 $info.Environment['KITS_INSTALLED_AUTOSTART_ACTION']=$Action;$info.Environment['KITS_INSTALLED_AUTOSTART_ROOT']=$InstallRoot;$info.Environment['KITS_INSTALLED_AUTOSTART_SETTINGS']=$SettingsDirectory;$info.Environment['KITS_INSTALLED_AUTOSTART_MANIFEST']=$ManifestPath;$info.Environment['KITS_INSTALLED_AUTOSTART_SID']=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $child=[Diagnostics.Process]::Start($info)
 try{$output=$child.StandardOutput.ReadToEndAsync();$errors=$child.StandardError.ReadToEndAsync();if(-not $child.WaitForExit(45000)){$child.Kill();throw 'installed_autostart_plan_timeout'};$text=$output.GetAwaiter().GetResult();$null=$errors.GetAwaiter().GetResult();if($child.ExitCode -ne 0 -or $text.Length -gt 2097152){throw 'installed_autostart_plan_unavailable'};$data=$text|ConvertFrom-Json;if($data.ok -ne $true){throw 'installed_autostart_plan_unavailable'};return $data}finally{$child.Dispose()}
}
function Open-KitsnodeInstalledAutostartBundleLease {
 param($Plan)
 $handles=[Collections.Generic.List[IO.FileStream]]::new()
 try{
  # Pin the current pointer first. A concurrent installer may stage a release,
  # but cannot atomically replace current.json while task mutation is pending.
  $pointer=Join-Path $Plan.installRoot 'current.json'
  $ordered=@($Plan.files|Where-Object{$_.path -ceq $pointer})+@($Plan.files|Where-Object{$_.path -cne $pointer})
  foreach($file in $ordered){
   $item=Get-Item -LiteralPath $file.path -Force;if($item.PSIsContainer){throw 'invalid_installed_autostart_file'}
   while($null -ne $item){if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'linked_installed_autostart_file'};$parent=[IO.Path]::GetDirectoryName($item.FullName);if(-not $parent){break};$item=Get-Item -LiteralPath $parent -Force}
   $handle=[IO.File]::Open($file.path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$handles.Add($handle)
   if($handle.Length -gt 1073741824 -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($handle)).ToLowerInvariant() -cne $file.sha256){throw 'installed_autostart_bundle_changed'}
  }
  return ,$handles
 }catch{foreach($handle in $handles){$handle.Dispose()};throw}
}
function Invoke-KitsnodeInstalledAutostartManagement {
 param([string]$InstallDirectory,[string]$Directory,[string]$Mode='Preview',[string]$ReviewedManifestSha256,$Backend,$BuildPlan)
 $changed=$false;$bundleUnavailable=$false;$lease=$null;$bundleLease=$null;$mutex=$null;$held=$false
 try{
  if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($InstallDirectory) -or -not [IO.Path]::IsPathFullyQualified($Directory) -or $Mode -notin @('Preview','Install','Enable','Disable','Remove')){throw 'invalid_installed_autostart_configuration'}
  Assert-KitsnodeAutostartDirectory $Directory
  if($Mode -ne 'Preview'){
   $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;$identity=([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($sid)))).Substring(0,16).ToLowerInvariant()
   $mutex=[Threading.Mutex]::new($false,('Global\KitsnodeInstalledAutostartManagement-'+$identity));try{$held=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$held=$true};if(-not $held){return [pscustomobject]@{ok=$false;phase='blocked';code='installed_autostart_management_busy'}}
  }
  if($Mode -in @('Install','Enable')){. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1');$lease=Open-KitsnodePublicSettingsLease -SettingsDirectory $Directory}
  if($null -eq $BuildPlan){$BuildPlan={param($install,$settings,$action,$manifest)Invoke-KitsnodeInstalledAutostartPlan -InstallRoot $install -SettingsDirectory $settings -Action $action -ManifestPath $manifest}}
  $manifest=Join-Path $Directory 'installed-autostart/manifest.json';$stored=$null
  if(Test-Path -LiteralPath $manifest){Assert-KitsnodeAutostartManifestFile $manifest;$stored=& $BuildPlan $InstallDirectory $Directory 'spec' $manifest}
  if($Mode -in @('Disable','Remove') -and $null -ne $stored){$fresh=$stored}else{try{$fresh=& $BuildPlan $InstallDirectory $Directory 'preview' $null}catch{if($Mode -eq 'Preview' -and $null -ne $stored){$fresh=$stored;$bundleUnavailable=$true}else{throw}}}
  if($Mode -in @('Install','Enable')){$bundleLease=Open-KitsnodeInstalledAutostartBundleLease -Plan $fresh.plan}
  if($fresh.plan.ownerSid -cne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or $fresh.plan.settingsDirectory -cne $Directory -or $fresh.plan.installRoot -cne $InstallDirectory){throw 'installed_autostart_identity_changed'}
  if($null -eq $Backend){$Backend=New-KitsnodeAutostartBackend}
  $task=& $Backend.Read $fresh.spec.taskName
  if($null -ne $task -and ($null -eq $stored -or -not(Test-KitsnodeAutostartTask -Task $task -Data $stored))){return [pscustomobject]@{ok=$false;phase='blocked';code='foreign_or_development_task'}}
  $data=if($null -ne $stored -and $null -ne $task){$stored}else{$fresh}
  if($Mode -ne 'Preview' -and ($ReviewedManifestSha256 -cnotmatch '^[a-f0-9]{64}$' -or $ReviewedManifestSha256 -cne $data.plan.sha256)){return [pscustomobject]@{ok=$false;phase='blocked';code='review_mismatch'}}
  $same=-not $bundleUnavailable -and ($null -eq $stored -or $stored.plan.sha256 -ceq $fresh.plan.sha256)
  if($Mode -in @('Install','Enable') -and -not $same){return [pscustomobject]@{ok=$false;phase='blocked';code='bundle_changed'}}
  if($Mode -eq 'Preview'){$phase=if($null -eq $task){'preview'}elseif($same){'verified'}else{'bundle_changed'};return [pscustomobject]@{ok=($phase -ne 'bundle_changed');phase=$phase;manifestSha256=$data.plan.sha256;releaseSha256=$data.plan.releaseSha256;taskName=$data.spec.taskName;enabled=($null -ne $task -and $task.enabled);fileCount=$fresh.plan.files.Count;startup='installed_current_user_logon'}}
  if($Mode -eq 'Install'){
   if($null -ne $task){if($task.enabled){return [pscustomobject]@{ok=$false;phase='blocked';code='task_already_enabled'}};return [pscustomobject]@{ok=$true;phase='verified';manifestSha256=$data.plan.sha256;enabled=$false}}
   $directory=Join-Path $Directory 'installed-autostart';Initialize-KitsnodeAutostartDirectory $directory
   if(Get-ChildItem -LiteralPath $directory -Force|Where-Object{$_.Name -notin @('manifest.json','launch-status.json') -or $_.PSIsContainer}){throw 'unexpected_installed_autostart_files'}
   $status=Join-Path $directory 'launch-status.json';if((Test-Path -LiteralPath $status) -and -not(Test-KitsnodeAutostartStatusFile $status)){throw 'invalid_installed_autostart_status'}
   if($null -eq $stored){
    $temporary=Join-Path $directory ('manifest-'+[Guid]::NewGuid().ToString('N')+'.tmp');$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($fresh.plan|ConvertTo-Json -Depth 8 -Compress));$stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()};[IO.File]::Move($temporary,$manifest)
   }
   $changed=$true;& $Backend.Register $fresh.spec.taskName $fresh.spec.taskXml $fresh.plan.ownerSid
   $created=& $Backend.Read $fresh.spec.taskName
   if(-not(Test-KitsnodeAutostartTask $created $fresh) -or $created.enabled){throw 'installed_autostart_registration_unconfirmed'}
   return [pscustomobject]@{ok=$true;phase='registered_disabled';manifestSha256=$fresh.plan.sha256;releaseSha256=$fresh.plan.releaseSha256;taskName=$fresh.spec.taskName;enabled=$false}
  }
  if($null -eq $task){if($Mode -eq 'Remove' -and $null -ne $stored){[IO.File]::Delete($manifest);return [pscustomobject]@{ok=$true;phase='removed';enabled=$false}};return [pscustomobject]@{ok=$false;phase='blocked';code='owned_task_missing'}}
  if($Mode -eq 'Remove'){
   if($task.running){return [pscustomobject]@{ok=$false;phase='blocked';code='task_running'}}
   $changed=$true;& $Backend.Remove $data.spec.taskName
   if($null -ne (& $Backend.Read $data.spec.taskName)){throw 'installed_autostart_removal_unconfirmed'}
   [IO.File]::Delete($manifest);return [pscustomobject]@{ok=$true;phase='removed';enabled=$false}
  }
  $enabled=$Mode -eq 'Enable';$changed=$true;& $Backend.SetEnabled $data.spec.taskName $enabled;$actual=& $Backend.Read $data.spec.taskName
  if(-not(Test-KitsnodeAutostartTask $actual $data) -or $actual.enabled -ne $enabled){throw 'installed_autostart_change_unconfirmed'}
  return [pscustomobject]@{ok=$true;phase=$(if($enabled){'enabled'}else{'disabled'});manifestSha256=$data.plan.sha256;enabled=$enabled}
 }catch{return [pscustomobject]@{ok=$false;phase=$(if($changed){'change_unconfirmed'}else{'failed'});code='installed_autostart_management_failed'}}
 finally{if($null -ne $bundleLease){foreach($handle in $bundleLease){$handle.Dispose()}};if($null -ne $lease){Close-KitsnodePublicSettingsLease $lease};if($held){$mutex.ReleaseMutex()};if($null -ne $mutex){$mutex.Dispose()}}
}
if($MyInvocation.InvocationName -ne '.'){
 $report=Invoke-KitsnodeInstalledAutostartManagement -InstallDirectory $InstallRoot -Directory $SettingsDirectory -Mode $Action -ReviewedManifestSha256 $ManifestSha256
 Write-Output ($report|ConvertTo-Json -Depth 4 -Compress);exit $(if($report.ok){0}else{1})
}
