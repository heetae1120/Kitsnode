function Assert-KitsnodeAutostartDirectory {
 param([string]$Directory)
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $info=Get-Item -LiteralPath $Directory -Force
 if(-not $info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'invalid_autostart_directory'}
 $acl=Get-Acl -LiteralPath $Directory
 if(-not $acl.AreAccessRulesProtected -or $acl.Owner -cne $sid.Translate([Security.Principal.NTAccount]).Value){throw 'invalid_autostart_permissions'}
 foreach($rule in $acl.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin @($sid.Value,'S-1-5-18')){throw 'invalid_autostart_permissions'}}
}
function Initialize-KitsnodeAutostartDirectory {
 param([string]$Directory)
 if(Test-Path -LiteralPath $Directory){Assert-KitsnodeAutostartDirectory $Directory;return}
 Assert-KitsnodeAutostartDirectory ([IO.Path]::GetDirectoryName($Directory))
 [IO.Directory]::CreateDirectory($Directory)|Out-Null
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$acl=[Security.AccessControl.DirectorySecurity]::new();$acl.SetAccessRuleProtection($true,$false);$acl.SetOwner($sid)
 foreach($allowed in @($sid,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))){$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($allowed,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
 Set-Acl -LiteralPath $Directory -AclObject $acl
}
function Get-KitsnodeAutostartNode {
 $value=Join-Path $env:USERPROFILE 'node24-kits\node-v24.14.1-win-x64\node.exe'
 if(-not(Test-Path -LiteralPath $value -PathType Leaf)){$value=(Get-Command node.exe -ErrorAction Stop).Source}
 return [IO.Path]::GetFullPath($value)
}
function Invoke-KitsnodeAutostartPlan {
 param([string]$SettingsDirectory,[ValidateSet('preview','verify','spec')][string]$Action='preview',[string]$ManifestPath)
 $node=Get-KitsnodeAutostartNode;$info=[Diagnostics.ProcessStartInfo]::new($node);$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
 $info.StandardOutputEncoding=[Text.UTF8Encoding]::new($false);$info.StandardErrorEncoding=[Text.UTF8Encoding]::new($false)
 $info.ArgumentList.Add((Join-Path $PSScriptRoot 'autostart-plan.mjs'))
 foreach($name in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','ELECTRON_RUN_AS_NODE','KITS_AUTOBID_DATABASE_URL','KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID')){$info.Environment.Remove($name)|Out-Null}
 $info.Environment['KITS_AUTOSTART_ACTION']=$Action;$info.Environment['KITS_AUTOSTART_SETTINGS']=$SettingsDirectory;$info.Environment['KITS_AUTOSTART_MANIFEST']=$ManifestPath;$info.Environment['KITS_AUTOSTART_PWSH']=(Get-Process -Id $PID).Path;$info.Environment['KITS_AUTOSTART_SID']=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $child=[Diagnostics.Process]::Start($info)
 try{$output=$child.StandardOutput.ReadToEndAsync();$errors=$child.StandardError.ReadToEndAsync();if(-not $child.WaitForExit(30000)){$child.Kill();throw 'autostart_plan_timeout'};$text=$output.GetAwaiter().GetResult();$null=$errors.GetAwaiter().GetResult();if($child.ExitCode -ne 0 -or $text.Length -gt 2097152){throw 'autostart_plan_unavailable'};$result=$text|ConvertFrom-Json;if($result.ok -ne $true){throw 'autostart_plan_unavailable'};return $result}finally{$child.Dispose()}
}
function Assert-KitsnodeAutostartManifestFile {
 param([string]$ManifestPath)
 Assert-KitsnodeAutostartDirectory ([IO.Path]::GetDirectoryName($ManifestPath))
 $info=Get-Item -LiteralPath $ManifestPath -Force
 if($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $info.Length -lt 1 -or $info.Length -gt 2097152){throw 'invalid_autostart_manifest'}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$acl=Get-Acl -LiteralPath $ManifestPath
 if($acl.Owner -cne $sid.Translate([Security.Principal.NTAccount]).Value){throw 'invalid_autostart_manifest'}
 foreach($rule in $acl.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin @($sid.Value,'S-1-5-18')){throw 'invalid_autostart_manifest'}}
}
function Test-KitsnodeAutostartStatusFile {
 param([string]$Path)
 try{Assert-KitsnodeAutostartManifestFile $Path;$info=Get-Item -LiteralPath $Path -Force;if($info.Length -gt 2048){return $false};$value=[IO.File]::ReadAllText($Path)|ConvertFrom-Json;
  return @($value.PSObject.Properties).Count -eq 4 -and ($value.version -is [long] -or $value.version -is [int]) -and $value.version -eq 1 -and $value.state -cin @('starting','ready','stopped','blocked') -and $value.reason -cin @('none','manifest','job','server_preflight','server_launch','server_readiness','desktop_launch','restart_limit') -and ($value.updatedAtMs -is [long] -or $value.updatedAtMs -is [int]) -and $value.updatedAtMs -ge 0
 }catch{return $false}
}
function Get-KitsnodeAutostartTaskDiagnostic {
 param($Task,$Data)
 $reason='task_shape'
 try{
  if($null -eq $Task -or $Task.enabled -isnot [bool]){throw 'task_mismatch'}
  $reason='task_xml'
  [xml]$document=$Task.xml;$ns=[Xml.XmlNamespaceManager]::new($document.NameTable);$ns.AddNamespace('t','http://schemas.microsoft.com/windows/2004/02/mit/task')
  # Task Scheduler omits several schema-default nodes when it serializes a
  # registered task. Accept absence only with the matching typed COM value.
  foreach($default in @(@('/t:Task/t:Principals/t:Principal','RunLevel','LeastPrivilege','runLevel',0),@('/t:Task/t:Triggers/t:LogonTrigger','Enabled','true','triggerEnabled',$true),@('/t:Task/t:Settings','Priority','7','priority',7),@('/t:Task/t:Settings','MultipleInstancesPolicy','IgnoreNew','multipleInstances',2),@('/t:Task/t:Settings','AllowHardTerminate','true','allowHardTerminate',$true),@('/t:Task/t:Settings','StartWhenAvailable','false','startWhenAvailable',$false),@('/t:Task/t:Settings','RunOnlyIfNetworkAvailable','false','runOnlyIfNetworkAvailable',$false),@('/t:Task/t:Settings','DisallowStartIfOnBatteries','false','batteryStart',$false),@('/t:Task/t:Settings','StopIfGoingOnBatteries','false','batteryStop',$false),@('/t:Task/t:Settings','Hidden','true','hidden',$true))){
   $reason='normalized_'+$default[3];$nodes=$document.SelectNodes(($default[0]+'/t:'+$default[1]),$ns)
   if($null -ne $Task.semantics){$observed=$Task.semantics.($default[3]);if($observed -ne $default[4] -or ($default[4] -is [bool] -and $observed -isnot [bool])){throw 'task_mismatch'}}
   if($nodes.Count -eq 0){if($null -eq $Task.semantics){throw 'task_mismatch'};$parents=$document.SelectNodes($default[0],$ns);if($parents.Count -ne 1){throw 'task_mismatch'};$node=$document.CreateElement($default[1],$ns.LookupNamespace('t'));$node.InnerText=$default[2];$null=$parents[0].AppendChild($node)}
  }
  $one={param($query,$expected)$nodes=$document.SelectNodes($query,$ns);return $nodes.Count -eq 1 -and $nodes[0].InnerText -ceq $expected}
  $reason='task_counts';if($document.SelectNodes('/t:Task/t:Actions/*',$ns).Count -ne 1 -or $document.SelectNodes('/t:Task/t:Triggers/*',$ns).Count -ne 1 -or $document.SelectNodes('/t:Task/t:Principals/*',$ns).Count -ne 1){throw 'task_mismatch'}
  foreach($check in @(@('/t:Task/t:RegistrationInfo/t:Description',$Data.spec.description,'description'),@('/t:Task/t:Principals/t:Principal/t:LogonType','InteractiveToken','logon_type'),@('/t:Task/t:Principals/t:Principal/t:RunLevel','LeastPrivilege','run_level'),@('/t:Task/t:Triggers/t:LogonTrigger/t:Enabled','true','trigger_enabled'),@('/t:Task/t:Triggers/t:LogonTrigger/t:Delay','PT15S','trigger_delay'),@('/t:Task/t:Actions/t:Exec/t:Command',$Data.spec.executable,'action_command'),@('/t:Task/t:Actions/t:Exec/t:Arguments',$Data.spec.argumentsText,'action_arguments'),@('/t:Task/t:Actions/t:Exec/t:WorkingDirectory',$Data.spec.workingDirectory,'working_directory'),@('/t:Task/t:Settings/t:MultipleInstancesPolicy','IgnoreNew','multiple_instances'),@('/t:Task/t:Settings/t:ExecutionTimeLimit','PT0S','execution_limit'),@('/t:Task/t:Settings/t:DisallowStartIfOnBatteries','false','battery_start'),@('/t:Task/t:Settings/t:StopIfGoingOnBatteries','false','battery_stop'),@('/t:Task/t:Settings/t:AllowHardTerminate','true','hard_terminate'),@('/t:Task/t:Settings/t:StartWhenAvailable','false','catchup'),@('/t:Task/t:Settings/t:RunOnlyIfNetworkAvailable','false','network_required'),@('/t:Task/t:Settings/t:Hidden','true','hidden'),@('/t:Task/t:Settings/t:Priority','7','priority'))){$reason=$check[2];if(-not(& $one $check[0] $check[1])){throw 'task_mismatch'}}
  $reason='principal_identity';foreach($query in @('/t:Task/t:Principals/t:Principal/t:UserId','/t:Task/t:Triggers/t:LogonTrigger/t:UserId')){$nodes=$document.SelectNodes($query,$ns);if($nodes.Count -ne 1){throw 'task_mismatch'};$identity=$nodes[0].InnerText;if($identity -notmatch '^S-1-'){$identity=([Security.Principal.NTAccount]::new($identity)).Translate([Security.Principal.SecurityIdentifier]).Value};if($identity -cne $Data.plan.ownerSid){throw 'task_mismatch'}}
  $reason='restart_policy';if($document.SelectNodes('/t:Task/t:Settings/t:RestartOnFailure',$ns).Count -ne 0){throw 'task_mismatch'}
  $reason='security_descriptor'
  $security=[Security.AccessControl.RawSecurityDescriptor]::new($Task.sddl)
  $reason='security_owner';if($security.Owner.Value -cne $Data.plan.ownerSid){throw 'task_mismatch'}
  # The Scheduler RPC may remove the DACL-protected bit and add an explicit
  # duplicate owner-read ACE. Pin the effective explicit principals/rights;
  # private manifest/directory ACLs remain separately protected.
  $reason='security_allowed_sids';$ownerFull=$false;$systemFull=$false
  if($null -eq $security.DiscretionaryAcl -or $security.DiscretionaryAcl.Count -lt 2){throw 'task_mismatch'}
  foreach($ace in $security.DiscretionaryAcl){if($ace.AceQualifier -ne [Security.AccessControl.AceQualifier]::AccessAllowed -or $ace.AceFlags -ne [Security.AccessControl.AceFlags]::None -or $ace.SecurityIdentifier.Value -notin @($Data.plan.ownerSid,'S-1-5-18')){throw 'task_mismatch'};$full=($ace.AccessMask -band 2032127) -eq 2032127 -or ($ace.AccessMask -band 268435456) -eq 268435456;if($ace.SecurityIdentifier.Value -ceq $Data.plan.ownerSid -and $full){$ownerFull=$true};if($ace.SecurityIdentifier.Value -ceq 'S-1-5-18' -and $full){$systemFull=$true}}
  if(-not $ownerFull -or -not $systemFull){throw 'task_mismatch'}
  return [pscustomobject]@{ok=$true;reason='none'}
 }catch{return [pscustomobject]@{ok=$false;reason=$reason}}
}
function Test-KitsnodeAutostartTask {
 param($Task,$Data)
 return (Get-KitsnodeAutostartTaskDiagnostic -Task $Task -Data $Data).ok -eq $true
}
function Get-KitsnodeAutostartNativeActivity {
 param($Task)
 # COM instance enumeration can briefly disagree with the Scheduler state.
 # Sample on both sides and treat queued work as active as well as running work.
 # An unavailable/unknown sample must never authorize task removal or install.
 try{
  $before=$Task.State;$instances=$Task.GetInstances(0).Count;$after=$Task.State
  foreach($state in @($before,$after)){if($state -isnot [int] -or $state -notin @(1,2,3,4)){throw 'task_activity_unavailable'}}
  if($instances -isnot [int] -or $instances -lt 0){throw 'task_activity_unavailable'}
  return [pscustomobject]@{running=($instances -gt 0 -or $before -in @(2,4) -or $after -in @(2,4));state=$after;instances=$instances}
 }catch{throw 'task_activity_unavailable'}
}
function New-KitsnodeAutostartBackend {
 param($Folder)
 if($null -eq $Folder){$service=New-Object -ComObject 'Schedule.Service';$service.Connect();$Folder=$service.GetFolder('\')}
 # GetNewClosure creates a dynamic module. Capture the helper itself so reads
 # remain valid when this file was dot-sourced only inside a caller function.
 $readActivity=${function:Get-KitsnodeAutostartNativeActivity}
 return @{
  Read={param($name)try{$task=$Folder.GetTask($name)}catch{$failure=$_.Exception;while($null -ne $failure.InnerException){$failure=$failure.InnerException};if($failure.HResult -eq -2147024894){return $null};throw};$activity=& $readActivity $task;if($activity.running -isnot [bool]){throw 'task_activity_unavailable'};$definition=$task.Definition;return [pscustomobject]@{xml=$task.Xml;enabled=[bool]$task.Enabled;running=$activity.running;sddl=$task.GetSecurityDescriptor(7);semantics=[pscustomobject]@{runLevel=[int]$definition.Principal.RunLevel;triggerEnabled=[bool]$definition.Triggers.Item(1).Enabled;priority=[int]$definition.Settings.Priority;multipleInstances=[int]$definition.Settings.MultipleInstances;allowHardTerminate=[bool]$definition.Settings.AllowHardTerminate;startWhenAvailable=[bool]$definition.Settings.StartWhenAvailable;runOnlyIfNetworkAvailable=[bool]$definition.Settings.RunOnlyIfNetworkAvailable;batteryStart=[bool]$definition.Settings.DisallowStartIfOnBatteries;batteryStop=[bool]$definition.Settings.StopIfGoingOnBatteries;hidden=[bool]$definition.Settings.Hidden}}}.GetNewClosure()
  Register={param($name,$xml,$sid)$sddl="O:${sid}G:${sid}D:P(A;;GA;;;SY)(A;;GA;;;$sid)";$null=$folder.RegisterTask($name,$xml,2,$sid,$null,3,$sddl)}.GetNewClosure()
  SetEnabled={param($name,$value)$folder.GetTask($name).Enabled=[bool]$value}.GetNewClosure()
  Remove={param($name)$folder.DeleteTask($name,0)}.GetNewClosure()
 }
}
