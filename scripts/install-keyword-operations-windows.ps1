#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [switch]$Apply, [string]$SourceSha256, [Alias('?')][switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Host 'install-keyword-operations-windows.cmd [-SettingsDirectory <directory>] [-Apply -SourceSha256 <reviewed SHA256>]';Write-Host 'Default: read-only add-on preview. No login, advertising requests, worker, service or automatic start.';return}
# Dot-sourced helpers bind their own -Apply parameter in this script scope.
# Preserve the caller's explicit review before loading those shared functions.
$keywordOperationsInstallApplyRequested=[bool]$Apply
$keywordOperationsInstallReviewedSourceSha256=$SourceSha256
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory
. (Join-Path $PSScriptRoot 'read-admin-runtime-credential.ps1')

function ConvertTo-KitsnodeKeywordOperationsInstallReport {
 param($Value,[int]$ChildExitCode=1,[switch]$ApplyChanges)
 $ids=@('recognized_baseline','execution_prerequisites','execution_disabled','addon_state_valid','private_rpc_acl');$checks=[ordered]@{}
 foreach($id in $ids){$items=@($Value.checks.PSObject.Properties|Where-Object{$_.Name -ceq $id});$checks[$id]=$items.Count -eq 1 -and $items[0].Value -is [bool] -and $items[0].Value -eq $true}
 $phases=@('preview','applied','verified','blocked','failed','keyword_operations_commit_pending')
 $phase=if($Value.phase -is [string] -and $Value.phase -cin $phases){$Value.phase}else{if($ApplyChanges){'keyword_operations_commit_pending'}else{'failed'}}
 $digest=if($Value.sourceSha256 -is [string] -and $Value.sourceSha256 -cmatch '^[a-f0-9]{64}$'){$Value.sourceSha256}else{$null}
 $expected=if($ApplyChanges){@('applied','verified')}else{@('preview','verified')}
 $sourceNames=@('supabase/migrations/20261204021355_autobid_advertising_profiles.sql','supabase/migrations/20261204021657_autobid_campaign_budget_intents.sql','supabase/migrations/20261204023528_autobid_cross_exclusion_plans.sql','supabase/migrations/20261204023703_autobid_rank_observation_source.sql','supabase/migrations/20261204030306_autobid_profile_start_guard.sql','supabase/migrations/20261204030938_autobid_group_advertising_intents.sql','supabase/migrations/20261204075802_autobid_campaign_advertising_intents.sql','supabase/migrations/20261204162847_autobid_scheduled_advertising_control.sql')
 $sources=@();$incomingSources=@($Value.sources)
 for($i=0;$i -lt $sourceNames.Count;$i++){if($i -lt $incomingSources.Count -and $incomingSources[$i].source -ceq $sourceNames[$i] -and $incomingSources[$i].sha256 -is [string] -and $incomingSources[$i].sha256 -cmatch '^[a-f0-9]{64}$'){$sources+= [pscustomobject]@{source=$sourceNames[$i];sha256=$incomingSources[$i].sha256}}}
 $ok=$Value.ok -is [bool] -and $Value.ok -eq $true -and $phase -cin $expected -and $ChildExitCode -eq 0 -and $null -ne $digest -and @($checks.Values|Where-Object{-not $_}).Count -eq 0 -and $incomingSources.Count -eq $sourceNames.Count -and $sources.Count -eq $sourceNames.Count
 if(-not $ok -and $phase -in @('preview','applied','verified')){$phase=if($ApplyChanges){'keyword_operations_commit_pending'}else{'failed'}}
 $report=[ordered]@{ok=$ok;phase=$phase;checks=$checks;sourceSha256=$digest;sources=$sources}
 if($Value.upgradeFromSha256 -is [string] -and $Value.upgradeFromSha256 -cmatch '^[a-f0-9]{64}$'){$report.upgradeFromSha256=$Value.upgradeFromSha256}
 if(-not $ok){$codes=@('invalid_configuration','keyword_operations_prerequisites_or_drift','keyword_operations_review_mismatch','keyword_operations_commit_unconfirmed','keyword_operations_install_failed');$report.code=if($phase -ceq 'keyword_operations_commit_pending'){'keyword_operations_commit_unconfirmed'}elseif($Value.code -is [string] -and $Value.code -cin $codes){$Value.code}else{'keyword_operations_install_failed'}}
 return [pscustomobject]$report
}

function Invoke-KitsnodeKeywordOperationsInstall {
 param([string]$Directory,[switch]$ApplyChanges,[string]$ReviewedSourceSha256)
 $child=$null;$vaultLease=$null;$started=$false
 try{
  if($ApplyChanges -and $ReviewedSourceSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_review'}
  $info=New-KitsnodeStandaloneProcessInfo -Directory $Directory
  $bundledNode=Join-Path $PSScriptRoot '..\..\runtime\node\node.exe'
  if(Test-Path -LiteralPath $bundledNode -PathType Leaf){$info.FileName=[IO.Path]::GetFullPath($bundledNode)}
  $settings=Get-Content -LiteralPath (Join-Path $Directory 'admin-server.json') -Raw|ConvertFrom-Json
  $lockPath=Join-Path $Directory 'runtime-secrets\.vault.lock';$lockInfo=Get-Item -LiteralPath $lockPath -Force
  if($lockInfo.PSIsContainer -or ($lockInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $lockInfo.Length -gt 1024){throw 'runtime_credential_unavailable'}
  $vaultLease=[IO.File]::Open($lockPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $runtime=Get-KitsnodeRuntimeCredential -SettingsDirectory $Directory -ProjectRef $settings.projectRef
  $info.ArgumentList.Clear();$info.ArgumentList.Add((Join-Path $PSScriptRoot 'install-keyword-operations.mjs'))
  $allowed=@('KITS_ADMIN_REQUEST_ORIGIN','KITS_ADMIN_PUBLIC_ORIGIN','KITS_ADMIN_SUPABASE_REF','KITS_ADMIN_PUBLISHABLE_KEY','KITS_ADMIN_ACTOR_ID','KITS_ADMIN_SERVER_PORT','KITS_ADMIN_TLS_CERTIFICATE_PATH','KITS_ADMIN_TLS_PRIVATE_KEY_PATH','KITS_ADMIN_DATABASE_CA_PATH','KITS_ADMIN_DATABASE_CA_SHA256')
  foreach($name in @($info.Environment.Keys)){if(($name -like 'KITS_ADMIN_*' -and $name -cnotin $allowed) -or $name -like 'KITS_NAVER_*' -or ($name -like 'KITS_AUTOBID_*' -and $name -cne 'KITS_AUTOBID_DATABASE_URL') -or $name -in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGPASSWORD','DATABASE_URL')){$info.Environment.Remove($name)|Out-Null}}
  $info.Environment['KITS_ADMIN_KEYWORD_OPERATIONS_INSTALL']='reviewed_addon';$info.Environment['KITS_ADMIN_KEYWORD_OPERATIONS_ACTION']=if($ApplyChanges){'apply'}else{'preview'};$info.Environment['KITS_ADMIN_RUNTIME_OPERATION_ID']=$runtime.operationId
  if($ApplyChanges){$info.Environment['KITS_ADMIN_KEYWORD_OPERATIONS_SOURCE_SHA256']=$ReviewedSourceSha256}
  if(-not ('KitsnodeKeywordOperationsInstallCapture' -as [type])){
   Add-Type -TypeDefinition @'
using System.IO;
using System.Text;
using System.Threading.Tasks;
public static class KitsnodeKeywordOperationsInstallCapture {
 public static async Task<string> ReadAsync(StreamReader reader,int limit){
  var buffer=new char[4096];var result=new StringBuilder();bool overflow=false;int count;
  while((count=await reader.ReadAsync(buffer,0,buffer.Length).ConfigureAwait(false))>0){if(!overflow&&count<=limit-result.Length)result.Append(buffer,0,count);else overflow=true;}
  return overflow?null:result.ToString();
 }
}
'@
  }
  $child=[Diagnostics.Process]::Start($info);$started=$true;$info.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null
  $stdoutTask=[KitsnodeKeywordOperationsInstallCapture]::ReadAsync($child.StandardOutput,16384);$stderrTask=[KitsnodeKeywordOperationsInstallCapture]::ReadAsync($child.StandardError,0)
  if(-not $child.WaitForExit(45000)){$child.Kill();throw 'child_timeout'}
  $drains=[Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdoutTask,$stderrTask));if(-not $drains.Wait(5000)){throw 'drain_timeout'}
  $raw=$stdoutTask.GetAwaiter().GetResult();if([string]::IsNullOrWhiteSpace($raw)){throw 'invalid_report'}
  $incoming=$raw|ConvertFrom-Json;$raw=$null;$result=ConvertTo-KitsnodeKeywordOperationsInstallReport -Value $incoming -ChildExitCode $child.ExitCode -ApplyChanges:$ApplyChanges
  Write-Output ($result|ConvertTo-Json -Depth 4 -Compress);return $(if($result.ok){0}else{1})
 }catch{
  if($started -and $ApplyChanges){Write-Output '{"ok":false,"phase":"keyword_operations_commit_pending","checks":{},"sourceSha256":null,"code":"keyword_operations_commit_unconfirmed"}'}
  else{Write-Output '{"ok":false,"phase":"failed","checks":{},"sourceSha256":null,"code":"keyword_operations_install_failed"}'}
  return 1
 }finally{if($null -ne $child){if(-not $child.HasExited){$child.Kill()};$child.Dispose()};if($null -ne $vaultLease){$vaultLease.Dispose()}}
}
if($MyInvocation.InvocationName -ne '.'){
 Write-Host $(if($keywordOperationsInstallApplyRequested){'Applying the reviewed keyword operations add-on. Bidding remains OFF.'}else{'Read-only keyword operations add-on preview. No login, advertising requests or DB changes.'})
 $output=@(Invoke-KitsnodeKeywordOperationsInstall -Directory $SettingsDirectory -ApplyChanges:$keywordOperationsInstallApplyRequested -ReviewedSourceSha256 $keywordOperationsInstallReviewedSourceSha256);$exitCode=$output[-1]
 foreach($item in $output[0..($output.Count-2)]){Write-Output $item};exit $exitCode
}
