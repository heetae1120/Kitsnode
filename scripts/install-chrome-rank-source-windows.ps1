#requires -Version 7.0
param([Parameter(Mandatory=$false)][string]$ReleaseDirectory,[string]$ExpectedSha256,[string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[switch]$Apply,[string]$ReviewedPlanSha256,[switch]$Help)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
if($Help){Write-Output 'install-chrome-rank-source-windows.ps1 -ReleaseDirectory <release root> -ExpectedSha256 <release aggregate SHA256> -SettingsDirectory <private settings> [-Apply -ReviewedPlanSha256 <preview digest>]';Write-Output 'Default preview is read-only. Does not open Chrome, alter profiles/policies, load an extension, connect a source or start advertising.';return}
$script:ChromeRankId='mlanpbefbjjgmidbfecpppaoehmhacmd'
$script:ChromeRankHost='com.kitsnode.chrome_rank_source'
$script:ChromeRankRegistry='HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.kitsnode.chrome_rank_source'
$script:ChromeRankInstallerFile=$PSCommandPath
function Get-KitsChromeHash([string]$Text){$b=[Text.UTF8Encoding]::new($false).GetBytes($Text);return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($b)).ToLowerInvariant()}
function Get-KitsChromePath([string]$Value){
 if(-not [IO.Path]::IsPathFullyQualified($Value) -or $Value -match '[\x00-\x1f"%!^&|<>]'){throw 'unsafe_path'}
 $full=[IO.Path]::GetFullPath($Value).TrimEnd('\','/');if($full -eq [IO.Path]::GetPathRoot($full).TrimEnd('\')){throw 'unsafe_path'};return $full
}
function Assert-KitsChromeNoLinks([string]$Path,[switch]$File){
 $cursor=[IO.Path]::GetFullPath($Path)
 while($true){if(Test-Path -LiteralPath $cursor){$s=Get-Item -LiteralPath $cursor -Force;if(($s.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $s.LinkType){throw 'linked_path'}};$parent=[IO.Path]::GetDirectoryName($cursor);if(-not $parent -or $parent -eq $cursor){break};$cursor=$parent}
 if($File){$s=Get-Item -LiteralPath $Path -Force;if($s.PSIsContainer){throw 'regular_file_required'}
  if(-not ('KitsChromeRankFileMetadata' -as [type])){Add-Type -TypeDefinition @'
using System;using System.IO;using System.Runtime.InteropServices;using Microsoft.Win32.SafeHandles;
public static class KitsChromeRankFileMetadata {
 [StructLayout(LayoutKind.Sequential)] public struct Info {public uint a,b,c,d,e,f,g,h,i,j,links,k,l;}
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle f,out Info info);
 public static uint Links(string path){using(var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read)){Info info;if(!GetFileInformationByHandle(f.SafeFileHandle,out info))throw new IOException("metadata_unavailable");return info.links;}}
}
'@}
  if([KitsChromeRankFileMetadata]::Links($Path) -ne 1){throw 'hardlinked_file'}
 }
}
function Assert-KitsChromePrivate([string]$Path){
 if(-not (Test-Path -LiteralPath $Path)){return};Assert-KitsChromeNoLinks $Path
 if(-not (Get-Item -LiteralPath $Path -Force).PSIsContainer){throw 'private_directory_required'}
 $acl=Get-Acl -LiteralPath $Path;$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 if(-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin @($sid,'S-1-5-18')){throw 'unsafe_private_acl'}
 foreach($rule in $acl.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin @($sid,'S-1-5-18')){throw 'unsafe_private_acl'}}
}
function Assert-KitsChromePrivateFile([string]$Path){
 Assert-KitsChromeNoLinks $Path -File;$acl=Get-Acl -LiteralPath $Path;$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 if($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin @($sid,'S-1-5-18')){throw 'unsafe_private_acl'}
 foreach($rule in $acl.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin @($sid,'S-1-5-18')){throw 'unsafe_private_acl'}}
}
function Set-KitsChromePrivateDirectory([string]$Path){
 if(Test-Path -LiteralPath $Path){Assert-KitsChromePrivate $Path;return}
 Assert-KitsChromeNoLinks $Path;$null=New-Item -ItemType Directory -Path $Path
 $acl=[Security.AccessControl.DirectorySecurity]::new();$acl.SetAccessRuleProtection($true,$false);$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$acl.SetOwner($sid)
 foreach($subject in @($sid,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))){$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($subject,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
 Set-Acl -LiteralPath $Path -AclObject $acl;Assert-KitsChromePrivate $Path
}
function Get-KitsChromeRegistration {
 if(-not (Test-Path -LiteralPath $script:ChromeRankRegistry)){return $null};$value=(Get-Item -LiteralPath $script:ChromeRankRegistry).GetValue('');if($value -isnot [string] -or -not $value){throw 'foreign_native_registration'};return $value
}
function Get-KitsChromeVerifiedRelease([string]$Directory,[string]$Digest){
 if($Digest -cnotmatch '^[a-f0-9]{64}$'){throw 'reviewed_release_required'};$root=Get-KitsChromePath $Directory;Assert-KitsChromeNoLinks $root
 $mf=Join-Path $root 'release-manifest.json';Assert-KitsChromeNoLinks $mf -File
 if((Get-Item -LiteralPath $mf).Length -gt 8388608){throw 'invalid_manifest'};$m=Get-Content -LiteralPath $mf -Raw|ConvertFrom-Json
 if($m.schemaVersion -ne 1 -or $m.platform -cne 'win32-x64' -or $m.aggregateSha256 -cne $Digest -or -not $m.files.Count){throw 'invalid_manifest'}
 $expected=[Collections.Generic.Dictionary[string,object]]::new([StringComparer]::OrdinalIgnoreCase);$canonical=[Collections.Generic.List[string]]::new();$prior=$null
 foreach($f in $m.files){$p=$f.path;if($p -isnot [string] -or $p.Length -gt 240 -or $p -match '[\\<>:"|?*\x00-\x1f]' -or $p.StartsWith('/') -or @($p.Split('/')|Where-Object{$_ -in @('','.','..') -or $_ -match '[. ]$' -or $_ -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)'}).Count -or $f.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $f.bytes -isnot [long] -and $f.bytes -isnot [int] -or $f.bytes -lt 0 -or $f.bytes -gt 9007199254740991 -or $expected.ContainsKey($p) -or $null -ne $prior -and [StringComparer]::Ordinal.Compare($prior,$p) -ge 0){throw 'invalid_manifest'}
  $expected.Add($p,$f);$prior=$p;$canonical.Add('{"path":"'+$p+'","bytes":'+$f.bytes.ToString([Globalization.CultureInfo]::InvariantCulture)+',"sha256":"'+$f.sha256+'"}')
 }
 if((Get-KitsChromeHash ('['+[string]::Join(',',$canonical)+']')) -cne $Digest){throw 'release_digest_mismatch'}
 $files=0;$pending=[Collections.Generic.Stack[string]]::new();$pending.Push($root)
 while($pending.Count){foreach($item in Get-ChildItem -LiteralPath $pending.Pop() -Force){Assert-KitsChromeNoLinks $item.FullName;if($item.PSIsContainer){$pending.Push($item.FullName);continue};$relative=[IO.Path]::GetRelativePath($root,$item.FullName).Replace('\','/');if($relative -ceq 'release-manifest.json'){continue};if(-not $expected.ContainsKey($relative)){throw 'unlisted_release_file'};$f=$expected[$relative];if($f.path -cne $relative -or $item.Length -ne $f.bytes){throw 'release_integrity_failed'};Assert-KitsChromeNoLinks $item.FullName -File;if((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $f.sha256){throw 'release_integrity_failed'};$files++}}
 if($files -ne $expected.Count){throw 'missing_release_file'}
 $required=@('runtime/node/node.exe','app/scripts/windows-release-manifest.mjs','app/scripts/install-chrome-rank-source-windows.ps1','app/desktop-admin/chrome-rank-native-host.cjs','app/desktop-admin/chrome-rank-identity.cjs','app/desktop-admin/chrome-rank-protocol.cjs','app/desktop-admin/shopping-rank-collector.cjs')+@('manifest.json','background.mjs','source-controller.mjs','ad-rank-page.mjs'|ForEach-Object{'app/browser-extension/chrome-rank-source/'+$_})
 foreach($p in $required){if(-not $expected.ContainsKey($p)){throw 'missing_source_asset'}}
 if((Get-FileHash -LiteralPath $script:ChromeRankInstallerFile).Hash.ToLowerInvariant() -cne $expected['app/scripts/install-chrome-rank-source-windows.ps1'].sha256){throw 'installer_source_mismatch'}
 # Native verification above authenticates the bundled executable and module
 # before executing them. Reuse the exact application manifest verifier too.
 $info=[Diagnostics.ProcessStartInfo]::new();$info.FileName=Join-Path $root 'runtime/node/node.exe';$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.WindowStyle='Hidden';$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true;$info.Environment.Clear()
 foreach($name in @('SystemRoot','WINDIR','TEMP','TMP','ComSpec','PATH')){if([Environment]::GetEnvironmentVariable($name)){$info.Environment[$name]=[Environment]::GetEnvironmentVariable($name)}}
 $code='const{pathToFileURL}=await import("node:url");const{createRequire}=await import("node:module");const{createHash}=await import("node:crypto");const fs=await import("node:fs/promises");const path=await import("node:path");const root=process.argv[2];const{verifyWindowsRelease}=await import(pathToFileURL(process.argv[1]).href);const m=await verifyWindowsRelease(root,{expectedSha256:process.argv[3]});const id=createRequire(import.meta.url)(path.join(root,"app/desktop-admin/chrome-rank-identity.cjs"));const e=JSON.parse(await fs.readFile(path.join(root,"app/browser-extension/chrome-rank-source/manifest.json"),"utf8"));const calculated=[...createHash("sha256").update(Buffer.from(e.key,"base64")).digest("hex").slice(0,32)].map(x=>String.fromCharCode(97+parseInt(x,16))).join("");if(id.extensionId!=="mlanpbefbjjgmidbfecpppaoehmhacmd"||id.nativeHostName!=="com.kitsnode.chrome_rank_source"||calculated!==id.extensionId||e.manifest_version!==3||JSON.stringify([...e.permissions].sort())!==JSON.stringify(["1.0.7","1.0.8"].includes(e.version)?["alarms","nativeMessaging","scripting","storage"]:["nativeMessaging","scripting"])||JSON.stringify(e.host_permissions)!==JSON.stringify(["https://search.shopping.naver.com/*"])||e.background?.service_worker!=="background.mjs"||e.background?.type!=="module")throw Error("identity_mismatch");console.log(JSON.stringify({ok:true,aggregateSha256:m.aggregateSha256}));'
 foreach($arg in @('--input-type=module','-e',$code,(Join-Path $root 'app/scripts/windows-release-manifest.mjs'),$root,$Digest)){$info.ArgumentList.Add($arg)}
 $child=[Diagnostics.Process]::new();$child.StartInfo=$info;try{$null=$child.Start();$stdout=$child.StandardOutput.ReadToEndAsync();$stderr=$child.StandardError.ReadToEndAsync();if(-not $child.WaitForExit(120000)){$child.Kill();throw 'release_verification_timeout'};$raw=$stdout.GetAwaiter().GetResult();$null=$stderr.GetAwaiter().GetResult();if($child.ExitCode -ne 0 -or $raw.Length -gt 4096){throw 'release_verification_failed'};$v=$raw|ConvertFrom-Json;if($v.ok -ne $true -or $v.aggregateSha256 -cne $Digest){throw 'release_verification_failed'}}finally{$child.Dispose()}
 return [pscustomobject]@{Root=$root;Manifest=$m;Files=$expected}
}
function Get-KitsChromeRankInstallPlan([string]$ReleaseDirectory,[string]$ExpectedSha256,[string]$SettingsDirectory){
 $release=Get-KitsChromeVerifiedRelease $ReleaseDirectory $ExpectedSha256;$settings=Get-KitsChromePath $SettingsDirectory;Assert-KitsChromeNoLinks $settings;Assert-KitsChromePrivate $settings
 $parent=Join-Path $settings 'chrome-rank';$extension=Join-Path $parent 'extension';$manifest=Join-Path $parent 'native-host.json';$wrapper=Join-Path $parent 'native-host.cmd';$receipt=Join-Path $parent 'installer-receipt.json';foreach($p in @($parent,$extension)){Assert-KitsChromePrivate $p}
 $registered=Get-KitsChromeRegistration;if($null -ne $registered -and -not [StringComparer]::OrdinalIgnoreCase.Equals([string]$registered,$manifest)){throw 'foreign_native_registration'}
 $priorHash=$null;if(Test-Path -LiteralPath $receipt){Assert-KitsChromePrivateFile $receipt;$old=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json;if($old.schemaVersion -ne 1 -or $old.extensionId -cne $script:ChromeRankId -or $old.nativeHostName -cne $script:ChromeRankHost -or $old.settingsDirectory -cne $settings){throw 'foreign_installation'};$seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal);foreach($f in $old.files){if(-not $seen.Add([string]$f.path) -or $f.path -cnotin @('extension/manifest.json','extension/background.mjs','extension/source-controller.mjs','extension/ad-rank-page.mjs','native-host.json','native-host.cmd') -or $f.sha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_install_receipt'};$p=Join-Path $parent $f.path;Assert-KitsChromePrivateFile $p;if((Get-FileHash -LiteralPath $p).Hash.ToLowerInvariant() -cne $f.sha256){throw 'owned_installation_drift'}};if($old.files.Count -ne 6){throw 'invalid_install_receipt'};$priorHash=(Get-FileHash -LiteralPath $receipt).Hash.ToLowerInvariant()}elseif($null -ne $registered -or (Test-Path -LiteralPath $extension) -or (Test-Path -LiteralPath $manifest) -or (Test-Path -LiteralPath $wrapper)){throw 'unreceipted_installation'}
 if(Test-Path -LiteralPath $extension){if(@(Get-ChildItem -LiteralPath $extension -Force).Count -ne 4){throw 'extension_directory_drift'}}
 $node=Join-Path $release.Root 'runtime/node/node.exe';$entry=Join-Path $release.Root 'app/desktop-admin/chrome-rank-native-host.cjs';$endpoint=Join-Path $parent 'endpoint.json'
 $wrapperText="@echo off`r`nchcp 65001 >nul`r`nsetlocal DisableDelayedExpansion`r`n`"$node`" `"$entry`" --endpoint-file `"$endpoint`" %*`r`nexit /b %errorlevel%`r`n"
 $hostText=([ordered]@{name=$script:ChromeRankHost;description='KITSNODE Chrome rank source';path=$wrapper;type='stdio';allowed_origins=@('chrome-extension://'+$script:ChromeRankId+'/')}|ConvertTo-Json -Depth 4)+'`n'.Replace('`n',"`n")
 $assets=@('manifest.json','background.mjs','source-controller.mjs','ad-rank-page.mjs'|ForEach-Object{[pscustomobject]@{path='extension/'+$_;source='app/browser-extension/chrome-rank-source/'+$_;sha256=$release.Files['app/browser-extension/chrome-rank-source/'+$_].sha256}})
 $plan=[ordered]@{schemaVersion=1;releaseDirectory=$release.Root;releaseAggregateSha256=$ExpectedSha256;settingsDirectory=$settings;privateDirectory=$parent;extensionDirectory=$extension;endpointFile=$endpoint;nativeManifest=$manifest;nativeWrapper=$wrapper;registryPath=$script:ChromeRankRegistry;existingRegistration=$registered;priorReceiptSha256=$priorHash;extensionId=$script:ChromeRankId;nativeHostName=$script:ChromeRankHost;assets=$assets;wrapperSha256=Get-KitsChromeHash $wrapperText;nativeManifestSha256=Get-KitsChromeHash $hostText;manualSteps=@('Chrome: load the unpacked extension from the stable extensionDirectory and verify its fixed ID.','Explicitly connect using the extension action after the authorized program source is enabled. No browser configuration or advertising is changed by this installer.')}
 return [pscustomobject]@{Plan=$plan;PlanSha256=Get-KitsChromeHash ($plan|ConvertTo-Json -Depth 8 -Compress);WrapperText=$wrapperText;HostText=$hostText}
}
function Write-KitsChromeOwnedFile([string]$Path,[byte[]]$Bytes){
 Assert-KitsChromeNoLinks $Path;$temp=$Path+'.'+[Guid]::NewGuid().ToString('N')+'.tmp';$stream=$null
 try{$stream=[IO.FileStream]::new($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None);$stream.Write($Bytes);$stream.Flush($true);$stream.Dispose();$stream=$null;Assert-KitsChromeNoLinks $Path;[IO.File]::Move($temp,$Path,$true)}finally{if($stream){$stream.Dispose()};if(Test-Path -LiteralPath $temp){Remove-Item -LiteralPath $temp -Force}}
}
function Invoke-KitsChromeRankInstall([string]$ReleaseDirectory,[string]$ExpectedSha256,[string]$SettingsDirectory,[switch]$Apply,[string]$ReviewedPlanSha256){
 $bundle=Get-KitsChromeRankInstallPlan $ReleaseDirectory $ExpectedSha256 $SettingsDirectory;$plan=$bundle.Plan
 if(-not $Apply){return [ordered]@{ok=$true;phase='preview';writes=$false;planSha256=$bundle.PlanSha256;plan=$plan}}
 if($ReviewedPlanSha256 -cnotmatch '^[a-f0-9]{64}$' -or $ReviewedPlanSha256 -cne $bundle.PlanSha256){throw 'reviewed_plan_mismatch'}
  $pending=[Collections.Generic.List[object]]::new();foreach($asset in $plan.assets){$pending.Add(@{path=$asset.path;bytes=[IO.File]::ReadAllBytes((Join-Path $plan.releaseDirectory $asset.source));sha256=$asset.sha256})};$enc=[Text.UTF8Encoding]::new($false);$pending.Add(@{path='native-host.cmd';bytes=$enc.GetBytes($bundle.WrapperText);sha256=$plan.wrapperSha256});$pending.Add(@{path='native-host.json';bytes=$enc.GetBytes($bundle.HostText);sha256=$plan.nativeManifestSha256})
 # No endpoint data is read or written; the running main process owns it.
 foreach($f in $pending){if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($f.bytes)).ToLowerInvariant() -cne $f.sha256){throw 'source_changed_after_review'}}
 $registered=Get-KitsChromeRegistration;if(-not [StringComparer]::OrdinalIgnoreCase.Equals([string]$registered,[string]$plan.existingRegistration)){throw 'registration_changed'}
 Set-KitsChromePrivateDirectory $plan.settingsDirectory;Set-KitsChromePrivateDirectory $plan.privateDirectory;Set-KitsChromePrivateDirectory $plan.extensionDirectory
 foreach($f in $pending){Write-KitsChromeOwnedFile (Join-Path $plan.privateDirectory $f.path) $f.bytes}
 $record=[ordered]@{schemaVersion=1;extensionId=$plan.extensionId;nativeHostName=$plan.nativeHostName;settingsDirectory=$plan.settingsDirectory;releaseAggregateSha256=$plan.releaseAggregateSha256;reviewedPlanSha256=$bundle.PlanSha256;files=@($pending|ForEach-Object{[ordered]@{path=$_.path;sha256=$_.sha256}})}
 Write-KitsChromeOwnedFile (Join-Path $plan.privateDirectory 'installer-receipt.json') $enc.GetBytes(($record|ConvertTo-Json -Depth 6)+"`n")
 $registered=Get-KitsChromeRegistration;if($null -ne $registered -and -not [StringComparer]::OrdinalIgnoreCase.Equals([string]$registered,$plan.nativeManifest)){throw 'registration_changed'}
 $null=New-Item -Path $script:ChromeRankRegistry -Force;Set-Item -LiteralPath $script:ChromeRankRegistry -Value $plan.nativeManifest
 return [ordered]@{ok=$true;phase='installed_manual_chrome_step_required';writes=$true;planSha256=$bundle.PlanSha256;extensionDirectory=$plan.extensionDirectory;extensionId=$plan.extensionId;manualSteps=$plan.manualSteps;browserOpened=$false;sourceConnected=$false;advertisingChanged=$false}
}
if($MyInvocation.InvocationName -eq '.'){return}
try{$report=Invoke-KitsChromeRankInstall -ReleaseDirectory $ReleaseDirectory -ExpectedSha256 $ExpectedSha256 -SettingsDirectory $SettingsDirectory -Apply:$Apply -ReviewedPlanSha256 $ReviewedPlanSha256;$report|ConvertTo-Json -Depth 10;exit 0}catch{[ordered]@{ok=$false;phase='blocked';code='chrome_rank_source_install_unavailable';changesMayHaveStarted=[bool]$Apply}|ConvertTo-Json -Compress;exit 1}
