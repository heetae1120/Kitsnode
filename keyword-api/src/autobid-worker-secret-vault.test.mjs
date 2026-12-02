import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createWindowsWorkerSecretVault} from './autobid-worker-secret-vault.mjs';
const windows=process.platform==='win32',root=fileURLToPath(new URL('../../',import.meta.url));
const pwsh=process.env.KITS_PWSH_PATH||path.join(process.env.USERPROFILE||'','.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe');
const script=path.join(root,'scripts/worker-secret-vault-windows.ps1');
const databaseUrl='postgresql://kitsnode_autobid_worker:VAULT-FIXTURE-SECRET%21%40%23@127.0.0.1/never-contacted';
function ps(command,env={}){const result=spawnSync(pwsh,['-NoProfile','-NonInteractive','-Command',command],{env:{...process.env,...env},encoding:'utf8',windowsHide:true,timeout:15000});assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');assert.equal(result.stdout.includes('VAULT-FIXTURE-SECRET'),false);return result.stdout;}
async function setup(t){
 const temporary=await mkdtemp(path.join(os.tmpdir(),'kits-worker-vault-')),settings=path.join(temporary,'settings'),directory=path.join(settings,'worker-secrets');
 t.after(async()=>{assert.equal(path.dirname(temporary),os.tmpdir());assert.match(path.basename(temporary),/^kits-worker-vault-/);await rm(temporary,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
 ps("$ErrorActionPreference='Stop'; . $env:VAULT_SETUP_SCRIPT; Initialize-KitsnodeSettingsDirectory $env:VAULT_TEST_SETTINGS; Write-Output 'PASS'",{VAULT_SETUP_SCRIPT:path.join(root,'scripts/configure-admin-windows.ps1'),VAULT_TEST_SETTINGS:settings});
 return {directory,settings,temporary,vault:createWindowsWorkerSecretVault({directory,powershellPath:pwsh})};
}
const value=()=>({operationId:randomUUID(),roleName:'kitsnode_autobid_worker',databaseUrl});
const rejectsVault=operation=>assert.rejects(operation,error=>error.message==='worker_secret_vault_failed'&&error.code==='worker_secret_vault_failed'&&!JSON.stringify(error).includes('VAULT-FIXTURE-SECRET'));

test('actual Windows subprocess stages DPAPI before commit, finalizes atomically and replays exact active receipt',{skip:!windows,timeout:30000},async t=>{
 const {directory,vault}=await setup(t),input=value(),receipt=await vault.storeSecret(input);
 assert.equal((await stat(path.join(directory,'pending.clixml'))).isFile(),true);await assert.rejects(stat(path.join(directory,'active.clixml')));
 const encrypted=await readFile(path.join(directory,'pending.clixml'),'utf8');assert.equal(encrypted.includes('VAULT-FIXTURE-SECRET'),false);assert.equal(encrypted.includes('postgresql:'),false);
 ps("$ErrorActionPreference='Stop'; $r=Import-Clixml -LiteralPath (Join-Path $env:VAULT_TEST_DIRECTORY 'pending.clixml'); if($r.databaseUrl -isnot [Security.SecureString] -or [Net.NetworkCredential]::new('', $r.databaseUrl).Password -cne 'postgresql://kitsnode_autobid_worker:VAULT-FIXTURE-SECRET%21%40%23@127.0.0.1/never-contacted'){throw 'DPAPI mismatch'}; Write-Output 'PASS'",{VAULT_TEST_DIRECTORY:directory});
 assert.deepEqual(await receipt.commit(),{ok:true,phase:'active',operationId:input.operationId});await assert.rejects(stat(path.join(directory,'pending.clixml')));
 assert.equal(await readFile(path.join(directory,'active.clixml'),'utf8'),encrypted);assert.deepEqual(await receipt.commit(),{ok:true,phase:'active',operationId:input.operationId});
 await rejectsVault(receipt.rollback);await rejectsVault(()=>vault.storeSecret(value()));assert.equal(await readFile(path.join(directory,'active.clixml'),'utf8'),encrypted);
 assert.deepEqual((await readdir(directory)).sort(),['.vault.lock','active.clixml']);
});
test('pending state rejects duplicate/stale operation IDs and rollback requires the exact explicit operation',{skip:!windows,timeout:30000},async t=>{
 const {directory,vault}=await setup(t),input=value(),receipt=await vault.storeSecret(input),before=await readFile(path.join(directory,'pending.clixml'),'utf8');
 await rejectsVault(()=>vault.storeSecret(value()));
 const result=spawnSync(pwsh,['-NoProfile','-NonInteractive','-File',script,'-Directory',directory,'-Action','Rollback','-OperationId',randomUUID()],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.equal(result.status,1);assert.equal(result.stderr,'');assert.equal(JSON.parse(result.stdout).code,'worker_secret_vault_failed');assert.equal(await readFile(path.join(directory,'pending.clixml'),'utf8'),before);
 const lowercase=spawnSync(pwsh,['-NoProfile','-NonInteractive','-File',script,'-Directory',directory,'-Action','commit','-OperationId',input.operationId],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.equal(lowercase.status,1);assert.equal(await readFile(path.join(directory,'pending.clixml'),'utf8'),before);
 assert.deepEqual(await receipt.rollback(),{ok:true,phase:'rolled_back',operationId:input.operationId});await assert.rejects(stat(path.join(directory,'pending.clixml')));await rejectsVault(receipt.rollback);
});
test('failed finalization retains pending encrypted material and does not overwrite an active collision',{skip:!windows,timeout:30000},async t=>{
 const {directory,vault}=await setup(t),input=value(),receipt=await vault.storeSecret(input),before=await readFile(path.join(directory,'pending.clixml'),'utf8');
 ps("$ErrorActionPreference='Stop'; $p=Join-Path $env:VAULT_TEST_DIRECTORY 'pending.clixml'; $r=Import-Clixml -LiteralPath $p; $r.operationId=[Guid]::NewGuid().ToString(); $r | Export-Clixml -LiteralPath (Join-Path $env:VAULT_TEST_DIRECTORY 'active.clixml'); Write-Output 'PASS'",{VAULT_TEST_DIRECTORY:directory});
 const activeBefore=await readFile(path.join(directory,'active.clixml'),'utf8');await rejectsVault(receipt.commit);assert.equal(await readFile(path.join(directory,'pending.clixml'),'utf8'),before);assert.equal(await readFile(path.join(directory,'active.clixml'),'utf8'),activeBefore);
});
test('linked vault directories and stale encrypted temporary files fail closed',{skip:!windows,timeout:30000},async t=>{
 const {directory,vault,settings,temporary}=await setup(t);
 ps("$ErrorActionPreference='Stop'; New-Item -ItemType Directory -Path (Join-Path $env:VAULT_TEST_SETTINGS 'elsewhere') | Out-Null; New-Item -ItemType Junction -Path $env:VAULT_TEST_DIRECTORY -Target (Join-Path $env:VAULT_TEST_SETTINGS 'elsewhere') | Out-Null; Write-Output 'PASS'",{VAULT_TEST_SETTINGS:settings,VAULT_TEST_DIRECTORY:directory});
 await rejectsVault(()=>vault.storeSecret(value()));
 // Remove only the verified junction itself; do not recurse through its target.
 ps("$ErrorActionPreference='Stop'; $i=Get-Item -LiteralPath $env:VAULT_TEST_DIRECTORY -Force; if(-not ($i.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'not a junction'}; [IO.Directory]::Delete($env:VAULT_TEST_DIRECTORY); Write-Output 'PASS'",{VAULT_TEST_DIRECTORY:directory});
 const receipt=await vault.storeSecret(value());await receipt.rollback();
 ps("$ErrorActionPreference='Stop'; [IO.File]::WriteAllText((Join-Path $env:VAULT_TEST_DIRECTORY 'stage-orphan.tmp'),'ENCRYPTED-FIXTURE-PARTIAL'); Write-Output 'PASS'",{VAULT_TEST_DIRECTORY:directory});
 await rejectsVault(()=>vault.storeSecret(value()));assert.equal((await readFile(path.join(directory,'stage-orphan.tmp'),'utf8')),'ENCRYPTED-FIXTURE-PARTIAL');assert.equal(path.dirname(settings),temporary);
});
test('bridge sends plaintext only through stdin and hides raw failures without cleanup attempts',{skip:!windows},async()=>{
 const invocations=[];let mode='ok';
 const spawnProcess=(exe,args,options)=>{
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();child.kill=()=>{};let stdin='';child.stdin.on('data',chunk=>stdin+=chunk.toString());
  child.stdin.on('finish',()=>setImmediate(()=>{
   invocations.push({exe,args,options,stdin});const action=args[args.indexOf('-Action')+1],op=action==='Stage'?JSON.parse(stdin).operationId:args[args.indexOf('-OperationId')+1];
   child.stderr.end('VAULT-FIXTURE-SECRET RAW ERROR');
   child.stdout.end(mode==='ok'?JSON.stringify({ok:true,phase:action==='Stage'?'pending':action==='Commit'?'active':'rolled_back',operationId:op}):'VAULT-FIXTURE-SECRET BAD OUTPUT');child.emit('close',mode==='ok'?0:1);
  }));return child;
 };
 const vault=createWindowsWorkerSecretVault({directory:path.join(os.tmpdir(),'not-contacted-vault'),powershellPath:pwsh,spawnProcess}),input=value(),receipt=await vault.storeSecret(input);
 assert.equal(invocations.length,1);assert.equal(invocations[0].args.some(arg=>arg.includes('VAULT-FIXTURE-SECRET')),false);assert.equal(JSON.stringify(invocations[0].options.env).includes(databaseUrl),false);assert.equal(JSON.parse(invocations[0].stdin).databaseUrl,databaseUrl);
 mode='fail';await rejectsVault(receipt.commit);assert.equal(invocations.length,2);assert.equal(invocations[1].stdin,'');assert.equal(invocations[1].args.includes(input.operationId),true);assert.equal(invocations.some(item=>item.args.includes('Rollback')),false);
});

test('worker vault rejects runtime roles in metadata and URL instead of reusing the configuration credential',{skip:!windows,timeout:15000},async t=>{
 let spawned=0;const guarded=createWindowsWorkerSecretVault({directory:path.join(os.tmpdir(),'not-contacted-worker-role'),powershellPath:pwsh,spawnProcess:()=>{spawned++;throw Error('must not spawn');}});
 await rejectsVault(()=>guarded.storeSecret({...value(),roleName:'kitsnode_autobid_runtime'}));assert.equal(spawned,0);
 const {directory}=await setup(t),input={...value(),databaseUrl:databaseUrl.replace('kitsnode_autobid_worker','kitsnode_autobid_runtime')};
 const result=spawnSync(pwsh,['-NoProfile','-NonInteractive','-File',script,'-Directory',directory,'-Action','Stage'],{encoding:'utf8',windowsHide:true,timeout:10000,input:JSON.stringify(input)});
 assert.equal(result.status,1);assert.equal(result.stderr,'');assert.deepEqual(JSON.parse(result.stdout),{ok:false,phase:'failed',code:'worker_secret_vault_failed'});assert.equal(result.stdout.includes('VAULT-FIXTURE-SECRET'),false);
 await assert.rejects(stat(path.join(directory,'pending.clixml')));await assert.rejects(stat(path.join(directory,'active.clixml')));
});
