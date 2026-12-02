#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [switch]$Create, [string]$SourceSha256, [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'issue-worker-credentials-windows.cmd [-SettingsDirectory <directory>] [-Create -SourceSha256 <reviewed hash>]'; Write-Host 'Default disabled. -Create issues the initial restricted DB login and stages a local DPAPI secret. No activation or advertising requests.'; return }
if ($MyInvocation.InvocationName -ne '.' -and -not $Create) { Write-Output '{"ok":false,"phase":"disabled","operationId":null,"roleName":"kitsnode_autobid_worker","code":"worker_credentials_disabled"}'; exit 0 }
$workerReviewedSource=$SourceSha256
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory

function ConvertTo-KitsnodeWorkerIssuanceReport {
  param($Value,[int]$ChildExitCode=1)
  $operation = if ($Value.operationId -is [string] -and $Value.operationId -cmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$') { $Value.operationId } else { $null }
  $phase='credential_commit_pending';$code='worker_commit_unconfirmed';$ok=$false
  if ($Value.roleName -ceq 'kitsnode_autobid_worker') {
    if ($Value.phase -ceq 'created' -and $Value.ok -is [bool] -and $Value.ok -eq $true -and $operation -and $ChildExitCode -eq 0) { $phase='created';$code=$null;$ok=$true }
    elseif ($Value.phase -ceq 'blocked' -and $Value.ok -is [bool] -and $Value.ok -eq $false -and $operation) { $phase='blocked';$code='worker_prerequisites_missing' }
    elseif ($Value.phase -ceq 'failed' -and $Value.ok -is [bool] -and $Value.ok -eq $false) { $phase='failed';$code=if($Value.code -ceq 'invalid_configuration'){'invalid_configuration'}else{'worker_credential_creation_failed'} }
    elseif ($Value.phase -ceq 'credential_cleanup_pending') { $phase='credential_cleanup_pending';$code='worker_vault_cleanup_failed' }
    elseif ($Value.code -ceq 'worker_stage_unconfirmed') { $code='worker_stage_unconfirmed' }
  }
  $report=[ordered]@{ok=$ok;phase=$phase;operationId=$operation;roleName='kitsnode_autobid_worker'}
  if($code){$report.code=$code};return [pscustomobject]$report
}

function Invoke-KitsnodeWorkerIssuance {
  param([string]$Directory)
  $child=$null;$started=$false
  try{
    $info=New-KitsnodeStandaloneProcessInfo -Directory $Directory
    $info.ArgumentList.Clear();$info.ArgumentList.Add((Join-Path $PSScriptRoot 'issue-worker-credentials.mjs'))
    foreach($name in @('KITS_ADMIN_STANDALONE_ENABLED','KITS_ADMIN_STANDALONE_APPLY','KITS_ADMIN_INSTALLATION_VERIFY','KITS_ADMIN_WORKER_CREDENTIALS_ENABLED','KITS_ADMIN_WORKER_VAULT_DIRECTORY','KITS_ADMIN_WORKER_PWSH_PATH')){$info.Environment.Remove($name)|Out-Null}
    $allowed=@('KITS_ADMIN_REQUEST_ORIGIN','KITS_ADMIN_PUBLIC_ORIGIN','KITS_ADMIN_SUPABASE_REF','KITS_ADMIN_PUBLISHABLE_KEY','KITS_ADMIN_ACTOR_ID','KITS_ADMIN_SERVER_PORT','KITS_ADMIN_TLS_CERTIFICATE_PATH','KITS_ADMIN_TLS_PRIVATE_KEY_PATH','KITS_ADMIN_DATABASE_CA_PATH','KITS_ADMIN_DATABASE_CA_SHA256','KITS_AUTOBID_DATABASE_URL')
    foreach($name in @($info.Environment.Keys)){if(($name -like 'KITS_*' -and $name -cnotin $allowed) -or $name -in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGPASSWORD','PGOPTIONS','DATABASE_URL')){$info.Environment.Remove($name)|Out-Null}}
    if($workerReviewedSource -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_review'}
    $info.Environment['KITS_ADMIN_WORKER_SOURCE_SHA256']=$workerReviewedSource
    $info.Environment['KITS_ADMIN_WORKER_CREDENTIALS_ENABLED']='initial_worker'
    $info.Environment['KITS_ADMIN_WORKER_VAULT_DIRECTORY']=[IO.Path]::GetFullPath((Join-Path $Directory 'worker-secrets'))
    $info.Environment['KITS_ADMIN_WORKER_PWSH_PATH']=Join-Path $PSHOME 'pwsh.exe'
    if(-not ('KitsnodeWorkerIssuanceCapture' -as [type])){
      Add-Type -TypeDefinition @'
using System.IO;
using System.Text;
using System.Threading.Tasks;
public static class KitsnodeWorkerIssuanceCapture {
  public static async Task<string> ReadAsync(StreamReader reader,int limit) {
    var buffer=new char[4096];var result=new StringBuilder();bool overflow=false;int count;
    while((count=await reader.ReadAsync(buffer,0,buffer.Length).ConfigureAwait(false))>0){if(!overflow&&count<=limit-result.Length)result.Append(buffer,0,count);else overflow=true;}
    return overflow?null:result.ToString();
  }
}
'@
    }
    $child=[Diagnostics.Process]::Start($info);$started=$true;$info.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null
    $stdoutTask=[KitsnodeWorkerIssuanceCapture]::ReadAsync($child.StandardOutput,16384)
    $stderrTask=[KitsnodeWorkerIssuanceCapture]::ReadAsync($child.StandardError,0)
    if(-not $child.WaitForExit(60000)){$child.Kill();throw 'child_timeout'}
    $drains=[Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdoutTask,$stderrTask));if(-not $drains.Wait(5000)){throw 'drain_timeout'}
    $raw=$stdoutTask.GetAwaiter().GetResult();if([string]::IsNullOrWhiteSpace($raw)){throw 'invalid_report'}
    $incoming=$raw|ConvertFrom-Json;$raw=$null
    $result=ConvertTo-KitsnodeWorkerIssuanceReport -Value $incoming -ChildExitCode $child.ExitCode
    Write-Output ($result|ConvertTo-Json -Depth 3 -Compress);return $(if($result.ok){0}else{1})
  }catch{
    if($started){Write-Output '{"ok":false,"phase":"credential_commit_pending","operationId":null,"roleName":"kitsnode_autobid_worker","code":"worker_commit_unconfirmed"}'}
    else{Write-Output '{"ok":false,"phase":"failed","operationId":null,"roleName":"kitsnode_autobid_worker","code":"invalid_configuration"}'}
    return 1
  }finally{if($null -ne $child){if(-not $child.HasExited){$child.Kill()};$child.Dispose()}}
}

if ($MyInvocation.InvocationName -ne '.') {
  Write-Host 'Initial restricted DB credential issuance. No administrator activation, scheduler or advertising request.'
  $output=@(Invoke-KitsnodeWorkerIssuance -Directory $SettingsDirectory);$exitCode=$output[-1]
  foreach($item in $output[0..($output.Count-2)]){Write-Output $item};exit $exitCode
}
