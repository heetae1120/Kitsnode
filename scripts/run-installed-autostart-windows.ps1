#requires -Version 7.0
param([Parameter(Mandatory)][string]$ManifestPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedManifestSha256)
$ErrorActionPreference='Stop'
function Assert-KitsnodeInstalledAutostartPath {
 param([string]$Path,[switch]$Directory)
 if(-not [IO.Path]::IsPathFullyQualified($Path) -or [IO.Path]::GetFullPath($Path) -cne $Path){throw 'invalid_installed_autostart_path'}
 $item=Get-Item -LiteralPath $Path -Force
 if($Directory -and -not $item.PSIsContainer -or -not $Directory -and $item.PSIsContainer){throw 'invalid_installed_autostart_path'}
 while($null -ne $item){if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'linked_installed_autostart_path'};$parent=[IO.Path]::GetDirectoryName($item.FullName);if(-not $parent){break};$item=Get-Item -LiteralPath $parent -Force}
}
function Assert-KitsnodeInstalledAutostartPermissions {
 param([string]$Path,[switch]$Directory)
 Assert-KitsnodeInstalledAutostartPath -Path $Path -Directory:$Directory
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$acl=Get-Acl -LiteralPath $Path
 if($acl.Owner -cne $sid.Translate([Security.Principal.NTAccount]).Value -or ($Directory -and -not $acl.AreAccessRulesProtected)){throw 'invalid_installed_autostart_permissions'}
 foreach($rule in $acl.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin @($sid.Value,'S-1-5-18')){throw 'invalid_installed_autostart_permissions'}}
}
function Open-KitsnodeInstalledAutostartPlan {
 param([string]$ManifestPath,[string]$ExpectedManifestSha256,[Collections.Generic.List[IO.FileStream]]$Handles)
 if(-not $IsWindows -or $ExpectedManifestSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_installed_autostart_review'}
 $directory=[IO.Path]::GetDirectoryName($ManifestPath);$settings=[IO.Path]::GetDirectoryName($directory)
 if([IO.Path]::GetFileName($ManifestPath) -cne 'manifest.json' -or [IO.Path]::GetFileName($directory) -cne 'installed-autostart'){throw 'invalid_installed_autostart_manifest'}
 Assert-KitsnodeInstalledAutostartPermissions $settings -Directory;Assert-KitsnodeInstalledAutostartPermissions $directory -Directory;Assert-KitsnodeInstalledAutostartPermissions $ManifestPath
 $manifestHandle=[IO.File]::Open($ManifestPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$Handles.Add($manifestHandle)
 if($manifestHandle.Length -lt 2 -or $manifestHandle.Length -gt 2097152){throw 'invalid_installed_autostart_manifest'}
 $plan=Get-Content -LiteralPath $ManifestPath -Raw|ConvertFrom-Json
 $keys=@('version','kind','ownerSid','installRoot','settingsDirectory','releaseSha256','files','sha256')
 if(@($plan.PSObject.Properties.Name).Count -ne $keys.Count -or @($plan.PSObject.Properties.Name|Where-Object{$_ -cnotin $keys}).Count -or $plan.version -ne 2 -or $plan.kind -cne 'installed_release' -or $plan.sha256 -cne $ExpectedManifestSha256 -or $plan.releaseSha256 -cnotmatch '^[a-f0-9]{64}$' -or $plan.ownerSid -cne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or $plan.settingsDirectory -cne $settings -or $plan.files -isnot [array] -or $plan.files.Count -lt 1 -or $plan.files.Count -gt 4096){throw 'invalid_installed_autostart_manifest'}
 foreach($value in @($plan.installRoot,$plan.settingsDirectory)){if($value -isnot [string] -or $value -cnotmatch '^[a-zA-Z]:\\' -or $value.Length -gt 1024 -or $value -match '[\x00-\x1f"<>|?*\x7f]' -or $value.Substring(2).Contains(':') -or [IO.Path]::GetFullPath($value) -cne $value){throw 'invalid_installed_autostart_path'}}
 $files=[Collections.Generic.List[object]]::new();$last=$null;$seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($file in $plan.files){
  if(@($file.PSObject.Properties.Name).Count -ne 2 -or @($file.PSObject.Properties.Name|Where-Object{$_ -cnotin @('path','sha256')}).Count -or $file.path -isnot [string] -or $file.path.Length -gt 1024 -or $file.path -cnotmatch '^[a-zA-Z]:\\' -or $file.path -match '[\x00-\x1f"<>|?*\x7f]' -or $file.path.Substring(2).Contains(':') -or $file.path -match '\.(clixml|env|key)$' -or [IO.Path]::GetFullPath($file.path) -cne $file.path -or $file.sha256 -cnotmatch '^[a-f0-9]{64}$' -or -not $seen.Add($file.path) -or ($null -ne $last -and [StringComparer]::Ordinal.Compare($last,$file.path) -ge 0)){throw 'invalid_installed_autostart_inventory'}
  $files.Add([ordered]@{path=$file.path;sha256=$file.sha256});$last=$file.path
 }
 $canonical=[ordered]@{version=2;kind='installed_release';ownerSid=$plan.ownerSid;installRoot=$plan.installRoot;settingsDirectory=$plan.settingsDirectory;releaseSha256=$plan.releaseSha256;files=@($files.ToArray())}
 $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($canonical|ConvertTo-Json -Depth 8 -Compress -EscapeHandling Default))
 $digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
 if($digest -cne $ExpectedManifestSha256){throw 'installed_autostart_review_changed'}
 # Only after the independently reconstructed reviewed digest matches may any
 # referenced file be read or another executable/script be loaded.
 foreach($file in $plan.files){Assert-KitsnodeInstalledAutostartPath $file.path;$handle=[IO.File]::Open($file.path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$Handles.Add($handle);if($handle.Length -gt 1073741824 -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($handle)).ToLowerInvariant() -cne $file.sha256){throw 'installed_autostart_bundle_changed'}}
 $release=Join-Path $plan.installRoot ('releases/'+$plan.releaseSha256)
 if([IO.Path]::GetFullPath($PSScriptRoot) -cne [IO.Path]::GetFullPath((Join-Path $release 'app/scripts'))){throw 'wrong_installed_autostart_launcher'}
 $required=@((Join-Path $plan.installRoot 'current.json'),(Join-Path $settings 'admin-server.json'),(Join-Path $settings 'admin-client.json'),(Join-Path $release 'release-manifest.json'))
 foreach($relative in @('runtime/node/node.exe','runtime/powershell/pwsh.exe','desktop/KitsnodeAdmin.exe','app/keyword-api/admin-server.mjs','app/scripts/run-installed-autostart-windows.ps1','app/scripts/autostart-common.ps1','app/scripts/admin-settings-guard.ps1','app/scripts/run-admin-installed-windows.ps1','app/scripts/manage-installed-autostart-windows.ps1','app/scripts/manage-installed-autostart-windows.cmd','app/scripts/installed-autostart-plan.mjs')){$required+=(Join-Path $release $relative)}
 foreach($file in $required){if(-not $seen.Contains($file)){throw 'missing_installed_autostart_file'}}
 if(Test-Path -LiteralPath (Join-Path $settings '.operations-change.json')){throw 'settings_change_unconfirmed'}
 $client=Get-Content -LiteralPath (Join-Path $settings 'admin-client.json') -Raw|ConvertFrom-Json
 $server=Get-Content -LiteralPath (Join-Path $settings 'admin-server.json') -Raw|ConvertFrom-Json
 $origin=[Uri]::new($client.serverOrigin)
 if($server.publicOrigin -cne $client.serverOrigin -or $server.requestOrigin -cne $client.requestOrigin -or $server.projectRef -cne $client.trustedProjectRef -or $server.administratorId -ne $client.trustedAdminActorId -or $server.publishableKey -cne $client.publishableKey -or $server.certificatePath -cne $client.serverCertificatePath -or $client.supabaseOrigin -cne ('https://'+$server.projectRef+'.supabase.co') -or $origin.Scheme -cne 'https' -or $origin.Host -cnotin @('localhost','127.0.0.1') -or $origin.Port -ne $server.port -or -not $seen.Contains($client.serverCertificatePath)){throw 'installed_public_settings_changed'}
 $certificate=[Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem([IO.File]::ReadAllText($client.serverCertificatePath))
 try{$now=[DateTime]::UtcNow;if($certificate.NotBefore.ToUniversalTime() -gt $now -or $certificate.NotAfter.ToUniversalTime() -le $now -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($certificate.RawData)).ToLowerInvariant() -cne $client.serverCertificateSha256.ToLowerInvariant()){throw 'installed_certificate_expired_or_changed'}}finally{$certificate.Dispose()}
 if($null -ne $server.databaseCertificatePath){
  if(-not $seen.Contains($server.databaseCertificatePath)){throw 'installed_database_certificate_changed'}
  $pem=[IO.File]::ReadAllText($server.databaseCertificatePath)
  if($pem -cnotmatch '\A\s*-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----\s*\z'){throw 'installed_database_certificate_format'}
  $certificate=[Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem($pem)
  try{
   $constraints=@($certificate.Extensions|Where-Object{$_.Oid.Value -eq '2.5.29.19'})
   if($constraints.Count -ne 1){throw 'installed_database_certificate_not_ca'}
   $basic=[Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new();$basic.CopyFrom($constraints[0]);if(-not $basic.CertificateAuthority -or $certificate.HasPrivateKey){throw 'installed_database_certificate_not_ca'}
   if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($certificate.RawData)).ToLowerInvariant() -cne $server.databaseCertificateSha256.ToLowerInvariant()){throw 'installed_database_certificate_changed'}
   $now=[DateTime]::UtcNow;if($certificate.NotBefore.ToUniversalTime() -gt $now -or $certificate.NotAfter.ToUniversalTime() -le $now){throw 'installed_database_certificate_expired'}
  }finally{$certificate.Dispose()}
 }
 . (Join-Path $PSScriptRoot 'run-admin-installed-windows.ps1') -InstallRoot $plan.installRoot -SettingsDirectory $settings -ExpectedSha256 $plan.releaseSha256
 $null=Open-KitsnodeInstalledVerifiedRelease -InstallRoot $plan.installRoot -ExpectedSha256 $plan.releaseSha256 -Handles $Handles
 return $plan
}
function Write-KitsnodeInstalledAutostartStatus {
 param([string]$ManifestPath,[ValidateSet('starting','ready','stopped','blocked')][string]$State,[ValidateSet('none','manifest','server_preflight','job','server_launch','server_readiness','desktop_launch','restart_limit')][string]$Reason)
 try{
  . (Join-Path $PSScriptRoot 'autostart-common.ps1')
  $directory=[IO.Path]::GetDirectoryName($ManifestPath);Assert-KitsnodeAutostartDirectory $directory;$target=Join-Path $directory 'launch-status.json'
  if((Test-Path -LiteralPath $target) -and -not(Test-KitsnodeAutostartStatusFile $target)){return}
  $value=[ordered]@{version=1;state=$State;reason=$Reason;updatedAtMs=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()};$temporary=Join-Path $directory ('status-'+[Guid]::NewGuid().ToString('N')+'.tmp')
  $stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($value|ConvertTo-Json -Compress));$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()};[IO.File]::Move($temporary,$target,$true)
 }catch{}
}
function Invoke-KitsnodeInstalledAutostart {
 param([string]$ManifestPath,[string]$ExpectedManifestSha256)
 $handles=[Collections.Generic.List[IO.FileStream]]::new();$verified=$false
 try{
  $plan=Open-KitsnodeInstalledAutostartPlan -ManifestPath $ManifestPath -ExpectedManifestSha256 $ExpectedManifestSha256 -Handles $handles;$verified=$true
  . (Join-Path $PSScriptRoot 'run-admin-installed-windows.ps1') -InstallRoot $plan.installRoot -SettingsDirectory $plan.settingsDirectory -ExpectedSha256 $plan.releaseSha256
  Write-KitsnodeInstalledAutostartStatus -ManifestPath $ManifestPath -State starting -Reason server_launch
  Invoke-KitsnodeInstalledSupervisor -InstallRoot $plan.installRoot -SettingsDirectory $plan.settingsDirectory -ExpectedSha256 $plan.releaseSha256 -LaunchLockNonce '' -OnReady {Write-KitsnodeInstalledAutostartStatus -ManifestPath $ManifestPath -State ready -Reason none}
  Write-KitsnodeInstalledAutostartStatus -ManifestPath $ManifestPath -State stopped -Reason none
 }catch{
  if($verified){
   $reason=$_.Exception.Data['KitsnodeStartupStage']
   if($reason -cnotin @('manifest','server_preflight','job','server_launch','server_readiness','desktop_launch','restart_limit')){$reason='server_launch'}
   Write-KitsnodeInstalledAutostartStatus -ManifestPath $ManifestPath -State blocked -Reason $reason
  }
  throw
 }
 finally{foreach($handle in $handles){$handle.Dispose()}}
}
if($MyInvocation.InvocationName -ne '.'){
 try{Invoke-KitsnodeInstalledAutostart -ManifestPath $ManifestPath -ExpectedManifestSha256 $ExpectedManifestSha256;Write-Output '{"ok":true,"phase":"stopped"}'}
 catch{Write-Output '{"ok":false,"code":"installed_autostart_launch_blocked"}';exit 1}
}
