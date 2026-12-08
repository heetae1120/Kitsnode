'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),pwsh=process.env.KITS_PWSH_PATH||path.join(process.env.USERPROFILE||'','.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe');
const source=path.join(root,'scripts','run-admin-installed-windows.ps1');
function run(command,env={}){return spawnSync(pwsh,['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:35000,env:{...process.env,...env}});}
async function fixture(t,{serverLifetime=0,desktopLifetime=1200,initialFailure=false,loaderFailure=false,healthDelayMs=0}={}){
 const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'kits-installed-launch-'));t.after(()=>{assert.equal(path.dirname(temporary),os.tmpdir());assert.match(path.basename(temporary),/^kits-installed-launch-/);fs.rmSync(temporary,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const settings=path.join(temporary,'settings'),install=path.join(temporary,'program'),stage=path.join(temporary,'stage');fs.mkdirSync(settings);fs.mkdirSync(stage);
 const put=(relative,value)=>{const target=path.join(stage,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,value);};
 put('runtime/node/node.exe','');fs.unlinkSync(path.join(stage,'runtime/node/node.exe'));require('./test-runtime-file.cjs')(path.join(stage,'runtime/node/node.exe'));
 put('runtime/powershell/pwsh.exe','fixture-placeholder-never-executed');put('desktop/KitsnodeAdmin.exe','fixture-desktop-info-uses-local-node');
 put('app/scripts/run-admin-installed-windows.ps1',fs.readFileSync(source));put('app/scripts/autostart-job.cs',fs.readFileSync(path.join(root,'scripts/autostart-job.cs')));
 put('app/scripts/admin-settings-guard.ps1',fs.readFileSync(path.join(root,'scripts/admin-settings-guard.ps1')));
 put('app/keyword-api/admin-server.mjs',`import fs from 'node:fs';import path from 'node:path';const settings=process.argv[2];const count=path.join(settings,'count');fs.writeFileSync(count,String(Number(fs.existsSync(count)?fs.readFileSync(count,'utf8'):0)+1));${initialFailure?'process.exit(1);':`fs.writeFileSync(path.join(settings,'server-pid'),String(process.pid));setInterval(()=>{},1000);${serverLifetime?`setTimeout(()=>process.exit(1),${serverLifetime});`:''}`}`);
 put('app/scripts/start-admin-server-windows.ps1',`param([string]$SettingsDirectory,[string]$NodeExecutable)
function New-KitsnodeAdminServerProcessInfo {param([string]$SettingsDirectory,[string]$NodeExecutable)
 ${loaderFailure?"throw 'PRIVATE-fixture-credential-value'":''}
 $info=[Diagnostics.ProcessStartInfo]::new($NodeExecutable);$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.ArgumentList.Add((Join-Path $PSScriptRoot '../keyword-api/admin-server.mjs'));$info.ArgumentList.Add($SettingsDirectory);return $info
}`);
 put('app/scripts/autostart-health.mjs',`import fs from 'node:fs';import path from 'node:path';${healthDelayMs?`await new Promise(resolve=>setTimeout(resolve,${healthDelayMs}));`:''}const file=path.join(path.dirname(process.env.KITS_AUTOSTART_CLIENT),'server-pid');let alive=false;try{process.kill(Number(fs.readFileSync(file,'utf8')),0);alive=true;}catch{}console.log(JSON.stringify({status:alive?'healthy':'absent'}));`);
 fs.writeFileSync(path.join(settings,'admin-server.json'),JSON.stringify({executionWorkerEnabled:false}));fs.writeFileSync(path.join(settings,'admin-client.json'),JSON.stringify({performanceCollectionEnabled:false}));
 fs.writeFileSync(path.join(settings,'desktop-fixture.cjs'),`const fs=require('node:fs'),path=require('node:path');const settings=process.argv[2];fs.writeFileSync(path.join(settings,'desktop-pid'),String(process.pid));setTimeout(()=>process.exit(0),${desktopLifetime});`);
 const {writeWindowsReleaseManifest}=await import('../../scripts/windows-release-manifest.mjs'),manifest=await writeWindowsReleaseManifest(stage),sha=manifest.aggregateSha256,release=path.join(install,'releases',sha);fs.mkdirSync(path.dirname(release),{recursive:true});fs.renameSync(stage,release);
 fs.writeFileSync(path.join(install,'current.json'),JSON.stringify({schemaVersion:1,aggregateSha256:sha,relativeRoot:`releases/${sha}`,previousSha256:null}));
 const supervisor=path.join(release,'app/scripts/run-admin-installed-windows.ps1'),node=path.join(release,'runtime/node/node.exe');
 const command=`$ErrorActionPreference='Stop';. $env:KITS_FIXTURE_SUPERVISOR -InstallRoot $env:KITS_FIXTURE_INSTALL -ExpectedSha256 $env:KITS_FIXTURE_SHA;
function New-KitsnodeInstalledDesktopProcessInfo {param([string]$DesktopExecutable,[string]$ClientConfig)
 $info=[Diagnostics.ProcessStartInfo]::new('${node.replace(/'/g,"''")}');$info.UseShellExecute=$false;$info.ArgumentList.Add((Join-Path ([IO.Path]::GetDirectoryName($ClientConfig)) 'desktop-fixture.cjs'));$info.ArgumentList.Add([IO.Path]::GetDirectoryName($ClientConfig));return $info
}
try{Invoke-KitsnodeInstalledSupervisor -InstallRoot $env:KITS_FIXTURE_INSTALL -SettingsDirectory $env:KITS_FIXTURE_SETTINGS -ExpectedSha256 $env:KITS_FIXTURE_SHA -LaunchLockNonce $env:KITS_FIXTURE_NONCE -OnReady {[IO.File]::WriteAllText('${path.join(settings,'ready').replace(/'/g,"''")}','ready')};Write-Output 'STOPPED'}catch{[IO.File]::WriteAllText('${path.join(settings,'failure-stage').replace(/'/g,"''")}',[string]$_.Exception.Data['KitsnodeStartupStage']);Write-Output 'BLOCKED';exit 2}`;
 return {temporary,settings,install,release,sha,supervisor,node,command,env:{KITS_FIXTURE_SUPERVISOR:supervisor,KITS_FIXTURE_INSTALL:install,KITS_FIXTURE_SETTINGS:settings,KITS_FIXTURE_SHA:sha}};
}
function alive(pid){try{process.kill(Number(pid),0);return true;}catch{return false;}}
async function waitFor(file,timeout=15000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(fs.existsSync(file))return fs.readFileSync(file,'utf8');await new Promise(resolve=>setTimeout(resolve,100));}throw Error('fixture_start_timeout');}

test('installed preview verifies a current release without reading credentials or starting a process',async t=>{
 const f=await fixture(t),{previewInstalledLaunch,installedLaunchEnvironment,startInstalledLaunch}=await import('../../scripts/windows-installed-launch.mjs');fs.writeFileSync(path.join(f.settings,'server-secrets.clixml'),'PRIVATE-DO-NOT-READ');
 const plan=await previewInstalledLaunch({installRoot:f.install,settingsDirectory:f.settings,expectedSha256:f.sha});assert.equal(plan.phase,'preview');assert.equal(plan.nodeExecutable,f.node);assert.equal(plan.flags['admin-server.json:executionWorkerEnabled'],false);assert.doesNotMatch(JSON.stringify(plan),/PRIVATE/);assert.equal(fs.existsSync(path.join(f.settings,'server-pid')),false);assert.equal(fs.existsSync(path.join(f.install,'.install.lock')),false);
 assert.deepEqual(installedLaunchEnvironment({PATH:'safe',KITS_ADMIN_EXECUTION_WORKER:'approved_rules',NODE_OPTIONS:'PRIVATE',PGPASSWORD:'PRIVATE',DATABASE_URL:'PRIVATE',ELECTRON_RUN_AS_NODE:'1',KITS_ADMIN_SESSION_RECOVERY:'true'}),{PATH:'safe'});
 await assert.rejects(startInstalledLaunch({installRoot:f.install,settingsDirectory:f.settings}),/explicit_installed_start_required/);
 await assert.rejects(previewInstalledLaunch({installRoot:f.install,settingsDirectory:f.settings,expectedSha256:'a'.repeat(64)}),/installed_release_changed/);
});

test('installed preview refuses a tampered payload and an escaped current pointer',async t=>{
 const f=await fixture(t),{previewInstalledLaunch}=await import('../../scripts/windows-installed-launch.mjs');fs.appendFileSync(path.join(f.release,'runtime/powershell/pwsh.exe'),'TAMPER');await assert.rejects(previewInstalledLaunch({installRoot:f.install,settingsDirectory:f.settings}),/release_integrity_failed/);
 fs.writeFileSync(path.join(f.install,'current.json'),JSON.stringify({schemaVersion:1,aggregateSha256:f.sha,relativeRoot:'../outside',previousSha256:null}));await assert.rejects(previewInstalledLaunch({installRoot:f.install,settingsDirectory:f.settings}),/installed_launch_unavailable/);
});

test('desktop Chrome secret routing is explicit, independent and clears inherited source credentials',{skip:process.platform!=='win32',timeout:15000},async t=>{
 const f=await fixture(t),command=`$ErrorActionPreference='Stop';. $env:KITS_FIXTURE_SUPERVISOR -InstallRoot $env:KITS_FIXTURE_INSTALL -ExpectedSha256 $env:KITS_FIXTURE_SHA;
$secret=ConvertTo-SecureString ('B'*42+'A') -AsPlainText -Force;
$chrome=New-KitsnodeInstalledDesktopProcessInfo -DesktopExecutable (Join-Path $env:KITS_FIXTURE_INSTALL 'unused.exe') -ClientConfig (Join-Path $env:KITS_FIXTURE_SETTINGS 'admin-client.json') -RankCollectorSecret $secret -RankCollectorSource 'CHROME-EXISTING-PC-V1';
if($chrome.Environment.ContainsKey('KITS_ADMIN_RANK_COLLECTOR_SECRET') -or $chrome.Environment['KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET'] -cne ('B'*42+'A') -or $chrome.Environment.ContainsKey('KITS_ADMIN_RANK_COLLECTOR_SOURCE')){throw 'wrong Chrome source environment'};
$legacy=New-KitsnodeInstalledDesktopProcessInfo -DesktopExecutable (Join-Path $env:KITS_FIXTURE_INSTALL 'unused.exe') -ClientConfig (Join-Path $env:KITS_FIXTURE_SETTINGS 'admin-client.json') -RankCollectorSecret $secret;
if($legacy.Environment.ContainsKey('KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET') -or $legacy.Environment['KITS_ADMIN_RANK_COLLECTOR_SECRET'] -cne ('B'*42+'A')){throw 'wrong isolated source environment'};
Write-Output 'PASS'`;
 const result=run(command,{...f.env,KITS_ADMIN_RANK_COLLECTOR_SECRET:'INHERITED-SYNTHETIC',KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET:'INHERITED-SYNTHETIC',KITS_ADMIN_RANK_COLLECTOR_SOURCE:'unreviewed'});
 assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),'PASS');
});

test('installed PowerShell verifier locks the pointer and every payload file, rejects extras and clears inherited secrets',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const f=await fixture(t);const command=`$ErrorActionPreference='Stop';. $env:KITS_FIXTURE_SUPERVISOR -InstallRoot $env:KITS_FIXTURE_INSTALL -ExpectedSha256 $env:KITS_FIXTURE_SHA;$handles=[Collections.Generic.List[IO.FileStream]]::new();
try{$verified=Open-KitsnodeInstalledVerifiedRelease -InstallRoot $env:KITS_FIXTURE_INSTALL -ExpectedSha256 $env:KITS_FIXTURE_SHA -Handles $handles;if($handles.Count -lt 8){throw 'missing locks'};
foreach($file in @((Join-Path $verified 'runtime/powershell/pwsh.exe'),(Join-Path $env:KITS_FIXTURE_INSTALL 'current.json'))){$blocked=$false;try{$writer=[IO.File]::OpenWrite($file);$writer.Dispose()}catch{$blocked=$true};if(-not $blocked){throw 'write accepted'}};
$info=New-KitsnodeInstalledDesktopProcessInfo -DesktopExecutable (Join-Path $verified 'desktop/KitsnodeAdmin.exe') -ClientConfig (Join-Path $env:KITS_FIXTURE_SETTINGS 'admin-client.json');if($info.ArgumentList.Count -ne 0 -or $info.Environment['KITS_ADMIN_CONFIG'] -cne (Join-Path $env:KITS_FIXTURE_SETTINGS 'admin-client.json')){throw 'bad desktop info'};foreach($key in @('NODE_OPTIONS','ELECTRON_RUN_AS_NODE','KITS_ADMIN_SESSION_RECOVERY','PGPASSWORD','KITS_NAVER_OPERATOR_API_KEY','KITS_AUTOBID_DATABASE_URL')){if($info.Environment.ContainsKey($key)){throw 'inherited secret'}}
}finally{foreach($handle in $handles){$handle.Dispose()}};[IO.File]::WriteAllText((Join-Path $verified 'EXTRA.txt'),'extra');$handles=[Collections.Generic.List[IO.FileStream]]::new();try{$blocked=$false;try{Open-KitsnodeInstalledVerifiedRelease -InstallRoot $env:KITS_FIXTURE_INSTALL -ExpectedSha256 $env:KITS_FIXTURE_SHA -Handles $handles|Out-Null}catch{$blocked=$true};if(-not $blocked){throw 'extra accepted'}}finally{foreach($handle in $handles){$handle.Dispose()}};Write-Output 'PASS'`;
 const result=run(command,{...f.env,NODE_OPTIONS:'PRIVATE',ELECTRON_RUN_AS_NODE:'1',KITS_ADMIN_SESSION_RECOVERY:'true',PGPASSWORD:'PRIVATE',KITS_NAVER_OPERATOR_API_KEY:'PRIVATE',KITS_AUTOBID_DATABASE_URL:'PRIVATE'});assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');assert.doesNotMatch(result.stderr,/PRIVATE/);
});

test('installed native supervisor accepts the Node lock handshake and kills its synthetic server on desktop close',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const f=await fixture(t),lockPath=path.join(f.install,'.install.lock'),nonce='11111111-1111-4111-8111-111111111111',lock=fs.openSync(lockPath,'wx');fs.writeFileSync(lock,JSON.stringify({schemaVersion:1,pid:process.pid,nonce,purpose:'launch'}));
 try{const result=run(f.command,{...f.env,KITS_FIXTURE_NONCE:nonce});assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'STOPPED');assert.equal(fs.readFileSync(path.join(f.settings,'ready'),'utf8'),'ready');const server=fs.readFileSync(path.join(f.settings,'server-pid'),'utf8');assert.equal(alive(server),false);assert.equal(alive(fs.readFileSync(path.join(f.settings,'desktop-pid'),'utf8')),false);}finally{fs.closeSync(lock);fs.unlinkSync(lockPath);}
});

test('installed health allows bounded cold runtime startup without treating a missing server as ready',{skip:process.platform!=='win32',timeout:20000},async t=>{
 const f=await fixture(t,{healthDelayMs:6000});const command=`$ErrorActionPreference='Stop';. $env:KITS_FIXTURE_SUPERVISOR -InstallRoot $env:KITS_FIXTURE_INSTALL -ExpectedSha256 $env:KITS_FIXTURE_SHA;Get-KitsnodeInstalledHealth -NodeExecutable $env:KITS_FIXTURE_NODE -SettingsDirectory $env:KITS_FIXTURE_SETTINGS`;
 const result=run(command,{...f.env,KITS_FIXTURE_NODE:f.node});assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'absent');assert.equal(fs.existsSync(path.join(f.settings,'count')),false);
});

test('installed native supervisor never opens the desktop after server initialization failure',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const f=await fixture(t,{initialFailure:true});const result=run(f.command,f.env);assert.equal(result.status,2,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'BLOCKED');assert.equal(fs.readFileSync(path.join(f.settings,'failure-stage'),'utf8'),'server_readiness');assert.equal(fs.existsSync(path.join(f.settings,'ready')),false);assert.equal(fs.existsSync(path.join(f.settings,'desktop-pid')),false);assert.equal(Number(fs.readFileSync(path.join(f.settings,'count'),'utf8')),1);assert.equal(fs.existsSync(path.join(f.install,'.install.lock')),false);
});

test('installed supervisor distinguishes private loader failure from server initialization without leaking its exception',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const f=await fixture(t,{loaderFailure:true}),result=run(f.command,f.env);assert.equal(result.status,2,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'BLOCKED');assert.equal(fs.readFileSync(path.join(f.settings,'failure-stage'),'utf8'),'server_preflight');assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE/);assert.equal(fs.existsSync(path.join(f.settings,'count')),false);assert.equal(fs.existsSync(path.join(f.settings,'ready')),false);assert.equal(fs.existsSync(path.join(f.install,'.install.lock')),false);
});

test('installed native supervisor limits crash recovery to three delayed restarts',{skip:process.platform!=='win32',timeout:35000},async t=>{
 const f=await fixture(t,{serverLifetime:1300,desktopLifetime:30000});const result=run(f.command,f.env);assert.equal(result.status,2,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'BLOCKED');assert.equal(Number(fs.readFileSync(path.join(f.settings,'count'),'utf8')),4);assert.equal(alive(fs.readFileSync(path.join(f.settings,'server-pid'),'utf8')),false);assert.equal(alive(fs.readFileSync(path.join(f.settings,'desktop-pid'),'utf8')),false);
});

test('forced installed supervisor termination closes the native job without orphaned fixtures',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const f=await fixture(t,{desktopLifetime:30000});const child=spawn(pwsh,['-NoProfile','-NonInteractive','-Command',f.command],{windowsHide:true,stdio:'ignore',env:{...process.env,...f.env}});t.after(()=>{if(child.exitCode===null)child.kill();});
 const desktop=await waitFor(path.join(f.settings,'desktop-pid')),server=fs.readFileSync(path.join(f.settings,'server-pid'),'utf8');assert.equal(alive(server),true);child.kill();await new Promise(resolve=>child.once('exit',resolve));for(let i=0;i<50&&(alive(server)||alive(desktop));i++)await new Promise(resolve=>setTimeout(resolve,100));assert.equal(alive(server),false);assert.equal(alive(desktop),false);
 // A forced process exit deliberately leaves the exclusive marker. Updating
 // cannot mistake this interrupted launch for a confirmed idle installation.
 assert.equal(fs.existsSync(path.join(f.install,'.install.lock')),true);
});

test('the real server loader uses an explicitly packaged Node while retaining the source default',{skip:process.platform!=='win32',timeout:20000},async t=>{
 const f=await fixture(t),scripts=path.join(f.temporary,'loader');fs.mkdirSync(scripts);fs.copyFileSync(path.join(root,'scripts/start-admin-server-windows.ps1'),path.join(scripts,'start-admin-server-windows.ps1'));fs.copyFileSync(path.join(root,'scripts/admin-performance-settings.ps1'),path.join(scripts,'admin-performance-settings.ps1'));fs.copyFileSync(path.join(root,'scripts/admin-settings-guard.ps1'),path.join(scripts,'admin-settings-guard.ps1'));
 fs.writeFileSync(path.join(scripts,'read-admin-runtime-credential.ps1'),`function Get-KitsnodeRuntimeCredential {param([string]$SettingsDirectory,[string]$ProjectRef) return [pscustomobject]@{operationId='11111111-1111-4111-8111-111111111111';databaseUrl=(ConvertTo-SecureString 'postgresql://fixture:PRIVATE@localhost/never-contacted' -AsPlainText -Force)}}`);
 const command=`$ErrorActionPreference='Stop';$fixtureSettings=$env:KITS_FIXTURE_SETTINGS;$packagedNode=$env:KITS_FIXTURE_NODE;
@{naverApiKey=(ConvertTo-SecureString 'PRIVATE-KEY' -AsPlainText -Force);naverSecretKey=(ConvertTo-SecureString 'PRIVATE-SECRET' -AsPlainText -Force);naverCustomerId=(ConvertTo-SecureString 'PRIVATE-CUSTOMER' -AsPlainText -Force)}|Export-Clixml -LiteralPath (Join-Path $fixtureSettings 'server-secrets.clixml');
. $env:KITS_FIXTURE_LOADER -SettingsDirectory $fixtureSettings;$explicit=New-KitsnodeAdminServerProcessInfo -SettingsDirectory $fixtureSettings -NodeExecutable $packagedNode;$default=New-KitsnodeAdminServerProcessInfo -SettingsDirectory $fixtureSettings;
if($explicit.FileName -cne $packagedNode -or $default.FileName -cne (Join-Path $env:USERPROFILE 'node24-kits/node-v24.14.1-win-x64/node.exe') -or $explicit.Environment['KITS_ADMIN_SERVER_ENABLED'] -cne 'configuration_only' -or $explicit.Environment.ContainsKey('KITS_ADMIN_EXECUTION_WORKER') -or $explicit.Environment.ContainsKey('KITS_AUTOBID_WORKER_DATABASE_URL') -or $explicit.Environment.ContainsKey('NODE_OPTIONS')){throw 'wrong server environment'};
$blocked=$false;try{New-KitsnodeAdminServerProcessInfo -SettingsDirectory $fixtureSettings -NodeExecutable 'relative-node.exe'|Out-Null}catch{$blocked=$true};if(-not $blocked){throw 'relative node accepted'};Write-Output 'PASS'`;
 const result=run(command,{...f.env,KITS_FIXTURE_NODE:f.node,KITS_FIXTURE_LOADER:path.join(scripts,'start-admin-server-windows.ps1'),KITS_ADMIN_EXECUTION_WORKER:'approved_rules',KITS_AUTOBID_WORKER_DATABASE_URL:'PRIVATE-INHERITED',NODE_OPTIONS:'PRIVATE-INHERITED'});assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');assert.doesNotMatch(result.stderr,/PRIVATE/);
});

test('an installed host and the source autostart host cannot share the current user native job mutex',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const f=await fixture(t,{desktopLifetime:30000}),child=spawn(pwsh,['-NoProfile','-NonInteractive','-Command',f.command],{windowsHide:true,stdio:'ignore',env:{...process.env,...f.env}});t.after(()=>{if(child.exitCode===null)child.kill();});
 await waitFor(path.join(f.settings,'desktop-pid'));
 try{const result=run(`$ErrorActionPreference='Stop';Add-Type -Path $env:KITS_FIXTURE_JOB;$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;$identity=([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($sid)))).Substring(0,16).ToLowerInvariant();$other=$null;$blocked=$false;try{$other=[KitsnodeAutostartJob]::new($identity)}catch{$blocked=$true}finally{if($null -ne $other){$other.Dispose()}};if(-not $blocked){throw 'duplicate host accepted'};Write-Output 'PASS'`,{KITS_FIXTURE_JOB:path.join(root,'scripts/autostart-job.cs')});assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');}finally{child.kill();await new Promise(resolve=>child.once('exit',resolve));}
});
