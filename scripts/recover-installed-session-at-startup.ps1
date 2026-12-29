#requires -Version 7.0
# Called only by the verified installed supervisor while it holds the launch lock.
function Invoke-KitsnodeStartupRecoveryChild {
 param($Context,[ValidateSet('inspect','resolve','terminate')][string]$Mode,[string]$OperationId)

 $info=[Diagnostics.ProcessStartInfo]::new($Context.DesktopExecutable)
 $info.UseShellExecute=$false
 $info.CreateNoWindow=$true
 $info.RedirectStandardOutput=$true
 $info.RedirectStandardError=$true
 $info.Environment.Clear()
 $clean=Get-KitsnodeInstalledCleanEnvironment
 foreach($key in $clean.Keys){$info.Environment[$key]=$clean[$key]}
 $info.Environment['KITS_ADMIN_SESSION_RECOVERY']=$Mode
 $info.Environment['KITS_ADMIN_CONFIG']=$Context.ConfigPath
 $info.Environment['KITS_ADMIN_RECOVERY_NODE']=$Context.NodeExecutable
 $info.Environment['KITS_ADMIN_ACTOR_ID']=$Context.Server.administratorId
 $info.Environment['KITS_ADMIN_SUPABASE_REF']=$Context.Server.projectRef
 $info.Environment['KITS_AUTOBID_DATABASE_URL']=[Net.NetworkCredential]::new('', $Context.Runtime.databaseUrl).Password
 if($OperationId){$info.Environment['KITS_ADMIN_RECOVERY_OPERATION_ID']=$OperationId}
 if($Context.Server.databaseCertificatePath){
  $info.Environment['KITS_ADMIN_DATABASE_CA_PATH']=$Context.Server.databaseCertificatePath
  $info.Environment['KITS_ADMIN_DATABASE_CA_SHA256']=$Context.Server.databaseCertificateSha256
 }
 if($Mode -ceq 'terminate'){
  $ownerPath=Join-Path $Context.SettingsDirectory 'server-secrets.clixml'
  Assert-KitsnodeInstalledRegularPath $ownerPath
  $ownerFile=Get-Item -LiteralPath $ownerPath
  $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
  if($ownerFile.Length -lt 1 -or $ownerFile.Length -gt 65536 -or (Get-Acl -LiteralPath $ownerPath).Owner -cne $sid.Translate([Security.Principal.NTAccount]).Value){throw 'invalid_recovery_vault'}
  $owner=Import-Clixml -LiteralPath $ownerPath
  if($owner.databaseUrl -isnot [Security.SecureString]){throw 'invalid_recovery_vault'}
  $info.Environment['KITS_ADMIN_RECOVERY_DATABASE_URL']=[Net.NetworkCredential]::new('', $owner.databaseUrl).Password
 }
 $child=$null
 try{
  $child=[Diagnostics.Process]::Start($info)
  $info.Environment.Clear()
  $output=$child.StandardOutput.ReadToEndAsync()
  $child.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null) | Out-Null
  $deadline=if($Mode -ceq 'terminate'){33000}else{17000}
  if(-not $child.WaitForExit($deadline) -or -not $output.Wait(1000)){throw 'recovery_timeout'}
  $text=$output.GetAwaiter().GetResult()
  if($text.Length -gt 1024){throw 'invalid_recovery_reply'}
  $reply=ConvertFrom-Json -InputObject $text
  if($reply.ok -isnot [bool] -or $reply.ok -ne ($child.ExitCode -eq 0)){throw 'invalid_recovery_reply'}
  return $reply
 }finally{
  $info.Environment.Clear()
  if($null -ne $child){
   if(-not $child.HasExited){$child.Kill($true);$null=$child.WaitForExit(2000)}
   $child.Dispose()
  }
 }
}

function Invoke-KitsnodeInstalledStartupSessionRecovery {
 param([string]$SettingsDirectory,[string]$NodeExecutable,[string]$DesktopExecutable,
       [scriptblock]$RunRecovery={param($context,$mode,$operation) Invoke-KitsnodeStartupRecoveryChild -Context $context -Mode $mode -OperationId $operation},
       [scriptblock]$ReadRuntime={param($directory,$project) Get-KitsnodeRuntimeCredential -SettingsDirectory $directory -ProjectRef $project})

 $permission=Join-Path $SettingsDirectory 'startup-session-recovery.json'
 $journal=Join-Path $env:APPDATA 'kitsnode-admin-desktop/auth-state/session-journal.json'
 if(-not (Test-Path -LiteralPath $permission) -or -not (Test-Path -LiteralPath $journal)){return 'skipped'}
 $policyHandle=$null
 try{
  Assert-KitsnodeInstalledRegularPath $permission
  $policyHandle=[IO.File]::Open($permission,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  if($policyHandle.Length -lt 2 -or $policyHandle.Length -gt 1024){return 'blocked'}
  $policy=Get-Content -LiteralPath $permission -Raw|ConvertFrom-Json
  $clientPath=Join-Path $SettingsDirectory 'admin-client.json'
  $client=Get-Content -LiteralPath $clientPath -Raw|ConvertFrom-Json
  $server=Get-Content -LiteralPath (Join-Path $SettingsDirectory 'admin-server.json') -Raw|ConvertFrom-Json
  if(@($policy.PSObject.Properties).Count -ne 4 -or $policy.version -ne 1 -or $policy.enabled -isnot [bool] -or -not $policy.enabled -or
     $policy.actorId -cne $client.trustedAdminActorId -or $policy.actorId -cne $server.administratorId -or
     $policy.projectRef -cne $client.trustedProjectRef -or $policy.projectRef -cne $server.projectRef){return 'blocked'}
  Assert-KitsnodeInstalledRegularPath $journal
  if((Get-Item -LiteralPath $journal).Length -gt 1024){return 'blocked'}
  $record=Get-Content -LiteralPath $journal -Raw|ConvertFrom-Json
  if($record.version -ne 1 -or @($record.PSObject.Properties).Count -ne 2){return 'blocked'}
  if($null -eq $record.pending){return 'skipped'}
  $pending=$record.pending
  $uuid='^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$'
  if($pending.kind -cne 'active' -or @($pending.PSObject.Properties).Count -ne 4 -or $pending.actorId -cne $policy.actorId -or
     $pending.actorId -cnotmatch $uuid -or $pending.sessionId -cnotmatch $uuid -or $pending.operationId -cnotmatch $uuid){return 'blocked'}
  . (Join-Path $PSScriptRoot 'read-admin-runtime-credential.ps1')
  $context=@{SettingsDirectory=$SettingsDirectory;NodeExecutable=$NodeExecutable;DesktopExecutable=$DesktopExecutable;
             ConfigPath=$clientPath;Server=$server;Runtime=(& $ReadRuntime $SettingsDirectory $server.projectRef)}
  $preview=& $RunRecovery $context 'inspect' ''
  if($preview.ok -and $preview.phase -ceq 'no_recovery_needed'){return 'skipped'}
  if($preview.operationId -cne $pending.operationId){return 'blocked'}
  if($preview.ok -and $preview.phase -ceq 'ready_to_resolve'){$mode='resolve'}
  elseif(-not $preview.ok -and $preview.phase -ceq 'session_not_confirmed'){$mode='terminate'}
  else{return 'blocked'}
  # The ordinary Electron lease is reacquired for this exact reviewed operation.
  # Termination locks and rechecks the exact owner/session in the DB transaction.
  $result=& $RunRecovery $context $mode $pending.operationId
  if($result.ok -and $result.phase -ceq 'resolved'){return 'resolved'}
  return 'blocked'
 }catch{return 'blocked'}
 finally{if($null -ne $policyHandle){$policyHandle.Dispose()}}
}
