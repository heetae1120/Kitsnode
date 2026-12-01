'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),fs=require('node:fs'),{pathToFileURL}=require('node:url'),{spawnSync}=require('node:child_process');
const entry=path.resolve(__dirname,'../../scripts/check-admin-readiness.mjs');
const modulePromise=import(pathToFileURL(entry).href);
const env={KITS_ADMIN_READINESS_ENABLED:'read_only',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture:DO-NOT-LOG@127.0.0.1/fixture?options=unsafe&application_name=unsafe',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:'11111111-1111-4111-8111-111111111111'};
const ids=['database_read_only','schema_contract','server_role_isolated','server_privileges','administrator_active','execution_disabled'];
test('readiness import and disabled call never create a connection',async()=>{
 const {checkAdminReadiness}=await modulePromise;let called=false;
 assert.deepEqual(await checkAdminReadiness({env:{},createPool:()=>{called=true;throw Error('forbidden')}}),{ready:false,checks:[],code:'readiness_disabled'});assert.equal(called,false);
 const run=spawnSync(process.execPath,[entry],{env:{...process.env,KITS_ADMIN_READINESS_ENABLED:''},encoding:'utf8',windowsHide:true});assert.equal(run.status,1);assert.deepEqual(JSON.parse(run.stdout),{ready:false,checks:[],code:'readiness_disabled'});
});
test('readiness runner fixes session defaults, calls injected probe and closes pool',async()=>{
 const {checkAdminReadiness}=await modulePromise;let options,ended=0,seen;
 const pool={end:async()=>{ended++}};
 const result=await checkAdminReadiness({env,createPool:value=>{options=value;return pool},inspect:async value=>{seen=value;return {ready:true,checks:ids.map(id=>({id,ok:true,unsafe:'DO-NOT-LOG'})),unsafe:'DO-NOT-LOG'}}});
 assert.equal(result.ready,true);assert.equal(ended,1);assert.deepEqual(seen,{pool,trustedAdminActorId:env.KITS_ADMIN_ACTOR_ID});
 const uri=new URL(options.connectionString);assert.equal(uri.searchParams.has('options'),false);assert.equal(uri.searchParams.has('application_name'),false);assert.equal(options.options,'-c default_transaction_read_only=on');assert.equal(options.application_name,'kitsnode_admin_readiness');assert.equal(options.max,1);assert.equal(options.connectionTimeoutMillis,5000);assert.equal(JSON.stringify(result).includes('DO-NOT-LOG'),false);
});
test('remote inspection requires verified TLS before pool construction',async()=>{
 const {checkAdminReadiness}=await modulePromise;let options;
 const remote={...env,KITS_AUTOBID_DATABASE_URL:'postgresql://fixture:DO-NOT-LOG@db.example.test/fixture'};
 await checkAdminReadiness({env:remote,createPool:value=>{options=value;return {end:async()=>{}}},inspect:async()=>({ready:false,checks:[]})});assert.equal(new URL(options.connectionString).searchParams.has('sslmode'),false);assert.equal(options.ssl.rejectUnauthorized,true);
 let created=false;const invalid=await checkAdminReadiness({env:{...remote,KITS_AUTOBID_DATABASE_URL:remote.KITS_AUTOBID_DATABASE_URL+'?sslmode=disable'},createPool:()=>{created=true}});assert.equal(created,false);assert.equal(invalid.ready,false);
});
test('failed or incomplete checks stay blocked; errors never expose messages, URLs or arbitrary fields',async()=>{
 const {checkAdminReadiness}=await modulePromise;
 for(const code of ['28P01','ENOTFOUND','CERT_HAS_EXPIRED','XX000']){let ended=false;const result=await checkAdminReadiness({env,createPool:()=>({end:async()=>{ended=true}}),inspect:async()=>{throw Object.assign(Error('DO-NOT-LOG postgresql://secret'),{code})}});assert.equal(result.ready,false);assert.equal(ended,true);assert.equal(JSON.stringify(result).includes('DO-NOT-LOG'),false);assert.equal(JSON.stringify(result).includes('postgresql:'),false)}
 const result=await checkAdminReadiness({env,createPool:()=>({end:async()=>{}}),inspect:async()=>({ready:true,checks:ids.slice(1).map(id=>({id,ok:true}))})});assert.equal(result.ready,false);assert.equal(result.checks[0].ok,false);
});
test('only fixed sanitized probe failure codes survive the CLI report',async()=>{
 const {checkAdminReadiness}=await modulePromise;
 for(const code of ['invalid_configuration','database_authentication_failed','database_dns_failed','database_connection_failed','database_tls_failed','readiness_check_failed','DO-NOT-LOG postgresql://secret']){
  const result=await checkAdminReadiness({env,createPool:()=>({end:async()=>{}}),inspect:async()=>({ready:false,checks:[],code,detail:'DO-NOT-LOG'})});
  assert.equal(result.code,code.startsWith('DO-NOT-LOG')?'readiness_not_ready':code);assert.equal(result.ready,false);assert.equal(JSON.stringify(result).includes('DO-NOT-LOG'),false);
 }
});
test('Windows wrapper help and invalid local settings fail safely without network',{skip:process.platform!=='win32'},()=>{
 const pwsh=process.env.KITS_PWSH_PATH||'pwsh.exe',script=path.resolve(__dirname,'../../scripts/check-admin-readiness-windows.ps1');
 const help=spawnSync(pwsh,['-NoProfile','-NonInteractive','-File',script,'-Help'],{encoding:'utf8',windowsHide:true});assert.equal(help.status,0,help.stderr);assert.match(help.stdout,/Read-only DB checks only/);
 const result=spawnSync(pwsh,['-NoProfile','-NonInteractive','-File',script,'-SettingsDirectory',path.join(os.tmpdir(),'DO-NOT-LOG-missing-readiness-directory')],{encoding:'utf8',windowsHide:true});assert.equal(result.status,1);assert.match(result.stdout,/No secret values are displayed/);assert.equal((result.stdout+result.stderr).includes('DO-NOT-LOG'),false);assert.equal(result.stderr,'');
});
test('Windows wrapper relays sanitized child JSON through redirected streams without any network',{skip:process.platform!=='win32',timeout:30000},t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-readiness-launcher-'));
 t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-readiness-launcher-/);fs.rmSync(directory,{recursive:true,force:true})});
 const command=`$ErrorActionPreference='Stop'; $directory=$env:KITS_READINESS_TEST_DIRECTORY; [pscustomobject]@{port=8790;publicOrigin='https://127.0.0.1:8790';requestOrigin='https://kitsnode-admin.local';projectRef='example';publishableKey='sb_publishable_abcdefghij';administratorId='INVALID-ADMIN-DO-NOT-LOG'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $directory 'admin-server.json'); [pscustomobject]@{databaseUrl=(ConvertTo-SecureString 'postgresql://fixture:DO-NOT-LOG@invalid.test/never-contacted' -AsPlainText -Force)} | Export-Clixml -LiteralPath (Join-Path $directory 'server-secrets.clixml'); & $env:KITS_READINESS_TEST_SCRIPT -SettingsDirectory $directory`;
 const result=spawnSync(process.env.KITS_PWSH_PATH||'pwsh.exe',['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:25000,env:{...process.env,KITS_READINESS_TEST_DIRECTORY:directory,KITS_READINESS_TEST_SCRIPT:path.resolve(__dirname,'../../scripts/check-admin-readiness-windows.ps1')}});
 assert.equal(result.status,1,result.stderr);assert.equal(result.stderr,'');assert.equal((result.stdout+result.stderr).includes('DO-NOT-LOG'),false);const jsonLines=result.stdout.split(/\r?\n/).filter(line=>line.startsWith('{'));assert.equal(jsonLines.length,1,result.stdout);const report=JSON.parse(jsonLines[0]);assert.equal(report.ready,false);assert.equal(report.code,'readiness_check_failed');assert.equal(report.checks.length,6,'expected the child report, not a wrapper catch report');assert.deepEqual(report.checks.map(check=>check.id),ids);
});
