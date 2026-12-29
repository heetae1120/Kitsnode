#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[switch]$Resolve,[string]$OperationId,[switch]$TerminatePreviousSession)
$ErrorActionPreference='Stop'

function Invoke-KitsnodeSessionRecovery {
 param([string]$Directory,[switch]$ResolveChanges,[string]$ReviewedOperationId,[switch]$TerminatePrevious)

 $handles=[Collections.Generic.List[IO.FileStream]]::new()
 try {
  $uuid='^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$'
  if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory)){throw 'invalid_configuration'}
  if(($ResolveChanges -and $ReviewedOperationId -cnotmatch $uuid) -or ($TerminatePrevious -and -not $ResolveChanges)){throw 'invalid_review'}

  $install=Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'
  $pointerPath=Join-Path $install 'current.json'
  $pointer=Get-Content -LiteralPath $pointerPath -Raw|ConvertFrom-Json
  if($pointer.aggregateSha256 -cnotmatch '^[0-9a-f]{64}$'){throw 'invalid_installed_pointer'}
  . (Join-Path $PSScriptRoot 'run-admin-installed-windows.ps1') -InstallRoot $install -ExpectedSha256 $pointer.aggregateSha256
  $release=Open-KitsnodeInstalledVerifiedRelease -InstallRoot $install -ExpectedSha256 $pointer.aggregateSha256 -Handles $handles -ForMaintenance
  $installedScripts=Join-Path $release 'app/scripts'
  . (Join-Path $installedScripts 'read-admin-runtime-credential.ps1')
  . (Join-Path $installedScripts 'recover-installed-session-at-startup.ps1')

  $clientPath=Join-Path $Directory 'admin-client.json'
  $serverPath=Join-Path $Directory 'admin-server.json'
  foreach($file in @($clientPath,$serverPath)){
   Assert-KitsnodeInstalledRegularPath $file
   $length=(Get-Item -LiteralPath $file).Length
   if($length -lt 1 -or $length -gt 8192){throw 'invalid_configuration'}
  }
  $server=Get-Content -LiteralPath $serverPath -Raw|ConvertFrom-Json
  $client=Get-Content -LiteralPath $clientPath -Raw|ConvertFrom-Json
  if($server.administratorId -cne $client.trustedAdminActorId -or $server.projectRef -cne $client.trustedProjectRef){throw 'invalid_configuration'}
  $context=@{
   SettingsDirectory=$Directory
   ConfigPath=$clientPath
   Server=$server
   Runtime=(Get-KitsnodeRuntimeCredential -SettingsDirectory $Directory -ProjectRef $server.projectRef)
   NodeExecutable=(Join-Path $release 'runtime/node/node.exe')
   DesktopExecutable=(Join-Path $release 'desktop/KitsnodeAdmin.exe')
  }
  $mode=if($TerminatePrevious){'terminate'}elseif($ResolveChanges){'resolve'}else{'inspect'}
  $result=Invoke-KitsnodeStartupRecoveryChild -Context $context -Mode $mode -OperationId $ReviewedOperationId
  $phases=@('no_recovery_needed','ready_to_resolve','resolved','issuance_unknown','blocked','review_mismatch','journal_changed','session_not_confirmed','unavailable','application_running')
  $phase=if($result.phase -is [string] -and $result.phase -cin $phases){$result.phase}else{'unavailable'}
  $ok=$result.ok -eq $true -and $phase -cin @('no_recovery_needed','ready_to_resolve','resolved') -and ($phase -cne 'resolved' -or $ResolveChanges)
  $report=[ordered]@{ok=$ok;phase=$phase}
  if($result.operationId -is [string] -and $result.operationId -cmatch $uuid){$report.operationId=$result.operationId}
  Write-Output ($report|ConvertTo-Json -Compress)
  return $(if($ok){0}else{1})
 }catch{
  Write-Output '{"ok":false,"phase":"unavailable"}'
  return 1
 }finally{
  foreach($handle in $handles){$handle.Dispose()}
 }
}

if($MyInvocation.InvocationName -ne '.'){
 $items=@(Invoke-KitsnodeSessionRecovery -Directory $SettingsDirectory -ResolveChanges:$Resolve -ReviewedOperationId $OperationId -TerminatePrevious:$TerminatePreviousSession)
 Write-Output $items[0]
 exit $items[-1]
}
