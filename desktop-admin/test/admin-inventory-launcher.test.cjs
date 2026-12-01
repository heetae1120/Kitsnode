'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),fs=require('node:fs'),{pathToFileURL}=require('node:url'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),entry=path.join(root,'scripts/check-admin-readiness.mjs');
const env={KITS_ADMIN_READINESS_ENABLED:'read_only',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture:DO-NOT-LOG@127.0.0.1/fixture',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:'11111111-1111-4111-8111-111111111111'};
test('metadata inventory requires explicit flag and CLI output strips arbitrary provider data',async()=>{
 const {checkAdminReadiness}=await import(pathToFileURL(entry).href);let calls=0,ended=0;
 const options={env,createPool:()=>({end:async()=>{ended++}}),inspect:async()=>({ready:false,checks:[]}),inventoryInspect:async()=>{calls++;return {ok:true,readOnly:true,unsafe:'DO-NOT-LOG',schemas:[{name:'auth',present:true,usage:true,unsafe:'DO-NOT-LOG'},{name:'DO-NOT-LOG',present:true}]}}};
 const ordinary=await checkAdminReadiness(options);assert.equal(calls,0);assert.equal(Object.hasOwn(ordinary,'inventory'),false);
 const inventory=await checkAdminReadiness({...options,env:{...env,KITS_ADMIN_READINESS_INVENTORY:'metadata'}});
 assert.equal(calls,1);assert.equal(ended,2);assert.equal(inventory.inventory.ok,true);assert.equal(inventory.inventory.schemas[0].present,true);assert.equal(JSON.stringify(inventory).includes('DO-NOT-LOG'),false);
});
test('Windows inventory mode returns exactly the Node fixed contract and strips child error streams',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-inventory-launcher-'));
 t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-inventory-launcher-/);fs.rmSync(directory,{recursive:true,force:true});});
 const command=`$ErrorActionPreference='Stop'; $directory=$env:KITS_INVENTORY_TEST_DIRECTORY; [pscustomobject]@{port=8790;publicOrigin='https://127.0.0.1:8790';requestOrigin='https://kitsnode-admin.local';projectRef='example';publishableKey='sb_publishable_abcdefghij';administratorId='INVALID-ADMIN-DO-NOT-LOG'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $directory 'admin-server.json'); [pscustomobject]@{databaseUrl=(ConvertTo-SecureString 'postgresql://fixture:DO-NOT-LOG@invalid.test/never-contacted' -AsPlainText -Force)} | Export-Clixml -LiteralPath (Join-Path $directory 'server-secrets.clixml'); & $env:KITS_INVENTORY_TEST_SCRIPT -SettingsDirectory $directory -Inventory`;
 const result=spawnSync(process.env.KITS_PWSH_PATH||'pwsh.exe',['-NoProfile','-NonInteractive','-Command',command],{env:{...process.env,KITS_INVENTORY_TEST_DIRECTORY:directory,KITS_INVENTORY_TEST_SCRIPT:path.join(root,'scripts/check-admin-readiness-windows.ps1')},encoding:'utf8',windowsHide:true,timeout:25000});
 assert.equal(result.status,1);assert.equal(result.stderr,'');assert.equal((result.stdout+result.stderr).includes('DO-NOT-LOG'),false);
 const report=JSON.parse(result.stdout.split(/\r?\n/).find(line=>line.startsWith('{')));
 const {adminInventoryContract}=await import(pathToFileURL(path.join(root,'keyword-api/src/autobid-admin-inventory.mjs')).href);
 assert.equal(report.ready,false);assert.equal(report.inventory.ok,false);
 for(const [section,names]of Object.entries(adminInventoryContract))assert.deepEqual(report.inventory[section].map(row=>row.name),names);
});
