#requires -Version 7.0
param(
 [Parameter(Mandatory)][string]$InstallRoot,
 [string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedSha256,
 [string]$LaunchLockNonce = ''
)
$ErrorActionPreference='Stop'

function Assert-KitsnodeInstalledRegularPath {
 param([string]$Path,[switch]$Directory)
 if(-not [IO.Path]::IsPathFullyQualified($Path)){throw 'invalid_installed_path'}
 $item=Get-Item -LiteralPath $Path -Force
 if($Directory -and -not $item.PSIsContainer -or -not $Directory -and $item.PSIsContainer){throw 'invalid_installed_path'}
 while($null -ne $item){if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'linked_installed_path'};$parent=[IO.Path]::GetDirectoryName($item.FullName);if(-not $parent -or $parent -ceq $item.FullName){break};$item=Get-Item -LiteralPath $parent -Force}
}
function Get-KitsnodeInstalledCleanEnvironment {
 $allowed=@('SYSTEMROOT','WINDIR','SYSTEMDRIVE','COMSPEC','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','USERNAME','USERDOMAIN','PATH','PATHEXT','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS','HOMEDRIVE','HOMEPATH','OS')
 $result=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($entry in [Environment]::GetEnvironmentVariables().GetEnumerator()){if([string]$entry.Key -in $allowed){$result[[string]$entry.Key]=[string]$entry.Value}}
 return ,$result
}
function New-KitsnodeInstalledDesktopProcessInfo {
 param([string]$DesktopExecutable,[string]$ClientConfig,[Security.SecureString]$RankCollectorSecret,[ValidateSet('desktop-isolated-pc-v1','chrome-existing-pc-v1')][string]$RankCollectorSource='desktop-isolated-pc-v1')
 $RankCollectorSource=$RankCollectorSource.ToLowerInvariant()
 $info=[Diagnostics.ProcessStartInfo]::new($DesktopExecutable);$info.UseShellExecute=$false;$info.Environment.Clear()
 $clean=Get-KitsnodeInstalledCleanEnvironment;foreach($key in $clean.Keys){$info.Environment[$key]=$clean[$key]}
 if($null -ne $RankCollectorSecret){$sourceSecret=[Net.NetworkCredential]::new('', $RankCollectorSecret).Password;if($sourceSecret -cnotmatch '^[A-Za-z0-9_-]{43}$'){throw 'invalid_rank_source_credential'};$secretEnvironment=if($RankCollectorSource -ceq 'chrome-existing-pc-v1'){'KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET'}else{'KITS_ADMIN_RANK_COLLECTOR_SECRET'};$info.Environment[$secretEnvironment]=$sourceSecret;$sourceSecret=$null}
 $info.Environment['KITS_ADMIN_CONFIG']=$ClientConfig
 return $info
}
function Open-KitsnodeInstalledVerifiedRelease {
 param([string]$InstallRoot,[string]$ExpectedSha256,[Collections.Generic.List[IO.FileStream]]$Handles,[switch]$ForMaintenance)
 Assert-KitsnodeInstalledRegularPath $InstallRoot -Directory
 $pointerPath=Join-Path $InstallRoot 'current.json';Assert-KitsnodeInstalledRegularPath $pointerPath
 $pointerHandle=[IO.File]::Open($pointerPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$Handles.Add($pointerHandle)
 $pointer=Get-Content -LiteralPath $pointerPath -Raw|ConvertFrom-Json
 if($pointer.schemaVersion -ne 1 -or $pointer.aggregateSha256 -cne $ExpectedSha256 -or $pointer.relativeRoot -cne "releases/$ExpectedSha256" -or
  ($null -ne $pointer.previousSha256 -and $pointer.previousSha256 -cnotmatch '^[a-f0-9]{64}$') -or @($pointer.PSObject.Properties.Name).Count -ne 4 -or @($pointer.PSObject.Properties.Name|Where-Object {$_ -cnotin @('schemaVersion','aggregateSha256','relativeRoot','previousSha256')}).Count){throw 'changed_installed_pointer'}
 $root=Join-Path $InstallRoot "releases/$ExpectedSha256";Assert-KitsnodeInstalledRegularPath $root -Directory
 $manifestPath=Join-Path $root 'release-manifest.json';Assert-KitsnodeInstalledRegularPath $manifestPath
 $manifestHandle=[IO.File]::Open($manifestPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$Handles.Add($manifestHandle)
 if($manifestHandle.Length -gt 8388608){throw 'invalid_release_manifest'}
 $manifest=Get-Content -LiteralPath $manifestPath -Raw|ConvertFrom-Json
 if($manifest.schemaVersion -ne 1 -or $manifest.platform -cne 'win32-x64' -or $manifest.aggregateSha256 -cne $ExpectedSha256 -or @($manifest.files).Count -lt 1){throw 'invalid_release_manifest'}
 $expectedLaunch=@{node='runtime/node/node.exe';powershell='runtime/powershell/pwsh.exe';desktop='desktop/KitsnodeAdmin.exe';server='app/keyword-api/admin-server.mjs'}
 if(@($manifest.launchPaths.PSObject.Properties.Name).Count -ne 4){throw 'invalid_release_launch_paths'}
 foreach($key in $expectedLaunch.Keys){if($manifest.launchPaths.$key -cne $expectedLaunch[$key]){throw 'invalid_release_launch_paths'}}
 $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase);$canonical=[Collections.Generic.List[string]]::new();$last=$null
 foreach($file in $manifest.files){
  if($file.path -isnot [string] -or $file.path.Length -gt 240 -or $file.path -match '[\\<>:"|?*\x00-\x1f]' -or $file.path -ceq 'release-manifest.json' -or @($file.PSObject.Properties.Name).Count -ne 3 -or @($file.PSObject.Properties.Name|Where-Object {$_ -cnotin @('path','bytes','sha256')}).Count -or $file.bytes -isnot [long] -and $file.bytes -isnot [int] -or $file.bytes -lt 0 -or $file.sha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_release_inventory'}
  foreach($part in $file.path.Split('/')){if(-not $part -or $part -in @('.','..') -or $part -match '[. ]$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)'){throw 'invalid_release_inventory'}}
  if(-not $seen.Add($file.path) -or $null -ne $last -and [StringComparer]::Ordinal.Compare($last,$file.path) -ge 0){throw 'invalid_release_inventory'};$last=$file.path
  $filename=Join-Path $root $file.path;Assert-KitsnodeInstalledRegularPath $filename
  $handle=[IO.File]::Open($filename,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$Handles.Add($handle)
  $observed=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($handle)).ToLowerInvariant()
  if($handle.Length -ne $file.bytes -or $observed -cne $file.sha256){throw 'release_integrity_failed'}
  $canonical.Add('{"path":"'+$file.path+'","bytes":'+$file.bytes.ToString([Globalization.CultureInfo]::InvariantCulture)+',"sha256":"'+$observed+'"}')
 }
 # Enumerate directories explicitly: Get-ChildItem -Recurse can ignore a linked
 # directory instead of proving that the payload contains no reparse points.
 $pending=[Collections.Generic.Queue[string]]::new();$pending.Enqueue($root);$count=0
 while($pending.Count){$directory=$pending.Dequeue();foreach($entry in Get-ChildItem -LiteralPath $directory -Force){if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'linked_release_inventory'};if($entry.PSIsContainer){$pending.Enqueue($entry.FullName)}else{$relative=[IO.Path]::GetRelativePath($root,$entry.FullName).Replace('\','/');if($relative -cne 'release-manifest.json' -and -not $seen.Contains($relative)){throw 'extra_release_file'};$count++}}}
 if($count -ne $manifest.files.Count+1){throw 'release_inventory_changed'}
 $digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.UTF8Encoding]::new($false).GetBytes('['+[string]::Join(',',$canonical)+']'))).ToLowerInvariant()
 if($digest -cne $ExpectedSha256){throw 'release_integrity_failed'}
 foreach($entry in $expectedLaunch.Values){if(-not $seen.Contains($entry)){throw 'missing_release_entrypoint'}}
 if(-not $ForMaintenance -and [IO.Path]::GetFullPath($PSScriptRoot) -cne [IO.Path]::GetFullPath((Join-Path $root 'app/scripts'))){throw 'wrong_installed_supervisor'}
 return $root
}
function Get-KitsnodeInstalledHealth {
 param([string]$NodeExecutable,[string]$SettingsDirectory)
 $info=[Diagnostics.ProcessStartInfo]::new($NodeExecutable);$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true;$info.StandardOutputEncoding=[Text.UTF8Encoding]::new($false);$info.StandardErrorEncoding=[Text.UTF8Encoding]::new($false);$info.Environment.Clear()
 $clean=Get-KitsnodeInstalledCleanEnvironment;foreach($key in $clean.Keys){$info.Environment[$key]=$clean[$key]}
 $info.Environment['KITS_AUTOSTART_CLIENT']=Join-Path $SettingsDirectory 'admin-client.json';$info.ArgumentList.Add((Join-Path $PSScriptRoot 'autostart-health.mjs'))
 $child=[Diagnostics.Process]::Start($info)
 # The probe itself has a three-second deadline. Allow additional bounded
 # cold-start time for the packaged Node runtime after Windows login.
 try{$output=$child.StandardOutput.ReadToEndAsync();$errors=$child.StandardError.ReadToEndAsync();if(-not $child.WaitForExit(10000)){$child.Kill();throw 'installed_health_timeout'};$text=$output.GetAwaiter().GetResult();$null=$errors.GetAwaiter().GetResult();if($child.ExitCode -ne 0 -or $text.Length -gt 1024){throw 'installed_health_failed'};$value=$text|ConvertFrom-Json;if($value.status -cnotin @('absent','healthy')){throw 'installed_health_failed'};return $value.status}finally{$child.Dispose()}
}
function Invoke-KitsnodeInstalledSupervisor {
 param([string]$InstallRoot,[string]$SettingsDirectory,[string]$ExpectedSha256,[string]$LaunchLockNonce,[scriptblock]$OnReady)
 $handles=[Collections.Generic.List[IO.FileStream]]::new();$lock=$null;$ownsLock=$false;$job=$null;$server=$null;$desktop=$null;$settingsLease=$null;$stage='manifest'
 try{
  if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($InstallRoot) -or -not [IO.Path]::IsPathFullyQualified($SettingsDirectory)){throw 'invalid_installed_launch'}
  $lockPath=Join-Path $InstallRoot '.install.lock'
  if($LaunchLockNonce){Assert-KitsnodeInstalledRegularPath $lockPath;$lock=[IO.File]::Open($lockPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite);$value=Get-Content -LiteralPath $lockPath -Raw|ConvertFrom-Json;if($value.nonce -cne $LaunchLockNonce -or $value.purpose -cne 'launch'){throw 'invalid_launch_lock'}}
  else{$lock=[IO.File]::Open($lockPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,[IO.FileShare]::Read);$ownsLock=$true;$record=[ordered]@{schemaVersion=1;pid=$PID;nonce=[Guid]::NewGuid().ToString('D');purpose='launch'};$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($record|ConvertTo-Json -Compress));$lock.Write($bytes,0,$bytes.Length);$lock.Flush($true)}
  $root=Open-KitsnodeInstalledVerifiedRelease -InstallRoot $InstallRoot -ExpectedSha256 $ExpectedSha256 -Handles $handles
  $stage='server_preflight'
  . (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
  $settingsLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $SettingsDirectory
  # Drop every inherited program/API/DB setting before the trusted loader reads
  # public settings and decrypts only the current user's separate DPAPI vaults.
  $clean=Get-KitsnodeInstalledCleanEnvironment;foreach($name in @([Environment]::GetEnvironmentVariables().Keys)){if(-not $clean.ContainsKey([string]$name)){[Environment]::SetEnvironmentVariable([string]$name,$null)}}
  $node=Join-Path $root 'runtime/node/node.exe';$desktopExe=Join-Path $root 'desktop/KitsnodeAdmin.exe'
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;$identity=([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($sid)))).Substring(0,16).ToLowerInvariant()
  $stage='job'
  Add-Type -Path (Join-Path $PSScriptRoot 'autostart-job.cs');$job=[KitsnodeAutostartJob]::new($identity)
  $stage='server_preflight'
  if((Get-KitsnodeInstalledHealth -NodeExecutable $node -SettingsDirectory $SettingsDirectory) -cne 'absent'){throw 'existing_installed_server'}
  . (Join-Path $PSScriptRoot 'recover-installed-session-at-startup.ps1')
  $null=Invoke-KitsnodeInstalledStartupSessionRecovery -SettingsDirectory $SettingsDirectory -NodeExecutable $node -DesktopExecutable $desktopExe
  . (Join-Path $PSScriptRoot 'start-admin-server-windows.ps1') -SettingsDirectory $SettingsDirectory
  function Start-KitsnodeInstalledServer {
   $startStage='server_preflight';$serverInfo=$null
   try{
    $serverInfo=New-KitsnodeAdminServerProcessInfo -SettingsDirectory $SettingsDirectory -NodeExecutable $node
    if($serverInfo.FileName -cne $node){throw 'changed_installed_node'}
    $startStage='server_launch'
    return $job.Start($serverInfo.FileName,[string[]]@($serverInfo.ArgumentList),$serverInfo.Environment,(Join-Path $root 'app'),$true)
   }catch{$_.Exception.Data['KitsnodeStartupStage']=$startStage;throw}
   finally{if($null -ne $serverInfo){foreach($key in @($serverInfo.Environment.Keys)){$serverInfo.Environment[$key]=''};$serverInfo.Environment.Clear()}}
  }
  function Wait-KitsnodeInstalledReady {
   param($Server)
   $deadline=[DateTime]::UtcNow.AddSeconds(20)
   while([DateTime]::UtcNow -lt $deadline){if($null -ne $desktop -and $desktop.HasExited){return $false};if($Server.HasExited){throw 'installed_server_start_failed'};if((Get-KitsnodeInstalledHealth -NodeExecutable $node -SettingsDirectory $SettingsDirectory) -ceq 'healthy'){return $true};Start-Sleep -Milliseconds 400}
   throw 'installed_server_not_ready'
  }
  $stage='server_launch'
  $server=Start-KitsnodeInstalledServer
  $stage='server_readiness'
  if(-not(Wait-KitsnodeInstalledReady $server)){throw 'installed_server_not_ready'}
  $stage='desktop_launch'
  $clientSettings=Get-Content -LiteralPath (Join-Path $SettingsDirectory 'admin-client.json') -Raw | ConvertFrom-Json
  $sourceCredential=$null
  $sourceId=if($null -eq $clientSettings.rankCollectorSource){'desktop-isolated-pc-v1'}else{[string]$clientSettings.rankCollectorSource}
  if($sourceId -cnotin @('desktop-isolated-pc-v1','chrome-existing-pc-v1')){throw 'invalid_rank_source'}
  if($clientSettings.rankObservationPublishingEnabled -eq $true){$sourceVault=Import-Clixml -LiteralPath (Join-Path $SettingsDirectory 'server-secrets.clixml');$sourceField=if($sourceId -ceq 'chrome-existing-pc-v1'){'chromeRankCollectorSecret'}else{'rankCollectorSecret'};if($sourceVault.$sourceField -isnot [Security.SecureString]){throw 'protected_rank_source_credential_required'};$sourceCredential=$sourceVault.$sourceField}
  $desktopInfo=New-KitsnodeInstalledDesktopProcessInfo -DesktopExecutable $desktopExe -ClientConfig (Join-Path $SettingsDirectory 'admin-client.json') -RankCollectorSecret $sourceCredential -RankCollectorSource $sourceId
  $desktop=$job.Start($desktopInfo.FileName,[string[]]@($desktopInfo.ArgumentList),$desktopInfo.Environment,(Join-Path $root 'desktop'),$false)
  $desktopInfo.Environment.Remove('KITS_ADMIN_RANK_COLLECTOR_SECRET')|Out-Null;$desktopInfo.Environment.Remove('KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET')|Out-Null;$sourceCredential=$null;$sourceVault=$null
  if($null -ne $OnReady){$null=& $OnReady}
  $restarts=0;$stage='restart_limit'
  while(-not $desktop.Wait(1000)){
   if($server.HasExited){if($restarts -ge 3){throw 'installed_restart_limit'};$server.Dispose();$server=$null;$restarts++;Start-Sleep -Seconds ([Math]::Pow(2,$restarts-1));if($desktop.HasExited){break};if((Get-KitsnodeInstalledHealth -NodeExecutable $node -SettingsDirectory $SettingsDirectory) -cne 'absent'){throw 'installed_server_conflict'};$server=Start-KitsnodeInstalledServer;if(-not(Wait-KitsnodeInstalledReady $server)){break}}
  }
 }catch{
  # Expose only our fixed stage vocabulary. Never copy exception messages,
  # native stderr, configuration values or credential material into status.
  if($_.Exception.Data['KitsnodeStartupStage'] -cnotin @('manifest','server_preflight','job','server_launch','server_readiness','desktop_launch','restart_limit')){$_.Exception.Data['KitsnodeStartupStage']=$stage}
  throw
 }finally{if($null -ne $job){$job.Dispose()};if($null -ne $desktop){$desktop.Dispose()};if($null -ne $server){$server.Dispose()};foreach($handle in $handles){$handle.Dispose()};if($null -ne $lock){$lock.Dispose()};if($ownsLock){[IO.File]::Delete($lockPath)};if($null -ne $settingsLease){Close-KitsnodePublicSettingsLease $settingsLease}}
}
if($MyInvocation.InvocationName -ne '.'){
 try{Invoke-KitsnodeInstalledSupervisor -InstallRoot $InstallRoot -SettingsDirectory $SettingsDirectory -ExpectedSha256 $ExpectedSha256 -LaunchLockNonce $LaunchLockNonce;Write-Output '{"ok":true,"phase":"stopped"}'}
 catch{
  $steps=@('manifest','server_preflight','job','server_launch','server_readiness','desktop_launch','restart_limit')
  $index=[array]::IndexOf($steps,[string]$_.Exception.Data['KitsnodeStartupStage'])
  if($index -ge 0){exit (20+$index)}
  exit 1
 }
}
