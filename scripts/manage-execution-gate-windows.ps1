#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[ValidateSet('Enable','Disable')][string]$Action='Enable',[switch]$Apply,[string]$GateVersion,[string]$ReviewDigest,[string]$ReviewedAtMs,[Alias('?')][switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Host 'manage-execution-gate-windows.cmd [-Action Enable|Disable] [-Apply -GateVersion <reviewed xmin> -ReviewDigest <digest> -ReviewedAtMs <timestamp>]';Write-Host 'Default read-only preview. Gate only; never changes rules, approvals, settings or credentials.';return}
# Shared provisioning binds its own Apply parameter in this scope.
$gateApplyRequested=[bool]$Apply
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory
. (Join-Path $PSScriptRoot 'read-admin-runtime-credential.ps1')
. (Join-Path $PSScriptRoot 'read-admin-worker-credential.ps1')
. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')

function ConvertTo-KitsnodeExecutionGateReport {
 param($Value,[int]$ChildExitCode=1,[string]$TargetAction='Enable',[switch]$ApplyChanges)
 $ids=@('owner_connection','gate_identity','administrator_ready','designated_administrator','administrator_healthy','baseline_manifest','history_installation','cleanup_installation','budget_installation','controls_installation','preparation_installation','worker_installation','runtime_role_restricted','worker_role_restricted','worker_readiness','no_unresolved_attempts','rules_stopped');$checks=[ordered]@{}
 foreach($id in $ids){$items=@($Value.checks.PSObject.Properties|Where-Object{$_.Name -ceq $id});$checks[$id]=$items.Count -eq 1 -and $items[0].Value -is [bool] -and $items[0].Value -eq $true}
 $phases=@('preview','enabled','disabled','blocked','failed','gate_commit_pending');$phase=if($Value.phase -is [string] -and $Value.phase -cin $phases){$Value.phase}else{'failed'}
 $expected=if(-not $ApplyChanges){'preview'}elseif($TargetAction -ceq 'Enable'){'enabled'}else{'disabled'}
 $validChecks=if($TargetAction -ceq 'Disable'){$checks.owner_connection -and $checks.gate_identity}else{@($checks.Values|Where-Object{-not $_}).Count -eq 0}
 $validVersion=$Value.gateVersion -is [string] -and $Value.gateVersion -cmatch '^(0|[1-9][0-9]{0,9})$' -and [bigint]$Value.gateVersion -le 4294967295
 $validDigest=$Value.reviewDigest -is [string] -and $Value.reviewDigest -cmatch '^[a-f0-9]{64}$'
 $validTime=($Value.reviewedAtMs -is [long] -or $Value.reviewedAtMs -is [int]) -and $Value.reviewedAtMs -ge 0 -and $Value.reviewedAtMs -le 9007199254740991
 $ok=$Value.ok -is [bool] -and $Value.ok -eq $true -and $ChildExitCode -eq 0 -and $phase -ceq $expected -and $Value.action -ceq $TargetAction.ToLowerInvariant() -and $validChecks -and $validVersion -and $validDigest -and $validTime -and $Value.gateEnabled -is [bool] -and (-not $ApplyChanges -or $Value.gateEnabled -eq ($TargetAction -ceq 'Enable'))
 if(-not $ok -and $phase -cin @('preview','enabled','disabled')){$phase=if($ApplyChanges){'gate_commit_pending'}else{'failed'}}
 $report=[ordered]@{ok=$ok;phase=$phase;action=$TargetAction.ToLowerInvariant();checks=$checks;gateEnabled=$(if($Value.gateEnabled -is [bool]){$Value.gateEnabled}else{$null});gateVersion=$(if($validVersion){$Value.gateVersion}else{$null});reviewedAtMs=$(if($validTime){$Value.reviewedAtMs}else{$null});reviewDigest=$(if($validDigest){$Value.reviewDigest}else{$null})}
 if(-not $ok){$codes=@('invalid_configuration','owner_connection_required','gate_review_expired','gate_review_mismatch','gate_prerequisites_missing','gate_commit_unconfirmed','gate_management_failed');$report.code=if($phase -ceq 'gate_commit_pending'){'gate_commit_unconfirmed'}elseif($Value.code -is [string] -and $Value.code -cin $codes){$Value.code}else{'gate_management_failed'}}
 return [pscustomobject]$report
}

function Invoke-KitsnodeExecutionGateManagement {
 param([string]$Directory,[string]$TargetAction='Enable',[switch]$ApplyChanges,[string]$ReviewedVersion,[string]$ReviewedDigest,[string]$ReviewedTime)
 $child=$null;$leases=[Collections.Generic.List[IO.FileStream]]::new();$started=$false;$info=$null;$settingsLease=$null
 try{
  if($TargetAction -ieq 'Enable'){$TargetAction='Enable'}elseif($TargetAction -ieq 'Disable'){$TargetAction='Disable'}
  if($TargetAction -cnotin @('Enable','Disable') -or $ApplyChanges -and ($ReviewedVersion -cnotmatch '^(0|[1-9][0-9]{0,9})$' -or [bigint]$ReviewedVersion -gt 4294967295 -or $ReviewedDigest -cnotmatch '^[a-f0-9]{64}$' -or $ReviewedTime -cnotmatch '^(0|[1-9][0-9]{0,15})$')){throw 'invalid_review'}
  $settingsLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $Directory -MaintenanceStop:($TargetAction -ceq 'Disable')
  $info=New-KitsnodeStandaloneProcessInfo -Directory $Directory
  # The installer factory is shared, but every inherited action/API/worker
  # option is discarded before adding this tool's explicit fixed environment.
  foreach($key in @($info.Environment.Keys)){if($key -like 'KITS_*' -and $key -notin @('KITS_ADMIN_REQUEST_ORIGIN','KITS_ADMIN_PUBLIC_ORIGIN','KITS_ADMIN_SUPABASE_REF','KITS_ADMIN_PUBLISHABLE_KEY','KITS_ADMIN_ACTOR_ID','KITS_ADMIN_SERVER_PORT','KITS_ADMIN_TLS_CERTIFICATE_PATH','KITS_ADMIN_TLS_PRIVATE_KEY_PATH','KITS_ADMIN_DATABASE_CA_PATH','KITS_ADMIN_DATABASE_CA_SHA256','KITS_AUTOBID_DATABASE_URL') -or $key -in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGPASSWORD','PGOPTIONS','DATABASE_URL','ELECTRON_RUN_AS_NODE')){$info.Environment.Remove($key)|Out-Null}}
  if($TargetAction -ceq 'Enable'){
   $settings=Get-Content -LiteralPath (Join-Path $Directory 'admin-server.json') -Raw|ConvertFrom-Json
   foreach($vault in @('runtime-secrets','worker-secrets')){ $lockPath=Join-Path $Directory ($vault+'/.vault.lock');$entry=Get-Item -LiteralPath $lockPath -Force;if($entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $entry.Length -gt 1024){throw 'invalid_vault_lease'};$leases.Add([IO.File]::Open($lockPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)) }
   $runtime=Get-KitsnodeRuntimeCredential -SettingsDirectory $Directory -ProjectRef $settings.projectRef
   $worker=Get-KitsnodeWorkerCredential -SettingsDirectory $Directory -ProjectRef $settings.projectRef
   $info.Environment['KITS_ADMIN_RUNTIME_OPERATION_ID']=$runtime.operationId;$info.Environment['KITS_ADMIN_WORKER_OPERATION_ID']=$worker.operationId
   $info.Environment['KITS_AUTOBID_WORKER_DATABASE_URL']=[Net.NetworkCredential]::new('', $worker.databaseUrl).Password
  }
  $info.ArgumentList.Clear();$info.ArgumentList.Add((Join-Path $PSScriptRoot 'manage-execution-gate.mjs'))
  $info.Environment['KITS_ADMIN_GATE_MANAGEMENT']='reviewed_gate';$info.Environment['KITS_ADMIN_GATE_ACTION']=$TargetAction.ToLowerInvariant()
  if($ApplyChanges){$info.Environment['KITS_ADMIN_GATE_APPLY']='reviewed_change';$info.Environment['KITS_ADMIN_GATE_VERSION']=$ReviewedVersion;$info.Environment['KITS_ADMIN_GATE_DIGEST']=$ReviewedDigest;$info.Environment['KITS_ADMIN_GATE_REVIEWED_AT']=$ReviewedTime}
  if(-not ('KitsnodeExecutionGateCapture' -as [type])){Add-Type -TypeDefinition @'
using System.IO;using System.Text;using System.Threading.Tasks;
public static class KitsnodeExecutionGateCapture { public static async Task<string> ReadAsync(StreamReader reader,int limit){var result=new StringBuilder();var buffer=new char[4096];bool overflow=false;int n;while((n=await reader.ReadAsync(buffer,0,buffer.Length).ConfigureAwait(false))>0){if(!overflow&&n<=limit-result.Length)result.Append(buffer,0,n);else overflow=true;}return overflow?null:result.ToString();} }
'@}
  $child=[Diagnostics.Process]::Start($info);$started=$true;foreach($secretName in @('KITS_AUTOBID_DATABASE_URL','KITS_AUTOBID_WORKER_DATABASE_URL')){$info.Environment.Remove($secretName)|Out-Null}
  $stdout=[KitsnodeExecutionGateCapture]::ReadAsync($child.StandardOutput,16384);$stderr=[KitsnodeExecutionGateCapture]::ReadAsync($child.StandardError,0)
  if(-not $child.WaitForExit(45000)){$child.Kill();throw 'gate_timeout'}
  if(-not [Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdout,$stderr)).Wait(5000)){throw 'gate_timeout'}
  $value=$stdout.GetAwaiter().GetResult()|ConvertFrom-Json
  $report=ConvertTo-KitsnodeExecutionGateReport -Value $value -ChildExitCode $child.ExitCode -TargetAction $TargetAction -ApplyChanges:$ApplyChanges
  Write-Output ($report|ConvertTo-Json -Depth 4 -Compress);return $(if($report.ok){0}else{1})
 }catch{Write-Output $(if($started -and $ApplyChanges){'{"ok":false,"phase":"gate_commit_pending","code":"gate_commit_unconfirmed"}'}else{'{"ok":false,"phase":"failed","code":"gate_management_failed"}'});return 1}
 finally{if($null -ne $info){foreach($secretName in @('KITS_AUTOBID_DATABASE_URL','KITS_AUTOBID_WORKER_DATABASE_URL')){$info.Environment.Remove($secretName)|Out-Null}};if($null -ne $child){if(-not $child.HasExited){$child.Kill()};$child.Dispose()};foreach($lease in $leases){$lease.Dispose()};Close-KitsnodePublicSettingsLease $settingsLease}
}
if($MyInvocation.InvocationName -ne '.'){
 $items=@(Invoke-KitsnodeExecutionGateManagement -Directory $SettingsDirectory -TargetAction $Action -ApplyChanges:$gateApplyRequested -ReviewedVersion $GateVersion -ReviewedDigest $ReviewDigest -ReviewedTime $ReviewedAtMs);$exitCode=$items[-1];foreach($item in $items[0..($items.Count-2)]){Write-Output $item};exit $exitCode
}
