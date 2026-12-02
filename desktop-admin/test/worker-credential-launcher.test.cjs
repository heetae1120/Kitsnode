'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),pwsh=process.env.KITS_PWSH_PATH||path.join(process.env.USERPROFILE||'','.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe');
const node=process.execPath,script=path.join(root,'scripts/issue-worker-credentials-windows.ps1');
const temp=(t,label)=>{const directory=fs.mkdtempSync(path.join(os.tmpdir(),label));t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.ok(path.basename(directory).startsWith(label));fs.rmSync(directory,{recursive:true,force:true,maxRetries:3});});return directory;};
const run=(args,env={})=>spawnSync(pwsh,['-NoProfile','-NonInteractive',...args],{encoding:'utf8',windowsHide:true,timeout:20000,env:{...process.env,...env}});

test('worker loader accepts only its protected active DPAPI identity, never runtime/installer or pending credentials',{skip:process.platform!=='win32',timeout:30000},t=>{
 const directory=temp(t,'kits-worker-loader-');
 const command=`$ErrorActionPreference='Stop'; . $env:KITS_TEST_SETUP; . $env:KITS_TEST_LOADER; $taskDirectory=$env:KITS_TEST_SETTINGS; Initialize-KitsnodeSettingsDirectory $taskDirectory; [IO.File]::WriteAllText((Join-Path $taskDirectory 'server-secrets.clixml'),'PRIVATE-INSTALLER'); Initialize-KitsnodeSettingsDirectory (Join-Path $taskDirectory 'runtime-secrets'); [IO.File]::WriteAllText((Join-Path $taskDirectory 'runtime-secrets/active.clixml'),'PRIVATE-RUNTIME');
 $blocked=$false;try{Get-KitsnodeWorkerCredential -SettingsDirectory $taskDirectory -ProjectRef 'example'|Out-Null}catch{$blocked=$true};if(-not $blocked){throw 'runtime fallback'};
 $vault=Join-Path $taskDirectory 'worker-secrets';Initialize-KitsnodeSettingsDirectory $vault;$active=Join-Path $vault 'active.clixml';$record=[pscustomobject]@{version=1;operationId='11111111-1111-4111-8111-111111111111';roleName='kitsnode_autobid_worker';databaseUrl=(ConvertTo-SecureString 'postgresql://kitsnode_autobid_worker.example:PRIVATE-WORKER@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full' -AsPlainText -Force)};$record|Export-Clixml -LiteralPath $active;
 $loaded=Get-KitsnodeWorkerCredential -SettingsDirectory $taskDirectory -ProjectRef 'example';if($loaded.databaseUrl -isnot [Security.SecureString] -or $loaded.roleName -cne 'kitsnode_autobid_worker'){throw 'bad worker record'};
 foreach($kind in @('project','pending','role','urlrole','endpoint','tls')){
  $testProject='example';$record.roleName='kitsnode_autobid_worker';$record.databaseUrl=ConvertTo-SecureString 'postgresql://kitsnode_autobid_worker.example:PRIVATE-WORKER@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full' -AsPlainText -Force;
  if($kind -ceq 'project'){$testProject='other'};if($kind -ceq 'pending'){[IO.File]::WriteAllText((Join-Path $vault 'pending.clixml'),'uncertain')};if($kind -ceq 'role'){$record.roleName='kitsnode_autobid_runtime'};if($kind -ceq 'urlrole'){$record.databaseUrl=ConvertTo-SecureString 'postgresql://kitsnode_autobid_runtime.example:PRIVATE-RUNTIME@aws-0-region.pooler.supabase.com/postgres?sslmode=verify-full' -AsPlainText -Force};if($kind -ceq 'endpoint'){$record.databaseUrl=ConvertTo-SecureString 'postgresql://kitsnode_autobid_worker:PRIVATE-WORKER@db.other.supabase.co/postgres?sslmode=verify-full' -AsPlainText -Force};if($kind -ceq 'tls'){$record.databaseUrl=ConvertTo-SecureString 'postgresql://kitsnode_autobid_worker.example:PRIVATE-WORKER@aws-0-region.pooler.supabase.com/postgres?sslmode=disable' -AsPlainText -Force};$record|Export-Clixml -LiteralPath $active;
  $blocked=$false;try{Get-KitsnodeWorkerCredential -SettingsDirectory $taskDirectory -ProjectRef $testProject|Out-Null}catch{$blocked=$true};if(-not $blocked){throw 'unsafe worker accepted'};if($kind -ceq 'pending'){[IO.File]::Delete((Join-Path $vault 'pending.clixml'))}
 };Write-Output 'PASS'`;
 const result=run(['-Command',command],{KITS_TEST_SETUP:path.join(root,'scripts/configure-admin-windows.ps1'),KITS_TEST_LOADER:path.join(root,'scripts/read-admin-worker-credential.ps1'),KITS_TEST_SETTINGS:directory});
 assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');assert.equal(result.stdout.trim(),'PASS');assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE/);
});

test('default worker credential wrapper remains inert despite inherited issuance and activation flags',{skip:process.platform!=='win32'},t=>{
 const directory=temp(t,'kits-worker-disabled-');const result=run(['-File',script,'-SettingsDirectory',path.join(directory,'missing')],{KITS_ADMIN_WORKER_CREDENTIALS_ENABLED:'initial_worker',KITS_ADMIN_WORKER_SOURCE_SHA256:'a'.repeat(64),KITS_ADMIN_SERVER_ENABLED:'configuration_only',KITS_ADMIN_EXECUTION_WORKER:'reviewed_worker',KITS_NAVER_OPERATOR_API_KEY:'PRIVATE-KEY'});
 assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');assert.equal(JSON.parse(result.stdout.trim()).phase,'disabled');assert.deepEqual(fs.readdirSync(directory),[]);assert.doesNotMatch(result.stdout,/PRIVATE/);
});

test('real worker issuance wrapper scrubs inherited credentials and activation before a synthetic child',{skip:process.platform!=='win32',timeout:30000},t=>{
 const directory=temp(t,'kits-worker-wrapper-'),settings=path.join(directory,'settings');fs.mkdirSync(settings);
 // Execute the exact wrapper bytes, substituting only its installer-process
 // factory and child with local fixtures. No database or credential is used.
 const copied=path.join(directory,'issue-worker-credentials-windows.ps1');fs.copyFileSync(script,copied);
 fs.writeFileSync(path.join(directory,'provision-admin-standalone-windows.ps1'),`param([string]$SettingsDirectory,[switch]$Apply)
function New-KitsnodeStandaloneProcessInfo { param([string]$Directory)
 $taskInfo=[Diagnostics.ProcessStartInfo]::new($env:KITS_TEST_NODE);$taskInfo.UseShellExecute=$false;$taskInfo.RedirectStandardOutput=$true;$taskInfo.RedirectStandardError=$true;$taskInfo.CreateNoWindow=$true;
 $taskInfo.Environment['KITS_AUTOBID_DATABASE_URL']='postgresql://postgres:PRIVATE-INSTALLER@127.0.0.1:1/never-contacted';return $taskInfo
}
`);
 fs.writeFileSync(path.join(directory,'issue-worker-credentials.mjs'),`import path from 'node:path';
const denied=['KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_ADMIN_SERVER_ENABLED','KITS_ADMIN_EXECUTION_WORKER','KITS_ADMIN_RULE_PREPARATION','KITS_ADMIN_STANDALONE_APPLY','KITS_ADMIN_WORKER_DATABASE_URL','DATABASE_URL','PGPASSWORD','PGOPTIONS','NODE_OPTIONS'];
if(denied.some(k=>process.env[k]!==undefined)||process.env.KITS_ADMIN_WORKER_CREDENTIALS_ENABLED!=='initial_worker'||process.env.KITS_ADMIN_WORKER_SOURCE_SHA256!=='${'a'.repeat(64)}'||process.env.KITS_ADMIN_WORKER_VAULT_DIRECTORY!==path.join(${JSON.stringify(settings)},'worker-secrets'))process.exit(2);
console.error('PRIVATE-CHILD-ERROR');console.log(JSON.stringify({ok:true,phase:'created',operationId:'11111111-1111-4111-8111-111111111111',roleName:'kitsnode_autobid_worker',databaseUrl:'PRIVATE-CHILD-URL'}));
`);
 const result=run(['-File',copied,'-SettingsDirectory',settings,'-Create','-SourceSha256','a'.repeat(64)],{KITS_TEST_NODE:node,NODE_OPTIONS:'--require PRIVATE-MUST-NOT-LOAD',PGPASSWORD:'PRIVATE-PASSWORD',PGOPTIONS:'PRIVATE-OPTIONS',DATABASE_URL:'PRIVATE-URL',KITS_NAVER_OPERATOR_API_KEY:'PRIVATE-KEY',KITS_NAVER_OPERATOR_SECRET_KEY:'PRIVATE-SECRET',KITS_ADMIN_SERVER_ENABLED:'configuration_only',KITS_ADMIN_EXECUTION_WORKER:'reviewed_worker',KITS_ADMIN_RULE_PREPARATION:'reviewed_draft',KITS_ADMIN_STANDALONE_APPLY:'true',KITS_ADMIN_WORKER_DATABASE_URL:'PRIVATE-WORKER-URL',KITS_ADMIN_WORKER_SOURCE_SHA256:'b'.repeat(64)});
 assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');assert.doesNotMatch(result.stdout,/PRIVATE/);const report=JSON.parse(result.stdout.split(/\r?\n/).find(x=>x.startsWith('{')));assert.deepEqual(report,{ok:true,phase:'created',operationId:'11111111-1111-4111-8111-111111111111',roleName:'kitsnode_autobid_worker'});
 assert.deepEqual(fs.readdirSync(settings),[]);
});

test('worker issuance sanitizer cannot accept runtime identity, nonzero child success or arbitrary error details',{skip:process.platform!=='win32'},()=>{
 const command=`$ErrorActionPreference='Stop'; . $env:KITS_TEST_ISSUER; $value=[pscustomobject]@{ok=$true;phase='created';operationId='11111111-1111-4111-8111-111111111111';roleName='kitsnode_autobid_runtime';password='PRIVATE';message='PRIVATE-RAW'};$cross=ConvertTo-KitsnodeWorkerIssuanceReport -Value $value -ChildExitCode 0;$value.roleName='kitsnode_autobid_worker';$badExit=ConvertTo-KitsnodeWorkerIssuanceReport -Value $value -ChildExitCode 1;$good=ConvertTo-KitsnodeWorkerIssuanceReport -Value $value -ChildExitCode 0;[pscustomobject]@{cross=$cross;badExit=$badExit;good=$good}|ConvertTo-Json -Depth 5 -Compress`;
 const result=run(['-Command',command],{KITS_TEST_ISSUER:script});assert.equal(result.status,0,result.stderr);assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE/);const report=JSON.parse(result.stdout.trim());assert.equal(report.cross.phase,'credential_commit_pending');assert.equal(report.badExit.phase,'credential_commit_pending');assert.equal(report.good.ok,true);
});
