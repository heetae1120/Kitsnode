'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const pwsh=process.env.KITS_PWSH_PATH||path.join(process.env.USERPROFILE||'','.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe');
const root=path.resolve(__dirname,'../..');
function run(script,extra={}){return spawnSync(pwsh,['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:25000,env:{...process.env,KITS_AUTOSTART_REPO:root,...extra}});}

test('native task activity treats queued or running state as busy even with zero COM instances',{skip:process.platform!=='win32',timeout:15000},()=>{
 const result=run(`$ErrorActionPreference='Stop';. (Join-Path $env:KITS_AUTOSTART_REPO 'scripts/autostart-common.ps1');
 function New-FixtureTask($before,$after,$count){$task=[pscustomobject]@{States=[Collections.Generic.Queue[object]]::new();InstanceCount=$count};$task.States.Enqueue($before);$task.States.Enqueue($after);$task|Add-Member ScriptProperty State {$this.States.Dequeue()};$task|Add-Member ScriptMethod GetInstances {param($flags)return [pscustomobject]@{Count=$this.InstanceCount}};return $task}
 foreach($sample in @(@(1,1,0,$false),@(3,3,0,$false),@(2,2,0,$true),@(4,4,0,$true),@(3,2,0,$true),@(4,3,0,$true),@(1,1,1,$true))){$activity=Get-KitsnodeAutostartNativeActivity (New-FixtureTask $sample[0] $sample[1] $sample[2]);if($activity.running -ne $sample[3]){throw 'task activity falsely idle'}};
 foreach($sample in @(@(0,3,0),@(3,0,0),@(3,3,-1),@(3,3,$null))){$blocked=$false;try{Get-KitsnodeAutostartNativeActivity (New-FixtureTask $sample[0] $sample[1] $sample[2])|Out-Null}catch{$blocked=$_.Exception.Message -ceq 'task_activity_unavailable'};if(-not $blocked){throw 'unknown sample accepted'}};
 # A nested FileNotFound from GetInstances is not an absent registered task.
 $task=New-FixtureTask 3 3 0;$task|Add-Member ScriptMethod GetInstances {throw [IO.FileNotFoundException]::new('PRIVATE-COM-error')} -Force;$folder=[pscustomobject]@{Task=$task};$folder|Add-Member ScriptMethod GetTask {param($name)return $this.Task};$backend=New-KitsnodeAutostartBackend -Folder $folder;$blocked=$false;try{& $backend.Read 'fixture'|Out-Null}catch{$blocked=$_.Exception.Message -ceq 'task_activity_unavailable'};if(-not $blocked){throw 'COM failure became missing task'};Write-Output 'PASS'`);
 assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE/);
});

test('native task backend retains its activity helper after nested caller scope ends',{skip:process.platform!=='win32',timeout:15000},()=>{
 const result=run(`$ErrorActionPreference='Stop';
 function New-NestedBackend($folder){. (Join-Path $env:KITS_AUTOSTART_REPO 'scripts/autostart-common.ps1');return New-KitsnodeAutostartBackend -Folder $folder}
 $triggers=[pscustomobject]@{};$triggers|Add-Member ScriptMethod Item {param($index)return [pscustomobject]@{Enabled=$true}};
 $task=[pscustomobject]@{State=2;Enabled=$false;Xml='<Task />';Definition=[pscustomobject]@{Principal=[pscustomobject]@{RunLevel=0};Triggers=$triggers;Settings=[pscustomobject]@{Priority=7;MultipleInstances=2;AllowHardTerminate=$true;StartWhenAvailable=$false;RunOnlyIfNetworkAvailable=$false;DisallowStartIfOnBatteries=$false;StopIfGoingOnBatteries=$false;Hidden=$true}}};$task|Add-Member ScriptMethod GetInstances {param($flags)return [pscustomobject]@{Count=0}};$task|Add-Member ScriptMethod GetSecurityDescriptor {param($flags)return 'fixture-sddl'};
 $folder=[pscustomobject]@{Task=$task};$folder|Add-Member ScriptMethod GetTask {param($name)return $this.Task};$backend=New-NestedBackend $folder;
 if(Get-Command Get-KitsnodeAutostartNativeActivity -ErrorAction SilentlyContinue){throw 'helper unexpectedly leaked into caller scope'};
 $queued=& $backend.Read 'fixture';if($queued.running -ne $true){throw 'nested backend lost busy state'};$task.State=3;$idle=& $backend.Read 'fixture';if($idle.running -isnot [bool] -or $idle.running){throw 'nested backend lost idle state'};Write-Output 'PASS'`);
 assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');
});

test('autostart manager is review-first, installs disabled and refuses foreign or changed tasks',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-autostart-fixture-'));t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-autostart-fixture-/);fs.rmSync(directory,{recursive:true,force:true,maxRetries:3});});
 const sidResult=run('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value');assert.equal(sidResult.status,0,sidResult.stderr);const sid=sidResult.stdout.trim();
 const {createAutostartPlan,autostartTaskSpec}=await import('../../keyword-api/src/autobid-autostart-plan.mjs');
 const plan=createAutostartPlan({ownerSid:sid,repositoryRoot:root,settingsDirectory:directory,powershellExecutable:pwsh,nodeExecutable:process.execPath,files:[{path:path.join(root,'desktop-admin','main.cjs'),sha256:'a'.repeat(64)}]});
 const data={ok:true,plan,spec:autostartTaskSpec(plan)};
 const command=`$ErrorActionPreference='Stop'; . (Join-Path $env:KITS_AUTOSTART_REPO 'scripts\\configure-admin-windows.ps1'); Initialize-KitsnodeSettingsDirectory $env:KITS_AUTOSTART_FIXTURE; . (Join-Path $env:KITS_AUTOSTART_REPO 'scripts\\manage-admin-autostart-windows.ps1');
 $original=$env:KITS_AUTOSTART_DATA|ConvertFrom-Json; $state=[pscustomobject]@{task=$null;registered=0;removed=0;fresh=$original;stored=$original};
 $builder={param($settings,$mode,$manifest)if($mode -eq 'spec'){return $state.stored};return $state.fresh}.GetNewClosure();
 $backend=@{Read={param($name)return $state.task}.GetNewClosure();Register={param($name,$xml,$sid)$state.registered++;$state.task=[pscustomobject]@{xml=$xml;enabled=$false;running=$false;sddl="O:${sid}G:${sid}D:P(A;;GA;;;SY)(A;;GA;;;$sid)"}}.GetNewClosure();SetEnabled={param($name,$enabled)$state.task.enabled=$enabled}.GetNewClosure();Remove={param($name)$state.removed++;$state.task=$null}.GetNewClosure()};
 function Invoke-Fixture($mode,$digest){return Invoke-KitsnodeAutostartManagement -Directory $env:KITS_AUTOSTART_FIXTURE -Mode $mode -ReviewedManifestSha256 $digest -Backend $backend -BuildPlan $builder};
 $preview=Invoke-Fixture Preview '';if(-not $preview.ok -or $preview.phase -cne 'preview' -or $state.registered -ne 0){throw 'preview mutated'};
 $wrong=Invoke-Fixture Install ('f'*64);if($wrong.code -cne 'review_mismatch' -or $state.registered -ne 0){throw 'wrong review accepted'};
 $installed=Invoke-Fixture Install $original.plan.sha256;if(-not $installed.ok -or $installed.phase -cne 'registered_disabled' -or $state.task.enabled -or $state.registered -ne 1){throw 'install failed'};
 $repeat=Invoke-Fixture Install $original.plan.sha256;if(-not $repeat.ok -or $state.registered -ne 1){throw 'replayed install'};
 $enabled=Invoke-Fixture Enable $original.plan.sha256;if(-not $enabled.ok -or -not $state.task.enabled){throw 'enable failed'};
 $xml=$state.task.xml;$state.task.xml=$xml.Replace($original.spec.executable,'C:\\foreign.exe');$foreign=Invoke-Fixture Remove $original.plan.sha256;if($foreign.code -cne 'foreign_or_changed_task' -or $state.removed -ne 0){throw 'foreign task removed'};$state.task.xml=$xml;
 $state.fresh=$env:KITS_AUTOSTART_DATA|ConvertFrom-Json;$state.fresh.plan.sha256='b'*64;$state.fresh.spec.description='kitsnode-autostart-v1:'+('b'*64);$changed=Invoke-Fixture Enable $original.plan.sha256;if($changed.code -cne 'bundle_changed'){throw 'changed bundle enabled'};
 $disabled=Invoke-Fixture Disable $original.plan.sha256;if(-not $disabled.ok -or $state.task.enabled){throw 'old task cannot disable'};
 $state.task.running=$true;$running=Invoke-Fixture Remove $original.plan.sha256;if($running.code -cne 'task_running'){throw 'running task removed'};$state.task.running=$false;
 $removed=Invoke-Fixture Remove $original.plan.sha256;if(-not $removed.ok -or $state.removed -ne 1 -or (Test-Path -LiteralPath (Join-Path $env:KITS_AUTOSTART_FIXTURE 'autostart\\manifest.json'))){throw 'remove failed'};
 $status=Join-Path $env:KITS_AUTOSTART_FIXTURE 'autostart\\launch-status.json';[IO.File]::WriteAllText($status,'{"version":1,"state":"stopped","reason":"none","updatedAtMs":1}');$state.fresh=$original;$again=Invoke-Fixture Install $original.plan.sha256;if(-not $again.ok -or $state.registered -ne 2){throw 'own status blocked reinstall'};Invoke-Fixture Remove $original.plan.sha256|Out-Null;
 [IO.File]::WriteAllText($status,'{"version":1,"state":"stopped","reason":"PRIVATE","updatedAtMs":1}');$unsafe=Invoke-Fixture Install $original.plan.sha256;if($unsafe.ok -or $state.registered -ne 2){throw 'unknown status accepted'};Write-Output 'PASS'`;
 const result=run(command,{KITS_AUTOSTART_FIXTURE:directory,KITS_AUTOSTART_DATA:JSON.stringify(data)});assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');
});

test('native autostart job contains suspended children and kill-on-close leaves no owned child',{skip:process.platform!=='win32',timeout:15000},()=>{
 const result=run(`$ErrorActionPreference='Stop'; Add-Type -Path (Join-Path $env:KITS_AUTOSTART_REPO 'scripts\\autostart-job.cs');$identity='fixture-'+[Guid]::NewGuid().ToString('N');$job=[KitsnodeAutostartJob]::new($identity);$child=$null;
 try{$blocked=$false;try{$other=[KitsnodeAutostartJob]::new($identity)}catch{$blocked=$true};if(-not $blocked){$other.Dispose();throw 'duplicate launch accepted'};
 $info=[Diagnostics.ProcessStartInfo]::new($env:KITS_AUTOSTART_NODE);$child=$job.Start($info.FileName,[string[]]@('-e','setInterval(()=>{},1000)'),$info.Environment,$env:KITS_AUTOSTART_REPO,$true);if($child.HasExited){throw 'child unavailable'};$job.Dispose();if(-not $child.Wait(5000)){throw 'orphan child'};Write-Output 'PASS'}finally{if($null -ne $child){$child.Dispose()};$job.Dispose()}`,{KITS_AUTOSTART_NODE:process.execPath});
 assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');
});

test('real Task Scheduler validates disabled least-privilege logon XML without registration',{skip:process.platform!=='win32',timeout:15000},async t=>{
 const sidResult=run('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value');assert.equal(sidResult.status,0,sidResult.stderr);
 const {createAutostartPlan,autostartTaskSpec}=await import('../../keyword-api/src/autobid-autostart-plan.mjs'),plan=createAutostartPlan({ownerSid:sidResult.stdout.trim(),repositoryRoot:root,settingsDirectory:'C:\\private settings',powershellExecutable:pwsh,nodeExecutable:process.execPath,files:[{path:path.join(root,'desktop-admin','main.cjs'),sha256:'a'.repeat(64)}]});
 const result=run(`$ErrorActionPreference='Stop';try{$service=New-Object -ComObject 'Schedule.Service';$service.Connect()}catch{Write-Output 'UNAVAILABLE';exit 0};$definition=$service.NewTask(0);$definition.XmlText=$env:KITS_AUTOSTART_XML;if($definition.Principal.LogonType -ne 3 -or $definition.Principal.RunLevel -ne 0 -or $definition.Settings.Enabled -or $definition.Triggers.Count -ne 1 -or $definition.Triggers.Item(1).Type -ne 9 -or $definition.Actions.Count -ne 1){throw 'invalid task'};Write-Output 'PASS'`,{KITS_AUTOSTART_XML:autostartTaskSpec(plan).taskXml});
 assert.equal(result.status,0,result.stderr+result.stdout);if(result.stdout.trim()==='UNAVAILABLE'){t.skip('Task Scheduler COM is unavailable');return;}assert.equal(result.stdout.trim(),'PASS');
});

test('autostart filesystem plan reads public settings only and catches changed configuration',{skip:process.platform!=='win32',timeout:20000},async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-autostart-plan-'));t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-autostart-plan-/);fs.rmSync(directory,{recursive:true,force:true,maxRetries:3});});
 const {generateLocalCertificate}=require('./local-certificate-fixture.cjs'),certificate=generateLocalCertificate(directory),ownerSid=run('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value').stdout.trim();
 const client={serverOrigin:'https://localhost:8790',requestOrigin:'https://kitsnode-admin.local',supabaseOrigin:'https://example.supabase.co',trustedProjectRef:'example',publishableKey:'sb_publishable_abcdefghij',trustedAdminActorId:'11111111-1111-4111-8111-111111111111',serverCertificatePath:certificate.certificatePath,serverCertificateSha256:certificate.fingerprint};
 fs.writeFileSync(path.join(directory,'admin-client.json'),JSON.stringify(client));fs.writeFileSync(path.join(directory,'admin-server.json'),JSON.stringify({port:8790,publicOrigin:client.serverOrigin,requestOrigin:client.requestOrigin,projectRef:client.trustedProjectRef,publishableKey:client.publishableKey,administratorId:client.trustedAdminActorId,certificatePath:certificate.certificatePath}));fs.writeFileSync(path.join(directory,'server-secrets.clixml'),'PRIVATE-MUST-NOT-BE-READ');
 const {readAutostartPlan,verifyAutostartPlan}=await import('../../scripts/autostart-plan.mjs');
 const plan=await readAutostartPlan({ownerSid,settingsDirectory:directory,powershellExecutable:pwsh,nodeExecutable:process.execPath});assert.ok(plan.files.length>30);assert.equal(plan.files.some(file=>/clixml|PRIVATE/.test(file.path)),false);assert.equal(JSON.stringify(plan).includes('PRIVATE-MUST-NOT-BE-READ'),false);
 fs.writeFileSync(path.join(directory,'admin-client.json'),JSON.stringify({...client,performanceCollectionEnabled:true}));assert.equal(await verifyAutostartPlan(plan),false);
 fs.writeFileSync(path.join(directory,'admin-client.json'),JSON.stringify({...client,serverOrigin:'https://remote.invalid'}));await assert.rejects(readAutostartPlan({ownerSid,settingsDirectory:directory,powershellExecutable:pwsh,nodeExecutable:process.execPath}));
});

test('real disabled synthetic task roundtrip accepts Scheduler defaults and rejects foreign edits',{skip:process.platform!=='win32',timeout:15000},async t=>{
 const sidResult=run('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value');assert.equal(sidResult.status,0,sidResult.stderr);
 const {createAutostartPlan,autostartTaskSpec}=await import('../../keyword-api/src/autobid-autostart-plan.mjs'),plan=createAutostartPlan({ownerSid:sidResult.stdout.trim(),repositoryRoot:root,settingsDirectory:'C:\\nonexistent-autostart-fixture',powershellExecutable:pwsh,nodeExecutable:process.execPath,files:[{path:path.join(root,'desktop-admin','main.cjs'),sha256:'a'.repeat(64)}]});
 const data={plan,spec:autostartTaskSpec(plan)};
 const result=run(`$ErrorActionPreference='Stop'; . (Join-Path $env:KITS_AUTOSTART_REPO 'scripts\\autostart-common.ps1');$data=$env:KITS_AUTOSTART_DATA|ConvertFrom-Json;$backend=New-KitsnodeAutostartBackend;$name='KitsnodeAutostartFixture-'+[Guid]::NewGuid().ToString('N');$created=$false;
 try{& $backend.Register $name $data.spec.taskXml $data.plan.ownerSid;$created=$true;$actual=& $backend.Read $name;if($actual.enabled -or $actual.running){throw 'synthetic task unexpectedly active'};
  $checked=Get-KitsnodeAutostartTaskDiagnostic $actual $data;if(-not $checked.ok){throw ('Scheduler normalization rejected: '+$checked.reason)};
  $originalXml=$actual.xml;$actual.xml=$actual.xml.Replace($data.spec.executable,'C:\\foreign.exe');if((Get-KitsnodeAutostartTaskDiagnostic $actual $data).ok){throw 'foreign action accepted'};$actual.xml=$originalXml;
  $actual.semantics.runLevel=1;if((Get-KitsnodeAutostartTaskDiagnostic $actual $data).ok){throw 'highest privilege accepted'};$actual.semantics.runLevel=0;
  $actual.sddl += '(A;;GA;;;BA)';if((Get-KitsnodeAutostartTaskDiagnostic $actual $data).ok){throw 'foreign ACE accepted'};Write-Output 'PASS'
 }finally{if($created){$own=& $backend.Read $name;if($null -ne $own -and -not $own.enabled -and -not $own.running -and $own.xml.Contains($data.spec.description)){& $backend.Remove $name}else{throw 'synthetic task cleanup unconfirmed'}}}`,
 {KITS_AUTOSTART_DATA:JSON.stringify(data)});
 assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');
});
