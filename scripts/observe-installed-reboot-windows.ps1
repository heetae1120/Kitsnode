#requires -Version 7.0
# The policy function below never accesses Scheduler. The explicit host adapter
# later in this file only reads or cleans up named, reviewed tasks; neither
# function registers, enables or starts a task. A trusted host supplies or builds
# callbacks bound to its reviewed main task
# (manifest + owner + full task definition) and its exact one-time observer.
# Each mutation callback must revalidate that identity immediately before acting.
function Invoke-KitsnodeInstalledRebootObservation {
 param(
  [Parameter(Mandatory)][long]$BootTimeMilliseconds,
  [Parameter(Mandatory)][scriptblock]$ReadSnapshot,
  [Parameter(Mandatory)][scriptblock]$DisableMain,
  [Parameter(Mandatory)][scriptblock]$StopMain,
  [Parameter(Mandatory)][scriptblock]$RemoveObserver,
  [ValidateRange(1,1800)][int]$TimeoutSeconds=600,
  [ValidateRange(100,5000)][int]$PollMilliseconds=1000,
  [scriptblock]$Sleep={param($milliseconds) Start-Sleep -Milliseconds $milliseconds},
  [scriptblock]$UtcMilliseconds={[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()},
  [scriptblock]$ElapsedMilliseconds
 )
 $watch=[Diagnostics.Stopwatch]::StartNew()
 if($null -eq $ElapsedMilliseconds){$ElapsedMilliseconds={$watch.ElapsedMilliseconds}.GetNewClosure()}
 $result=[ordered]@{ok=$false;phase='attention';code='observation_incomplete';mainInvokedAfterBoot=$false;readinessObserved=$false;terminalState='not_recorded';terminalResult=$null;completionStable=$false;autostartDisabled=$false;testInstanceStopped=$false;observerRemoved=$false;normalProgramStartProven=$false}
 $complete=$false;$identityVerified=$false;$stable=0;$lastTerminal='';$timedOut=$false;$readyStable=0;$lastReady='';$stopAfterReady=$false
 try{
  # Both elapsed time and iteration count are bounded. Wall-clock correction
  # cannot make an observer run forever or turn an old status into completion.
  $maxPolls=[int][Math]::Ceiling($TimeoutSeconds*1000.0/$PollMilliseconds)+1
  for($poll=0;$poll -lt $maxPolls;$poll++){
   $snapshot=& $ReadSnapshot
   $identityVerified=$snapshot.identityVerified -is [bool] -and $snapshot.identityVerified
   if(-not $identityVerified){throw 'observer_identity_changed'}
   if($snapshot.instances -isnot [int] -or $snapshot.instances -lt 0 -or $snapshot.lastRunMilliseconds -isnot [long] -and $snapshot.lastRunMilliseconds -isnot [int]){throw 'observer_snapshot_invalid'}
   $invoked=$snapshot.lastRunMilliseconds -ge $BootTimeMilliseconds
   $busy=$snapshot.instances -gt 0 -or $snapshot.lastTaskResult -eq 267009 -or $snapshot.busy -ceq $true
   $result.mainInvokedAfterBoot=$result.mainInvokedAfterBoot -or $invoked
   $status=$snapshot.status;$now=& $UtcMilliseconds
   $fresh=$null -ne $status -and ($status.updatedAtMs -is [long] -or $status.updatedAtMs -is [int]) -and $status.updatedAtMs -ge $BootTimeMilliseconds -and $status.updatedAtMs -ge $snapshot.lastRunMilliseconds -and $status.updatedAtMs -le $now+5000
   if($invoked -and $fresh -and $status.state -ceq 'ready' -and $busy){
    $key=[string]$snapshot.lastRunMilliseconds+':'+$status.updatedAtMs
    $readyStable=if($key -ceq $lastReady){$readyStable+1}else{1};$lastReady=$key
    if($readyStable -ge 2){$complete=$true;$stopAfterReady=$true;$result.readinessObserved=$true;break}
   }else{$readyStable=0;$lastReady=''}
   $terminal=$invoked -and $fresh -and $status.state -cin @('stopped','blocked') -and -not $busy -and $snapshot.instances -eq 0 -and ($snapshot.lastTaskResult -is [long] -or $snapshot.lastTaskResult -is [int])
   if($terminal){
    $key=[string]$snapshot.lastRunMilliseconds+':'+$status.updatedAtMs+':'+$status.state+':'+$snapshot.lastTaskResult
    $stable=if($key -ceq $lastTerminal){$stable+1}else{1};$lastTerminal=$key
    if($stable -ge 2){$complete=$true;$result.terminalState=$status.state;$result.terminalResult=[long]$snapshot.lastTaskResult;$result.completionStable=$true;break}
   }else{$stable=0;$lastTerminal=''}
   if((& $ElapsedMilliseconds) -ge $TimeoutSeconds*1000){break}
   $null=& $Sleep $PollMilliseconds
  }
  $timedOut=-not $complete
  # Disable only once completion was observed or the bounded wait expired.
  # A 60-second empty status must never cause an early stop or a success result.
  $disabled=& $DisableMain;$result.autostartDisabled=$disabled -is [bool] -and $disabled
  if(-not $result.autostartDisabled){throw 'observer_disable_unconfirmed'}
  if($timedOut -or $stopAfterReady){$null=& $StopMain}
  $idle=0
  for($finalPoll=0;$finalPoll -lt 20;$finalPoll++){
   $final=& $ReadSnapshot
   if($final.identityVerified -isnot [bool] -or -not $final.identityVerified){$identityVerified=$false;throw 'observer_identity_changed'}
   $terminalMatches=$true
   if($complete -and -not $stopAfterReady){$terminalMatches=([string]$final.lastRunMilliseconds+':'+$final.status.updatedAtMs+':'+$final.status.state+':'+$final.lastTaskResult) -ceq $lastTerminal}
   $finalBusy=$final.instances -gt 0 -or $final.lastTaskResult -eq 267009 -or $final.busy -ceq $true
   if($terminalMatches -and -not $finalBusy -and $final.enabled -is [bool] -and -not $final.enabled -and $final.instances -is [int] -and $final.instances -eq 0){$idle++}else{$idle=0}
   if($idle -ge 2){$result.testInstanceStopped=$true;break}
   $null=& $Sleep $PollMilliseconds
  }
  $result.code=if($timedOut){'observation_timeout'}elseif(-not $result.testInstanceStopped){'observer_idle_unconfirmed'}elseif($stopAfterReady){'observed_ready_then_stopped'}elseif($result.terminalState -ceq 'blocked' -or $result.terminalResult -ne 0){'startup_blocked'}else{'observed_stopped'}
 }catch{
  $result.code='observation_unconfirmed'
  # No mutation of a main task whose reviewed identity has changed. The trusted
  # host can still remove its independently verified one-time observer below.
  if($identityVerified -and -not $result.autostartDisabled){try{$disabled=& $DisableMain;$result.autostartDisabled=$disabled -is [bool] -and $disabled}catch{}}
 }finally{
  try{$removed=& $RemoveObserver;$result.observerRemoved=$removed -is [bool] -and $removed}catch{}
  $watch.Stop()
 }
 if($complete -and $result.autostartDisabled -and $result.testInstanceStopped -and $result.observerRemoved){$result.ok=$true;$result.phase='observation_completed'}
 if(-not $result.observerRemoved){$result.code='observer_cleanup_unconfirmed'}
 return [pscustomobject]$result
}
function Invoke-KitsnodeInstalledRebootCheck {
 param(
  [Parameter(Mandatory)][string]$RequestPath,
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedRequestSha256,
  [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedObserverXmlSha256,
  [string]$InstallRoot=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'),
  [string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),
  [ValidateRange(1,1800)][int]$TimeoutSeconds=600,
  $Backend,
  [scriptblock]$BootTimeUtc={(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime()},
  [scriptblock]$Sleep={param($milliseconds)Start-Sleep -Milliseconds $milliseconds},
  [scriptblock]$ElapsedMilliseconds
 )
 # No request-supplied code is loaded. The host script and its sibling manager
 # must themselves come from the reviewed release/trusted source checkout.
 $ErrorActionPreference='Stop'
 $stage='request'
 try{
  . (Join-Path $PSScriptRoot 'manage-installed-autostart-windows.ps1') -InstallRoot $InstallRoot -SettingsDirectory $SettingsDirectory
  Assert-KitsnodeAutostartDirectory $SettingsDirectory
  $parent=Join-Path $SettingsDirectory 'reboot-verification';Assert-KitsnodeAutostartDirectory $parent
  $directory=[IO.Path]::GetDirectoryName($RequestPath)
  if([IO.Path]::GetFullPath($RequestPath) -cne $RequestPath -or [IO.Path]::GetDirectoryName($directory) -cne $parent -or [IO.Path]::GetFileName($RequestPath) -cne 'request.json'){throw 'invalid_observer_request'}
  Assert-KitsnodeAutostartManifestFile $RequestPath
  $requestHandle=[IO.File]::Open($RequestPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  try{
   if($requestHandle.Length -lt 1 -or $requestHandle.Length -gt 8192){throw 'invalid_observer_request'}
   $bytes=[byte[]]::new($requestHandle.Length);$requestHandle.ReadExactly($bytes)
   if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant() -cne $ExpectedRequestSha256){throw 'observer_request_changed'}
   $request=[Text.UTF8Encoding]::new($false,$true).GetString($bytes)|ConvertFrom-Json
  }finally{$requestHandle.Dispose()}
  $keys=@('version','operationId','ownerSid','bootBeforeTicks','releaseSha256','manifestSha256','mainTaskName','observerTaskName')
  if(@($request.PSObject.Properties).Count -ne $keys.Count -or @($request.PSObject.Properties.Name|Where-Object{$_ -cnotin $keys}).Count -or $request.version -ne 1 -or $request.operationId -cnotmatch '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' -or [IO.Path]::GetFileName($directory) -cne $request.operationId -or $request.ownerSid -cne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -or $request.bootBeforeTicks -isnot [long] -or $request.releaseSha256 -cnotmatch '^[a-f0-9]{64}$' -or $request.manifestSha256 -cnotmatch '^[a-f0-9]{64}$' -or $request.observerTaskName -cne ('KitsnodeAdmin-RebootCheck-'+$request.operationId)){throw 'invalid_observer_request'}
  $boot=& $BootTimeUtc
  $stage='boot'
  if($boot -isnot [DateTime] -or $boot.Kind -ne [DateTimeKind]::Utc){throw 'invalid_observer_boot'}
  if([Math]::Abs($boot.Ticks-$request.bootBeforeTicks) -lt [TimeSpan]::FromSeconds(60).Ticks){return [pscustomobject]@{ok=$false;phase='awaiting_reboot';changesTasks=$false}}
  if($boot.Ticks -lt $request.bootBeforeTicks){throw 'observer_boot_went_backwards'}
  $manifestPath=Join-Path $SettingsDirectory 'installed-autostart/manifest.json'
  $stage='stored_plan'
  $readSpec={
   $stored=Get-KitsnodeInstalledAutostartStoredSpec -ManifestPath $manifestPath
   if($stored.plan.sha256 -cne $request.manifestSha256 -or $stored.plan.releaseSha256 -cne $request.releaseSha256 -or $stored.plan.installRoot -cne $InstallRoot -or $stored.plan.settingsDirectory -cne $SettingsDirectory -or $stored.spec.taskName -cne $request.mainTaskName){throw 'observer_main_changed'}
   return $stored
  }
  $null=& $readSpec
  $stage='backend'
  if($null -eq $Backend){
   $Backend=New-KitsnodeAutostartBackend
   $service=New-Object -ComObject 'Schedule.Service';$service.Connect();$folder=$service.GetFolder('\')
   $Backend.ReadRuntime={param($name)$task=$folder.GetTask($name);[pscustomobject]@{lastRunMilliseconds=[DateTimeOffset]::new(([DateTime]$task.LastRunTime).ToUniversalTime()).ToUnixTimeMilliseconds();instances=[int]$task.GetInstances(0).Count;lastTaskResult=[long]$task.LastTaskResult;state=[int]$task.State}}
   $Backend.Stop={param($name)$folder.GetTask($name).Stop(0)}
  }
  $readVerifiedMain={
   $stored=& $readSpec;$task=& $Backend.Read $stored.spec.taskName
   if(-not(Test-KitsnodeAutostartTask -Task $task -Data $stored)){throw 'observer_main_changed'}
   return $task
  }
  $read={
   $task=& $readVerifiedMain;$runtime=& $Backend.ReadRuntime $request.mainTaskName
   $status=$null;$statusPath=Join-Path $SettingsDirectory 'installed-autostart/launch-status.json'
   if(Test-Path -LiteralPath $statusPath){if(-not(Test-KitsnodeAutostartStatusFile $statusPath)){throw 'observer_status_invalid'};$status=Get-Content -LiteralPath $statusPath -Raw|ConvertFrom-Json}
   return [pscustomobject]@{identityVerified=$true;enabled=$task.enabled;busy=($task.running -or $runtime.state -in @(2,4));instances=[int]$runtime.instances;lastRunMilliseconds=[long]$runtime.lastRunMilliseconds;lastTaskResult=[long]$runtime.lastTaskResult;status=$status}
  }
  $disable={
   $null=& $readVerifiedMain
   $report=Invoke-KitsnodeInstalledAutostartManagement -InstallDirectory $InstallRoot -Directory $SettingsDirectory -Mode Disable -ReviewedManifestSha256 $request.manifestSha256 -Backend $Backend
   return $report.ok -eq $true -and $report.enabled -eq $false
  }
  $stop={$null=& $readVerifiedMain;$null=& $Backend.Stop $request.mainTaskName;return $true}
  $remove={
   $task=& $Backend.Read $request.observerTaskName
   if($null -eq $task){return $false}
   $actual=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.UTF8Encoding]::new($false).GetBytes($task.xml))).ToLowerInvariant()
   if($actual -cne $ExpectedObserverXmlSha256){throw 'observer_definition_changed'}
   [xml]$xml=$task.xml;$ns=[Xml.XmlNamespaceManager]::new($xml.NameTable);$ns.AddNamespace('t','http://schemas.microsoft.com/windows/2004/02/mit/task')
   foreach($check in @(@('/t:Task/t:RegistrationInfo/t:Description',('kitsnode-reboot-observer-v1:'+$request.operationId)),@('/t:Task/t:Principals/t:Principal/t:LogonType','InteractiveToken'))){$nodes=$xml.SelectNodes($check[0],$ns);if($nodes.Count -ne 1 -or $nodes[0].InnerText -cne $check[1]){throw 'observer_identity_changed'}}
   $levels=$xml.SelectNodes('/t:Task/t:Principals/t:Principal/t:RunLevel',$ns)
   if($levels.Count -gt 1 -or $levels.Count -eq 1 -and $levels[0].InnerText -cne 'LeastPrivilege' -or $null -ne $task.semantics -and $task.semantics.runLevel -ne 0){throw 'observer_privilege_changed'}
   $owners=$xml.SelectNodes('/t:Task/t:Principals/t:Principal/t:UserId',$ns)
   if($owners.Count -ne 1){throw 'observer_identity_changed'};$owner=$owners[0].InnerText
   if($owner -notmatch '^S-1-'){$owner=([Security.Principal.NTAccount]::new($owner)).Translate([Security.Principal.SecurityIdentifier]).Value}
   if($owner -cne $request.ownerSid){throw 'observer_identity_changed'}
   $security=[Security.AccessControl.RawSecurityDescriptor]::new($task.sddl)
   if($security.Owner.Value -cne $request.ownerSid -or $null -eq $security.DiscretionaryAcl -or $security.DiscretionaryAcl.Count -lt 2){throw 'observer_acl_changed'}
   $ownerFull=$false;$systemFull=$false
   foreach($ace in $security.DiscretionaryAcl){if($ace.AceQualifier -ne [Security.AccessControl.AceQualifier]::AccessAllowed -or $ace.AceFlags -ne [Security.AccessControl.AceFlags]::None -or $ace.SecurityIdentifier.Value -notin @($request.ownerSid,'S-1-5-18')){throw 'observer_acl_changed'};$full=($ace.AccessMask -band 2032127) -eq 2032127 -or ($ace.AccessMask -band 268435456) -eq 268435456;if($ace.SecurityIdentifier.Value -ceq $request.ownerSid -and $full){$ownerFull=$true};if($ace.SecurityIdentifier.Value -ceq 'S-1-5-18' -and $full){$systemFull=$true}}
   if(-not $ownerFull -or -not $systemFull){throw 'observer_acl_changed'}
   $null=& $Backend.Remove $request.observerTaskName
   return $null -eq (& $Backend.Read $request.observerTaskName)
  }
  $stage='observation'
  $result=Invoke-KitsnodeInstalledRebootObservation -BootTimeMilliseconds ([DateTimeOffset]::new($boot).ToUnixTimeMilliseconds()) -ReadSnapshot $read -DisableMain $disable -StopMain $stop -RemoveObserver $remove -TimeoutSeconds $TimeoutSeconds -Sleep $Sleep -ElapsedMilliseconds $ElapsedMilliseconds
  return $result
 }catch{return [pscustomobject]@{ok=$false;phase='attention';code='observer_host_validation_failed';stage=$stage;normalProgramStartProven=$false}}
}
if($MyInvocation.InvocationName -ne '.'){
 Write-Output '{"ok":false,"phase":"attention","code":"observer_requires_verified_host"}'
 exit 1
}
