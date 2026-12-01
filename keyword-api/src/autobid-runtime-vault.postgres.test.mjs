import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {provisionAdminStandalone} from '../../scripts/provision-admin-standalone.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';
import {createWindowsRuntimeSecretVault} from './autobid-windows-secret-vault.mjs';

test('actual Windows DPAPI stage precedes PostgreSQL commit and active credential follows confirmed commit',{skip:process.platform!=='win32'||!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const directory=await mkdtemp(path.join(os.tmpdir(),'kits-runtime-db-vault-'));
 t.after(async()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-runtime-db-vault-/);await rm(directory,{recursive:true,force:true,maxRetries:3})});
 const powershellPath=process.env.KITS_PWSH_PATH||path.join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe');
 const initialized=spawnSync(powershellPath,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; . $env:KITS_RUNTIME_SETUP; Initialize-KitsnodeSettingsDirectory $env:KITS_RUNTIME_FIXTURE; Write-Output 'PASS'"],{windowsHide:true,encoding:'utf8',timeout:10000,env:{...process.env,KITS_RUNTIME_SETUP:path.resolve('scripts/configure-admin-windows.ps1'),KITS_RUNTIME_FIXTURE:directory}});
 assert.equal(initialized.status,0,initialized.stderr);assert.match(initialized.stdout,/PASS/);
 const actor=randomUUID();await pool.query('INSERT INTO auth.users(id) VALUES($1)',[actor]);
 assert.equal((await provisionAdminStandalone({pool,trustedAdminActorId:actor,apply:true})).ok,true);
 const vaultDirectory=path.join(directory,'runtime-secrets'),vault=createWindowsRuntimeSecretVault({directory:vaultDirectory,powershellPath});
 let staged=false;
 const result=await createRuntimeCredentials({pool,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:async input=>{
  const receipt=await vault.storeSecret(input);staged=true;
  assert.equal((await stat(path.join(vaultDirectory,'pending.clixml'))).isFile(),true);
  await assert.rejects(stat(path.join(vaultDirectory,'active.clixml')),error=>error.code==='ENOENT');
  assert.equal((await pool.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_runtime') AS present")).rows[0].present,false);
  return receipt;
 }});
 assert.equal(staged,true);assert.equal(result.phase,'created',JSON.stringify(result));assert.equal(result.ok,true);
 assert.equal((await pool.query("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_runtime') AS present")).rows[0].present,true);
 await assert.rejects(stat(path.join(vaultDirectory,'pending.clixml')),error=>error.code==='ENOENT');
 const active=await readFile(path.join(vaultDirectory,'active.clixml'),'utf8');assert.equal(active.includes('postgresql://'),false);
 const recovered=spawnSync(powershellPath,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$record=Import-Clixml -LiteralPath $env:KITS_RUNTIME_ACTIVE;if($record.databaseUrl -isnot [Security.SecureString] -or $record.operationId -cne $env:KITS_RUNTIME_OPERATION){throw 'invalid record'};$uri=[Uri]::new([Net.NetworkCredential]::new('', $record.databaseUrl).Password);if($uri.UserInfo.Split(':',2)[0] -cne 'kitsnode_autobid_runtime'){throw 'invalid role'};Write-Output 'PASS'"],{windowsHide:true,encoding:'utf8',timeout:10000,env:{...process.env,KITS_RUNTIME_ACTIVE:path.join(vaultDirectory,'active.clixml'),KITS_RUNTIME_OPERATION:result.operationId}});
 assert.equal(recovered.status,0,recovered.stderr);assert.match(recovered.stdout,/PASS/);assert.equal(recovered.stdout.includes('postgresql:'),false);
});
