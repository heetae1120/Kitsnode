'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os'),{createHash,randomUUID}=require('node:crypto'),{spawnSync}=require('node:child_process');
const repo=path.resolve(__dirname,'../..'),pwsh=process.env.KITS_PWSH_PATH||path.join(process.env.USERPROFILE||'','.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe');
function run(scenario){
 const command=`$ErrorActionPreference='Stop';. (Join-Path $env:KITS_TEST_REPO 'scripts/observe-installed-reboot-windows.ps1');
 $state=[pscustomobject]@{elapsed=0;reads=0;disabled=0;stopped=0;removed=0;enabled=$true};
 $read={
  $state.reads++;$status=$null;$instances=0;$lastRun=1000L;$verified=$true;$exitCode=0L
  switch($env:KITS_TEST_SCENARIO){
   delayed {if($state.elapsed -ge 4000){$status=[pscustomobject]@{state='blocked';updatedAtMs=5000L};$exitCode=1L}}
   stopped {$status=[pscustomobject]@{state='stopped';updatedAtMs=5000L}}
   stale {$status=[pscustomobject]@{state='stopped';updatedAtMs=999L}}
   future {$status=[pscustomobject]@{state='stopped';updatedAtMs=999999L}}
   never_invoked {$lastRun=999L;$status=[pscustomobject]@{state='stopped';updatedAtMs=5000L}}
   changed {if($state.reads -gt 1){$verified=$false}}
   unstable {$status=[pscustomobject]@{state='stopped';updatedAtMs=5000L};if($state.disabled -gt 0 -and $state.reads%2 -eq 0){$instances=1}}
   cleanup_failed {$status=[pscustomobject]@{state='stopped';updatedAtMs=5000L}}
   disable_failed {$status=[pscustomobject]@{state='stopped';updatedAtMs=5000L}}
   task_running {$status=[pscustomobject]@{state='stopped';updatedAtMs=5000L};$exitCode=267009L}
   ready {$status=[pscustomobject]@{state='ready';updatedAtMs=5000L};$instances=if($state.stopped){0}else{1};$exitCode=if($state.stopped){0L}else{267009L}}
  }
  [pscustomobject]@{identityVerified=$verified;enabled=$state.enabled;instances=[int]$instances;lastRunMilliseconds=$lastRun;lastTaskResult=$exitCode;status=$status}
 }.GetNewClosure();
 $disable={$state.disabled++;if($env:KITS_TEST_SCENARIO -ceq 'disable_failed'){return $false};$state.enabled=$false;return $true}.GetNewClosure();
 $stop={$state.stopped++;return $true}.GetNewClosure();$remove={$state.removed++;return $env:KITS_TEST_SCENARIO -cne 'cleanup_failed'}.GetNewClosure();
 $sleep={param($milliseconds)$state.elapsed+=$milliseconds}.GetNewClosure();$elapsed={$state.elapsed}.GetNewClosure();
 $result=Invoke-KitsnodeInstalledRebootObservation -BootTimeMilliseconds 1000 -ReadSnapshot $read -DisableMain $disable -StopMain $stop -RemoveObserver $remove -TimeoutSeconds 8 -PollMilliseconds 1000 -Sleep $sleep -ElapsedMilliseconds $elapsed -UtcMilliseconds {10000L};
 [pscustomobject]@{result=$result;state=$state}|ConvertTo-Json -Depth 4 -Compress`;
 const child=spawnSync(pwsh,['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,KITS_TEST_REPO:repo,KITS_TEST_SCENARIO:scenario}});
 assert.equal(child.status,0,child.stderr+child.stdout);return JSON.parse(child.stdout);
}
const windows={skip:process.platform!=='win32'};
test('observer waits for delayed terminal status and stable completion instead of stopping an early empty snapshot',windows,()=>{
 const {result,state}=run('delayed');assert.equal(result.ok,true);assert.equal(result.code,'startup_blocked');assert.equal(result.terminalState,'blocked');assert.equal(result.terminalResult,1);assert.equal(state.stopped,0);assert.ok(state.elapsed>=5000);assert.equal(result.normalProgramStartProven,false);
});
test('a completed stopped task is observation completion rather than proof of an operational app',windows,()=>{
 const {result,state}=run('stopped');assert.equal(result.ok,true);assert.equal(result.code,'observed_stopped');assert.equal(result.normalProgramStartProven,false);assert.equal(state.stopped,0);assert.equal(state.disabled,1);assert.equal(state.removed,1);
});
for(const scenario of ['stale','future','never_invoked','task_running'])test(`observer rejects ${scenario} completion and bounds the wait`,windows,()=>{
 const {result,state}=run(scenario);assert.equal(result.ok,false);assert.equal(result.code,'observation_timeout');assert.equal(result.completionStable,false);assert.equal(state.stopped,1);assert.ok(state.elapsed>=8000);assert.ok(state.reads<=30);
});
test('changed task identity prevents disable and stop mutations',windows,()=>{
 const {result,state}=run('changed');assert.equal(result.ok,false);assert.equal(state.disabled,0);assert.equal(state.stopped,0);assert.equal(state.removed,1);
});
test('final idle needs consecutive disabled zero-instance samples',windows,()=>{
 const {result}=run('unstable');assert.equal(result.ok,false);assert.equal(result.testInstanceStopped,false);assert.equal(result.code,'observer_idle_unconfirmed');
});
test('observer cleanup failure remains attention even after a stable completion',windows,()=>{
 const {result}=run('cleanup_failed');assert.equal(result.ok,false);assert.equal(result.observerRemoved,false);assert.equal(result.code,'observer_cleanup_unconfirmed');
});
test('disable failure cannot be reported as completed cleanup',windows,()=>{
 const {result,state}=run('disable_failed');assert.equal(result.ok,false);assert.equal(result.autostartDisabled,false);assert.equal(state.stopped,0);
});
test('two fresh ready samples permit bounded test cleanup without proving advertising readiness',windows,()=>{
 const {result,state}=run('ready');assert.equal(result.ok,true);assert.equal(result.code,'observed_ready_then_stopped');assert.equal(result.readinessObserved,true);assert.equal(result.normalProgramStartProven,false);assert.equal(state.stopped,1);assert.equal(result.testInstanceStopped,true);assert.ok(state.elapsed<8000);
});

async function runHost(t,scenario){
 const parent=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(parent,'kits-reboot-observer-'));
 t.after(()=>{const resolved=fs.realpathSync(directory);assert.equal(path.dirname(resolved),parent);assert.match(path.basename(resolved),/^kits-reboot-observer-/);fs.rmSync(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
 const settings=path.join(directory,'settings'),install=path.join(directory,'program');
 const launch=command=>spawnSync(pwsh,['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,KITS_TEST_REPO:repo,KITS_TEST_SETTINGS:settings,KITS_TEST_INSTALL:install,KITS_TEST_DATA:path.join(directory,'data.json'),KITS_TEST_SCENARIO:scenario}});
 const init=launch(`$ErrorActionPreference='Stop';. (Join-Path $env:KITS_TEST_REPO 'scripts/configure-admin-windows.ps1');. (Join-Path $env:KITS_TEST_REPO 'scripts/autostart-common.ps1');Initialize-KitsnodeSettingsDirectory $env:KITS_TEST_SETTINGS;foreach($child in @('installed-autostart','reboot-verification')){Initialize-KitsnodeAutostartDirectory (Join-Path $env:KITS_TEST_SETTINGS $child)};[Security.Principal.WindowsIdentity]::GetCurrent().User.Value`);
 assert.equal(init.status,0,init.stderr);const sid=init.stdout.trim(),operationId=randomUUID(),releaseSha256='a'.repeat(64),release=path.join(install,'releases',releaseSha256);
 const mandatory=[path.join(install,'current.json'),...['admin-client.json','admin-server.json'].map(file=>path.join(settings,file)),...['runtime/node/node.exe','runtime/powershell/pwsh.exe','desktop/KitsnodeAdmin.exe','app/keyword-api/admin-server.mjs','release-manifest.json',...['run-installed-autostart-windows.ps1','manage-installed-autostart-windows.ps1','manage-installed-autostart-windows.cmd','installed-autostart-plan.mjs','autostart-common.ps1','admin-settings-guard.ps1','run-admin-installed-windows.ps1'].map(file=>'app/scripts/'+file)].map(file=>path.join(release,file))];
 const api=await import('../../scripts/installed-autostart-plan.mjs'),plan=api.createInstalledAutostartPlan({ownerSid:sid,installRoot:install,settingsDirectory:settings,releaseSha256,files:mandatory.map(filename=>({path:filename,sha256:'b'.repeat(64)}))}),spec=api.installedAutostartTaskSpec(plan);
 const now=Date.now(),bootMs=now-20000,request={version:1,operationId,ownerSid:sid,bootBeforeTicks:String((BigInt(bootMs-120000)*10000n)+621355968000000000n),releaseSha256,manifestSha256:plan.sha256,mainTaskName:spec.taskName,observerTaskName:'KitsnodeAdmin-RebootCheck-'+operationId};
 // PowerShell's numeric ticks must remain an Int64 rather than JSON string.
 const requestJson=JSON.stringify(request).replace('"bootBeforeTicks":"'+request.bootBeforeTicks+'"','"bootBeforeTicks":'+request.bootBeforeTicks);
 const observerXml=`<Task xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><RegistrationInfo><Description>kitsnode-reboot-observer-v1:${operationId}</Description></RegistrationInfo><Principals><Principal><UserId>${sid}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals></Task>`;
 fs.writeFileSync(path.join(settings,'installed-autostart','manifest.json'),JSON.stringify(plan));
 fs.writeFileSync(path.join(settings,'installed-autostart','launch-status.json'),JSON.stringify({version:1,state:'stopped',reason:'none',updatedAtMs:now-1000}));
 fs.writeFileSync(path.join(directory,'data.json'),JSON.stringify({plan,spec,requestJson,requestHash:createHash('sha256').update(requestJson).digest('hex'),observerXml,observerHash:createHash('sha256').update(observerXml).digest('hex'),bootMs,lastRunMs:now-2000,operationId}));
 const child=launch(`$ErrorActionPreference='Stop';. (Join-Path $env:KITS_TEST_REPO 'scripts/observe-installed-reboot-windows.ps1');. (Join-Path $env:KITS_TEST_REPO 'scripts/autostart-common.ps1');$data=Get-Content -LiteralPath $env:KITS_TEST_DATA -Raw|ConvertFrom-Json;$operation=Join-Path (Join-Path $env:KITS_TEST_SETTINGS 'reboot-verification') $data.operationId;Initialize-KitsnodeAutostartDirectory $operation;$requestPath=Join-Path $operation 'request.json';[IO.File]::WriteAllText($requestPath,$data.requestJson,[Text.UTF8Encoding]::new($false));$sid=$data.plan.ownerSid;$sddl="O:$($sid)G:$($sid)D:P(A;;GA;;;SY)(A;;GA;;;$sid)";
 $state=[pscustomobject]@{main=[pscustomobject]@{xml=$data.spec.taskXml;enabled=$true;running=$false;sddl=$sddl};observer=[pscustomobject]@{xml=$data.observerXml;enabled=$true;running=$true;sddl=$sddl};disabled=0;stopped=0;removed=0;elapsed=0};
 if($env:KITS_TEST_SCENARIO -ceq 'main_foreign'){$state.main.xml=$state.main.xml.Replace($data.spec.description,'foreign')};if($env:KITS_TEST_SCENARIO -ceq 'observer_foreign'){$state.observer.xml=$state.observer.xml.Replace('LeastPrivilege','HighestAvailable')};
 $backend=@{Read={param($name)if($name -ceq $data.spec.taskName){return $state.main};return $state.observer}.GetNewClosure();ReadRuntime={param($name)[pscustomobject]@{lastRunMilliseconds=[long]$data.lastRunMs;instances=0;lastTaskResult=0;state=3}}.GetNewClosure();SetEnabled={param($name,$enabled)$state.disabled++;$state.main.enabled=$enabled}.GetNewClosure();Stop={param($name)$state.stopped++}.GetNewClosure();Remove={param($name)$state.removed++;$state.observer=$null}.GetNewClosure()};
 $boot={[DateTimeOffset]::FromUnixTimeMilliseconds([long]$data.bootMs).UtcDateTime}.GetNewClosure();$sleep={param($ms)$state.elapsed+=$ms}.GetNewClosure();$elapsed={$state.elapsed}.GetNewClosure();$hash=$data.requestHash;if($env:KITS_TEST_SCENARIO -ceq 'request_changed'){$hash='f'*64};
 $result=Invoke-KitsnodeInstalledRebootCheck -RequestPath $requestPath -ExpectedRequestSha256 $hash -ExpectedObserverXmlSha256 $data.observerHash -InstallRoot $env:KITS_TEST_INSTALL -SettingsDirectory $env:KITS_TEST_SETTINGS -TimeoutSeconds 3 -Backend $backend -BootTimeUtc $boot -Sleep $sleep -ElapsedMilliseconds $elapsed;[pscustomobject]@{result=$result;disabled=$state.disabled;stopped=$state.stopped;removed=$state.removed}|ConvertTo-Json -Depth 5 -Compress`);
 assert.equal(child.status,0,child.stderr+child.stdout);return JSON.parse(child.stdout);
}
test('verified host binds canonical manifest and exact task definitions before cleanup without starting a process',windows,async t=>{
 const output=await runHost(t,'stopped');assert.equal(output.result.ok,true,JSON.stringify(output));assert.equal(output.disabled,1);assert.equal(output.stopped,0);assert.equal(output.removed,1);
});
test('host rejects changed main definition before disable or stop',windows,async t=>{
 const output=await runHost(t,'main_foreign');assert.equal(output.result.ok,false);assert.equal(output.disabled,0);assert.equal(output.stopped,0);
});
test('host does not remove an observer whose full definition changed',windows,async t=>{
 const output=await runHost(t,'observer_foreign');assert.equal(output.result.ok,false);assert.equal(output.result.observerRemoved,false);assert.equal(output.removed,0);
});
test('host rejects a request digest mismatch before all task mutations',windows,async t=>{
 const output=await runHost(t,'request_changed');assert.equal(output.result.ok,false);assert.equal(output.disabled,0);assert.equal(output.stopped,0);assert.equal(output.removed,0);
});
