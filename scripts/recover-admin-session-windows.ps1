#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[switch]$Resolve,[string]$OperationId,[switch]$TerminatePreviousSession)
$ErrorActionPreference='Stop'
function New-KitsnodeSessionRecoveryProcessInfo {
 param([string]$Directory,[switch]$ResolveChanges,[string]$ReviewedOperationId,[switch]$TerminatePrevious)
 if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory)){throw 'invalid_configuration'}
 if($ResolveChanges -and $ReviewedOperationId -cnotmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$'){throw 'invalid_review'}
 if($TerminatePrevious -and -not $ResolveChanges){throw 'invalid_review'}
 foreach($name in @('admin-server.json','admin-client.json')){
  $file=Get-Item -LiteralPath (Join-Path $Directory $name) -Force
  if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt 8192){throw 'invalid_configuration'}
 }
 $server=Get-Content -LiteralPath (Join-Path $Directory 'admin-server.json') -Raw|ConvertFrom-Json
 $client=Get-Content -LiteralPath (Join-Path $Directory 'admin-client.json') -Raw|ConvertFrom-Json
 if($server.administratorId -cne $client.trustedAdminActorId -or $server.projectRef -cne $client.trustedProjectRef){throw 'invalid_configuration'}
 . (Join-Path $PSScriptRoot 'read-admin-runtime-credential.ps1')
 $runtime=Get-KitsnodeRuntimeCredential -SettingsDirectory $Directory -ProjectRef $server.projectRef
 $node=Join-Path $env:USERPROFILE 'node24-kits\node-v24.14.1-win-x64\node.exe'
 if(-not (Test-Path -LiteralPath $node)){$node=(Get-Command node.exe -ErrorAction Stop).Source}
 $electron=Join-Path $PSScriptRoot '..\desktop-admin\node_modules\electron\dist\electron.exe'
 $source=Join-Path $PSScriptRoot '..\desktop-admin'
 foreach($file in @($node,$electron)){ $info=Get-Item -LiteralPath $file -Force;if($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'invalid_configuration'} }
 $info=[Diagnostics.ProcessStartInfo]::new([IO.Path]::GetFullPath($electron));$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
 $info.ArgumentList.Add([IO.Path]::GetFullPath($source))
 foreach($name in @($info.Environment.Keys)){if($name -like 'KITS_*' -or $name -in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGPASSWORD','PGOPTIONS','DATABASE_URL','ELECTRON_RUN_AS_NODE')){$info.Environment.Remove($name)|Out-Null}}
 $info.Environment['KITS_ADMIN_SESSION_RECOVERY']=if($ResolveChanges){'resolve'}else{'inspect'}
 if($TerminatePrevious){
  $ownerPath=Join-Path $Directory 'server-secrets.clixml'
  $ownerInfo=Get-Item -LiteralPath $ownerPath -Force
  if($ownerInfo.PSIsContainer -or ($ownerInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $ownerInfo.Length -gt 65536){throw 'invalid_configuration'}
  $owner=Import-Clixml -LiteralPath $ownerPath
  if($owner.databaseUrl -isnot [Security.SecureString]){throw 'invalid_configuration'}
  $info.Environment['KITS_ADMIN_SESSION_RECOVERY']='terminate'
  $info.Environment['KITS_ADMIN_RECOVERY_DATABASE_URL']=[Net.NetworkCredential]::new('', $owner.databaseUrl).Password
 }
 if($ResolveChanges){$info.Environment['KITS_ADMIN_RECOVERY_OPERATION_ID']=$ReviewedOperationId}
 $info.Environment['KITS_ADMIN_CONFIG']=Join-Path $Directory 'admin-client.json';$info.Environment['KITS_ADMIN_RECOVERY_NODE']=$node
 $info.Environment['KITS_ADMIN_ACTOR_ID']=$server.administratorId;$info.Environment['KITS_ADMIN_SUPABASE_REF']=$server.projectRef
 if($null -ne $server.databaseCertificatePath){$info.Environment['KITS_ADMIN_DATABASE_CA_PATH']=$server.databaseCertificatePath;$info.Environment['KITS_ADMIN_DATABASE_CA_SHA256']=$server.databaseCertificateSha256}
 $info.Environment['KITS_AUTOBID_DATABASE_URL']=[Net.NetworkCredential]::new('', $runtime.databaseUrl).Password
 return $info
}
function Invoke-KitsnodeSessionRecovery {
 param([string]$Directory,[switch]$ResolveChanges,[string]$ReviewedOperationId,[switch]$TerminatePrevious)
 $child=$null
 try{
  $info=New-KitsnodeSessionRecoveryProcessInfo -Directory $Directory -ResolveChanges:$ResolveChanges -ReviewedOperationId $ReviewedOperationId -TerminatePrevious:$TerminatePrevious
  if(-not ('KitsnodeSessionRecoveryCapture' -as [type])){Add-Type -TypeDefinition @'
using System.IO; using System.Text; using System.Threading.Tasks;
public static class KitsnodeSessionRecoveryCapture {
 public static async Task<string> ReadAsync(StreamReader reader,int limit){var result=new StringBuilder();var buffer=new char[1024];bool overflow=false;int n;while((n=await reader.ReadAsync(buffer,0,buffer.Length).ConfigureAwait(false))>0){if(!overflow&&n<=limit-result.Length)result.Append(buffer,0,n);else overflow=true;}return overflow?null:result.ToString();}
}
'@}
  $child=[Diagnostics.Process]::Start($info);$info.Environment.Clear()
  $stdout=[KitsnodeSessionRecoveryCapture]::ReadAsync($child.StandardOutput,2048);$stderr=[KitsnodeSessionRecoveryCapture]::ReadAsync($child.StandardError,0)
  $recoveryTimeout=if($TerminatePrevious){45000}else{25000}
  if(-not $child.WaitForExit($recoveryTimeout)){$child.Kill($true);throw 'timeout'}
  if(-not [Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdout,$stderr)).Wait(5000)){throw 'timeout'}
  $result=$stdout.GetAwaiter().GetResult()|ConvertFrom-Json
  $phases=@('no_recovery_needed','ready_to_resolve','resolved','issuance_unknown','blocked','review_mismatch','journal_changed','session_not_confirmed','unavailable','application_running')
  $phase=if($result.phase -is [string] -and $result.phase -cin $phases){$result.phase}else{'unavailable'}
  $ok=$result.ok -is [bool] -and $result.ok -eq $true -and $child.ExitCode -eq 0 -and $phase -cin @('no_recovery_needed','ready_to_resolve','resolved') -and ($phase -cne 'resolved' -or $ResolveChanges)
  $report=[ordered]@{ok=$ok;phase=$phase}
  if($result.operationId -is [string] -and $result.operationId -cmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$'){$report.operationId=$result.operationId}
  Write-Output ($report|ConvertTo-Json -Compress);return $(if($ok){0}else{1})
 }catch{Write-Output '{"ok":false,"phase":"unavailable"}';return 1}
 finally{if($null -ne $child){if(-not $child.HasExited){$child.Kill($true)};$child.Dispose()}}
}
if($MyInvocation.InvocationName -ne '.'){
 $items=@(Invoke-KitsnodeSessionRecovery -Directory $SettingsDirectory -ResolveChanges:$Resolve -ReviewedOperationId $OperationId -TerminatePrevious:$TerminatePreviousSession)
 $exitCode=$items[-1];foreach($item in $items[0..($items.Count-2)]){Write-Output $item};exit $exitCode
}
