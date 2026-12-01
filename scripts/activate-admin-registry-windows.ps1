#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [switch]$Activate, [string]$ExpectedVersion, [string]$ManifestDigest, [Alias('?')][switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Host 'activate-admin-registry-windows.cmd [-SettingsDirectory <directory>] [-Activate -ExpectedVersion <reviewed version> -ManifestDigest <reviewed digest>]';Write-Host 'Default: read-only preview. Activation changes only administrator registry readiness/version; automatic bidding stays OFF.';return}
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory
. (Join-Path $PSScriptRoot 'read-admin-runtime-credential.ps1')

function ConvertTo-KitsnodeRegistryManagementReport {
 param($Value,[int]$ChildExitCode=1,[switch]$ActivateChanges)
 $ids=@('installed_manifest','designated_administrator','administrator_healthy','runtime_role_verified','execution_disabled','registry_disabled')
 $checks=[ordered]@{}
 foreach($id in $ids){$items=@($Value.checks.PSObject.Properties|Where-Object{$_.Name -ceq $id});$checks[$id]=$items.Count -eq 1 -and $items[0].Value -is [bool] -and $items[0].Value -eq $true}
 $phases=@('preview','activated','blocked','failed','activation_commit_pending')
 $phase=if($Value.phase -is [string] -and $Value.phase -cin $phases){$Value.phase}else{'failed'}
 $expected=if($ActivateChanges){'activated'}else{'preview'}
 $ok=$Value.ok -is [bool] -and $Value.ok -eq $true -and $phase -ceq $expected -and $ChildExitCode -eq 0 -and @($checks.Values|Where-Object{-not $_}).Count -eq 0
 if(-not $ok -and $phase -in @('preview','activated')){$phase=if($ActivateChanges){'activation_commit_pending'}else{'failed'}}
 $registryVersion=if($Value.registryVersion -is [string] -and $Value.registryVersion -cmatch '^(0|[1-9][0-9]{0,18})$'){$Value.registryVersion}else{$null}
 $digest=if($Value.manifestDigest -is [string] -and $Value.manifestDigest -cmatch '^[a-f0-9]{64}$'){$Value.manifestDigest}else{$null}
 $report=[ordered]@{ok=$ok;phase=$phase;checks=$checks;registryVersion=$registryVersion;manifestDigest=$digest}
 if(-not $ok){$codes=@('invalid_configuration','registry_prerequisites_missing','registry_review_mismatch','registry_commit_unconfirmed','registry_activation_failed');$report.code=if($phase -ceq 'activation_commit_pending'){'registry_commit_unconfirmed'}elseif($Value.code -is [string] -and $Value.code -cin $codes){$Value.code}else{'registry_activation_failed'}}
 return [pscustomobject]$report
}

function Invoke-KitsnodeRegistryManagement {
 param([string]$Directory,[switch]$ActivateChanges,[string]$ReviewedVersion,[string]$ReviewedDigest)
 $child=$null;$vaultLease=$null;$started=$false
 try{
  if($ActivateChanges -and ($ReviewedVersion -cnotmatch '^(0|[1-9][0-9]{0,18})$' -or $ReviewedDigest -cnotmatch '^[a-f0-9]{64}$')){throw 'invalid_review'}
  $info=New-KitsnodeStandaloneProcessInfo -Directory $Directory
  $settings=Get-Content -LiteralPath (Join-Path $Directory 'admin-server.json') -Raw|ConvertFrom-Json
  # Keep the vault's existing exclusive lease throughout preview/activation;
  # pending/active files cannot change between validation and the DB commit.
  $lockPath=Join-Path $Directory 'runtime-secrets\.vault.lock'
  $lockInfo=Get-Item -LiteralPath $lockPath -Force
  if($lockInfo.PSIsContainer -or ($lockInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $lockInfo.Length -gt 1024){throw 'runtime_credential_unavailable'}
  $vaultLease=[IO.File]::Open($lockPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $runtime=Get-KitsnodeRuntimeCredential -SettingsDirectory $Directory -ProjectRef $settings.projectRef
  $info.ArgumentList.Clear();$info.ArgumentList.Add((Join-Path $PSScriptRoot 'activate-admin-registry.mjs'))
  foreach($name in @('KITS_ADMIN_STANDALONE_ENABLED','KITS_ADMIN_STANDALONE_APPLY','KITS_ADMIN_INSTALLATION_VERIFY','KITS_ADMIN_RUNTIME_CREDENTIALS_ENABLED','KITS_ADMIN_REGISTRY_ENABLED','KITS_ADMIN_REGISTRY_ACTION','KITS_ADMIN_REGISTRY_EXPECTED_VERSION','KITS_ADMIN_REGISTRY_MANIFEST_DIGEST','KITS_ADMIN_RUNTIME_OPERATION_ID')){$info.Environment.Remove($name)|Out-Null}
  $info.Environment['KITS_ADMIN_REGISTRY_ENABLED']='reviewed_registry'
  $info.Environment['KITS_ADMIN_REGISTRY_ACTION']=if($ActivateChanges){'activate'}else{'preview'}
  $info.Environment['KITS_ADMIN_RUNTIME_OPERATION_ID']=$runtime.operationId
  if($ActivateChanges){$info.Environment['KITS_ADMIN_REGISTRY_EXPECTED_VERSION']=$ReviewedVersion;$info.Environment['KITS_ADMIN_REGISTRY_MANIFEST_DIGEST']=$ReviewedDigest}
  if(-not ('KitsnodeRegistryCapture' -as [type])){
   Add-Type -TypeDefinition @'
using System.IO;
using System.Text;
using System.Threading.Tasks;
public static class KitsnodeRegistryCapture {
 public static async Task<string> ReadAsync(StreamReader reader,int limit){
  var buffer=new char[4096];var result=new StringBuilder();bool overflow=false;int count;
  while((count=await reader.ReadAsync(buffer,0,buffer.Length).ConfigureAwait(false))>0){if(!overflow&&count<=limit-result.Length)result.Append(buffer,0,count);else overflow=true;}
  return overflow?null:result.ToString();
 }
}
'@
  }
  $child=[Diagnostics.Process]::Start($info);$started=$true;$info.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null
  $stdoutTask=[KitsnodeRegistryCapture]::ReadAsync($child.StandardOutput,16384);$stderrTask=[KitsnodeRegistryCapture]::ReadAsync($child.StandardError,0)
  if(-not $child.WaitForExit(30000)){$child.Kill();throw 'child_timeout'}
  $drains=[Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdoutTask,$stderrTask));if(-not $drains.Wait(5000)){throw 'drain_timeout'}
  $raw=$stdoutTask.GetAwaiter().GetResult();if([string]::IsNullOrWhiteSpace($raw)){throw 'invalid_report'}
  $incoming=$raw|ConvertFrom-Json;$raw=$null;$result=ConvertTo-KitsnodeRegistryManagementReport -Value $incoming -ChildExitCode $child.ExitCode -ActivateChanges:$ActivateChanges
  Write-Output ($result|ConvertTo-Json -Depth 4 -Compress);return $(if($result.ok){0}else{1})
 }catch{
  if($started -and $ActivateChanges){Write-Output '{"ok":false,"phase":"activation_commit_pending","checks":{},"registryVersion":null,"manifestDigest":null,"code":"registry_commit_unconfirmed"}'}
  else{Write-Output '{"ok":false,"phase":"failed","checks":{},"registryVersion":null,"manifestDigest":null,"code":"registry_activation_failed"}'}
  return 1
 }finally{if($null -ne $child){if(-not $child.HasExited){$child.Kill()};$child.Dispose()};if($null -ne $vaultLease){$vaultLease.Dispose()}}
}
if($MyInvocation.InvocationName -ne '.'){
 Write-Host $(if($Activate){'Reviewed administrator registry activation. Automatic bidding remains OFF.'}else{'Read-only administrator activation preview. No login, advertising requests or DB changes.'})
 $output=@(Invoke-KitsnodeRegistryManagement -Directory $SettingsDirectory -ActivateChanges:$Activate -ReviewedVersion $ExpectedVersion -ReviewedDigest $ManifestDigest);$exitCode=$output[-1]
 foreach($item in $output[0..($output.Count-2)]){Write-Output $item};exit $exitCode
}
