#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [switch]$Create, [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'issue-admin-runtime-credentials-windows.cmd [-SettingsDirectory <directory>] [-Create]'; Write-Host 'Default disabled. -Create issues the initial restricted DB login and stages a local DPAPI secret. No activation or advertising requests.'; return }
if ($MyInvocation.InvocationName -ne '.' -and -not $Create) { Write-Output '{"ok":false,"phase":"disabled","operationId":null,"roleName":"kitsnode_autobid_runtime","code":"runtime_credentials_disabled"}'; exit 0 }
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory

function ConvertTo-KitsnodeRuntimeIssuanceReport {
  param($Value,[int]$ChildExitCode=1)
  $operation = if ($Value.operationId -is [string] -and $Value.operationId -cmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$') { $Value.operationId } else { $null }
  $phase='credential_commit_pending';$code='runtime_commit_unconfirmed';$ok=$false
  if ($Value.roleName -ceq 'kitsnode_autobid_runtime') {
    if ($Value.phase -ceq 'created' -and $Value.ok -is [bool] -and $Value.ok -eq $true -and $operation -and $ChildExitCode -eq 0) { $phase='created';$code=$null;$ok=$true }
    elseif ($Value.phase -ceq 'blocked' -and $Value.ok -is [bool] -and $Value.ok -eq $false -and $operation) { $phase='blocked';$code='runtime_prerequisites_missing' }
    elseif ($Value.phase -ceq 'failed' -and $Value.ok -is [bool] -and $Value.ok -eq $false) { $phase='failed';$code=if($Value.code -ceq 'invalid_configuration'){'invalid_configuration'}else{'runtime_credential_creation_failed'} }
    elseif ($Value.phase -ceq 'credential_cleanup_pending') { $phase='credential_cleanup_pending';$code='runtime_vault_cleanup_failed' }
    elseif ($Value.code -ceq 'runtime_stage_unconfirmed') { $code='runtime_stage_unconfirmed' }
  }
  $report=[ordered]@{ok=$ok;phase=$phase;operationId=$operation;roleName='kitsnode_autobid_runtime'}
  if($code){$report.code=$code};return [pscustomobject]$report
}

function Invoke-KitsnodeRuntimeIssuance {
  param([string]$Directory)
  $child=$null;$started=$false
  try{
    $info=New-KitsnodeStandaloneProcessInfo -Directory $Directory
    $info.ArgumentList.Clear();$info.ArgumentList.Add((Join-Path $PSScriptRoot 'issue-admin-runtime-credentials.mjs'))
    foreach($name in @('KITS_ADMIN_STANDALONE_ENABLED','KITS_ADMIN_STANDALONE_APPLY','KITS_ADMIN_INSTALLATION_VERIFY','KITS_ADMIN_RUNTIME_CREDENTIALS_ENABLED','KITS_ADMIN_RUNTIME_VAULT_DIRECTORY','KITS_ADMIN_RUNTIME_PWSH_PATH')){$info.Environment.Remove($name)|Out-Null}
    $info.Environment['KITS_ADMIN_RUNTIME_CREDENTIALS_ENABLED']='initial_runtime'
    $info.Environment['KITS_ADMIN_RUNTIME_VAULT_DIRECTORY']=[IO.Path]::GetFullPath((Join-Path $Directory 'runtime-secrets'))
    $info.Environment['KITS_ADMIN_RUNTIME_PWSH_PATH']=Join-Path $PSHOME 'pwsh.exe'
    if(-not ('KitsnodeRuntimeIssuanceCapture' -as [type])){
      Add-Type -TypeDefinition @'
using System.IO;
using System.Text;
using System.Threading.Tasks;
public static class KitsnodeRuntimeIssuanceCapture {
  public static async Task<string> ReadAsync(StreamReader reader,int limit) {
    var buffer=new char[4096];var result=new StringBuilder();bool overflow=false;int count;
    while((count=await reader.ReadAsync(buffer,0,buffer.Length).ConfigureAwait(false))>0){if(!overflow&&count<=limit-result.Length)result.Append(buffer,0,count);else overflow=true;}
    return overflow?null:result.ToString();
  }
}
'@
    }
    $child=[Diagnostics.Process]::Start($info);$started=$true;$info.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null
    $stdoutTask=[KitsnodeRuntimeIssuanceCapture]::ReadAsync($child.StandardOutput,16384)
    $stderrTask=[KitsnodeRuntimeIssuanceCapture]::ReadAsync($child.StandardError,0)
    if(-not $child.WaitForExit(60000)){$child.Kill();throw 'child_timeout'}
    $drains=[Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdoutTask,$stderrTask));if(-not $drains.Wait(5000)){throw 'drain_timeout'}
    $raw=$stdoutTask.GetAwaiter().GetResult();if([string]::IsNullOrWhiteSpace($raw)){throw 'invalid_report'}
    $incoming=$raw|ConvertFrom-Json;$raw=$null
    $result=ConvertTo-KitsnodeRuntimeIssuanceReport -Value $incoming -ChildExitCode $child.ExitCode
    Write-Output ($result|ConvertTo-Json -Depth 3 -Compress);return $(if($result.ok){0}else{1})
  }catch{
    if($started){Write-Output '{"ok":false,"phase":"credential_commit_pending","operationId":null,"roleName":"kitsnode_autobid_runtime","code":"runtime_commit_unconfirmed"}'}
    else{Write-Output '{"ok":false,"phase":"failed","operationId":null,"roleName":"kitsnode_autobid_runtime","code":"invalid_configuration"}'}
    return 1
  }finally{if($null -ne $child){if(-not $child.HasExited){$child.Kill()};$child.Dispose()}}
}

if ($MyInvocation.InvocationName -ne '.') {
  Write-Host 'Initial restricted DB credential issuance. No administrator activation, scheduler or advertising request.'
  $output=@(Invoke-KitsnodeRuntimeIssuance -Directory $SettingsDirectory);$exitCode=$output[-1]
  foreach($item in $output[0..($output.Count-2)]){Write-Output $item};exit $exitCode
}
