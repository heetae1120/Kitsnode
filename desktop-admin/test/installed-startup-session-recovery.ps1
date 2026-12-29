#requires -Version 7.0
$ErrorActionPreference='Stop'
$scripts=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../scripts'))
. (Join-Path $scripts 'run-admin-installed-windows.ps1') -InstallRoot 'C:\Unused' -ExpectedSha256 ('a'*64)
. (Join-Path $scripts 'recover-installed-session-at-startup.ps1')
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('KitsSessionStartup-'+[Guid]::NewGuid().ToString('N'))
$oldAppData=$env:APPDATA
$settings=Join-Path $fixture 'settings'
$auth=Join-Path $fixture 'kitsnode-admin-desktop/auth-state'
$actor='11111111-1111-4111-8111-111111111111'
$session='22222222-2222-4222-8222-222222222222'
$operation='33333333-3333-4333-8333-333333333333'
$other='44444444-4444-4444-8444-444444444444'
$policyPath=Join-Path $settings 'startup-session-recovery.json'
$journalPath=Join-Path $auth 'session-journal.json'
try{
 $null=New-Item -ItemType Directory -Path $settings,$auth -Force
 $env:APPDATA=$fixture
 @{trustedAdminActorId=$actor;trustedProjectRef='fixture'}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $settings 'admin-client.json')
 @{administratorId=$actor;projectRef='fixture'}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $settings 'admin-server.json')
 foreach($case in @('no_consent','empty','live','absent','changed','busy','unknown','different_actor','unconfirmed')){
  @{version=1;enabled=($case -ne 'no_consent');actorId=$actor;projectRef='fixture'}|ConvertTo-Json|Set-Content -LiteralPath $policyPath
  $pending=@{operationId=$operation;sessionId=$session;actorId=$actor;kind='active'}
  if($case -eq 'empty'){$pending=$null}
  if($case -eq 'unknown'){$pending.kind='refresh'}
  if($case -eq 'different_actor'){$pending.actorId=$other}
  @{version=1;pending=$pending}|ConvertTo-Json|Set-Content -LiteralPath $journalPath
  $calls=[Collections.Generic.List[string]]::new()
  $run={
   param($ctx,$mode,$id)
   $calls.Add($mode)
   if($mode -ceq 'inspect'){
    if($case -eq 'busy'){return @{ok=$false;phase='application_running'}}
    if($case -eq 'changed'){return @{ok=$false;phase='session_not_confirmed';operationId=$other}}
    if($case -eq 'absent'){return @{ok=$true;phase='ready_to_resolve';operationId=$operation}}
    return @{ok=$false;phase='session_not_confirmed';operationId=$operation}
   }
   if($id -cne $operation){throw 'Wrong operation was forwarded'}
   if($case -eq 'unconfirmed'){return @{ok=$false;phase='session_not_confirmed'}}
   return @{ok=$true;phase='resolved'}
  }.GetNewClosure()
  $result=Invoke-KitsnodeInstalledStartupSessionRecovery -SettingsDirectory $settings -NodeExecutable 'C:\Fixture\node.exe' -DesktopExecutable 'C:\Fixture\KitsnodeAdmin.exe' -RunRecovery $run -ReadRuntime { return @{} }
  $actual=$result+':'+($calls -join ',')
  $expected=switch($case){
   'empty' {'skipped:'}
   'live' {'resolved:inspect,terminate'}
   'absent' {'resolved:inspect,resolve'}
   'changed' {'blocked:inspect'}
   'busy' {'blocked:inspect'}
   'unconfirmed' {'blocked:inspect,terminate'}
   default {'blocked:'}
  }
  if($actual -cne $expected){throw "$case expected $expected, got $actual"}
  "PASS $case"
 }
}finally{
 $env:APPDATA=$oldAppData
 foreach($file in @($policyPath,$journalPath,(Join-Path $settings 'admin-client.json'),(Join-Path $settings 'admin-server.json'))){
  if(Test-Path -LiteralPath $file){[IO.File]::Delete($file)}
 }
 foreach($dir in @($settings,$auth,(Split-Path -Parent $auth),$fixture)){
  if(Test-Path -LiteralPath $dir){[IO.Directory]::Delete($dir)}
 }
}
