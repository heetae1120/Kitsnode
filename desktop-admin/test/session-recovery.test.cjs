'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{EventEmitter}=require('node:events');
const {recoverSessionJournal}=require('../session-recovery.cjs'),{createRecoveryProof,runSessionRecovery}=require('../session-recovery-entry.cjs');
const {createSessionLifecycle}=require('../session-lifecycle.cjs'),{installSessionIpc}=require('../session-ipc.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',operationId='33333333-3333-4333-8333-333333333333';
test('known refresh recovery needs exact independent absence and preserves unknown or concurrent records',async()=>{for(const mode of ['known','absent_false','unknown','changed']){const f=fixture();f.replace({...f.pending,kind:'refresh',...(mode==='unknown'?{actorId:null,sessionId:null}:{})});let checked=0;const result=await recoverSessionJournal({journal:f.journal,trustedAdminActorId:actorId,resolve:true,operationId,proveAbsent:async input=>{checked++;assert.deepEqual(input,{actorId,sessionId});if(mode==='changed')f.replace({...f.pending,operationId:sessionId});return mode!=='absent_false';}});assert.equal(result.ok,mode==='known');assert.equal(f.clears,mode==='known'?1:0);assert.equal(checked,mode==='unknown'?0:1);}});
function fixture(){let pending={actorId,sessionId,operationId,kind:'login'},clears=0;return {journal:{read:()=>pending&&{...pending},clear:id=>{assert.equal(id,pending.operationId);clears++;pending=null}},replace:x=>pending=x,get pending(){return pending},get clears(){return clears}}}

test('explicit termination needs reviewed active record, then independent absence proof before clear',async()=>{
 for(const mode of ['inspect','review','login','refresh','failure','proof_failure','changed','success']){
  const f=fixture();f.replace({...f.pending,kind:mode==='login'?'login':mode==='refresh'?'refresh':'active'});let terminated=0,proofs=0;
  const result=await recoverSessionJournal({journal:f.journal,trustedAdminActorId:actorId,operationId:mode==='review'?sessionId:operationId,resolve:mode!=='inspect',terminatePrevious:true,terminateSession:async record=>{terminated++;assert.equal(record.sessionId,sessionId);if(mode==='changed')f.replace({...f.pending,operationId:sessionId});return mode!=='failure'},proveAbsent:async()=>{proofs++;return mode!=='proof_failure'}});
  assert.equal(result.ok,mode==='success');assert.equal(f.clears,mode==='success'?1:0);if(['inspect','review','login','refresh'].includes(mode))assert.equal(terminated,0);if(['failure','changed'].includes(mode))assert.equal(proofs,0);
 }
});

test('termination child alone receives owner credential and an exact reviewed operation',async()=>{
 let captured;const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{};
 const proof=createRecoveryProof({nodeExecutable:'C:\\Node\\node.exe',terminate:true,journalPath:'C:\\Data\\session-journal.json',env:{KITS_ADMIN_RECOVERY_DATABASE_URL:'PRIVATE-OWNER',KITS_AUTOBID_DATABASE_URL:'PRIVATE-RUNTIME'},spawnChild:(...args)=>{captured=args;return child}});
 const pending=proof({actorId,sessionId,operationId});assert.match(captured[1][0],/terminate-admin-recovery-session\.mjs$/);assert.deepEqual(captured[1].slice(1),[actorId,sessionId,operationId,'C:\\Data\\session-journal.json']);assert.equal(captured[2].env.KITS_AUTOBID_DATABASE_URL,'PRIVATE-OWNER');assert.equal(captured[2].env.KITS_ADMIN_RECOVERY_DATABASE_URL,undefined);
 assert.equal(captured[2].env.KITS_ADMIN_RECOVERY_RUNTIME_DATABASE_URL,'PRIVATE-RUNTIME');child.stdout.emit('data',Buffer.from(JSON.stringify({absent:true,actorId,sessionId})));child.emit('close',0);assert.equal(await pending,true);
});
test('known session recovery requires independent exact proof, explicit operation review, and unchanged journal',async()=>{
 const f=fixture(),input={journal:f.journal,trustedAdminActorId:actorId};let calls=0;const proveAbsent=async v=>{assert.deepEqual(v,{actorId,sessionId});calls++;return true};
 assert.deepEqual(await recoverSessionJournal({...input,proveAbsent}),{ok:true,phase:'ready_to_resolve',operationId});assert.equal(f.clears,0);
 assert.equal((await recoverSessionJournal({...input,proveAbsent,resolve:true,operationId:sessionId})).phase,'review_mismatch');assert.equal(calls,1);
 assert.deepEqual(await recoverSessionJournal({...input,proveAbsent,resolve:true,operationId}),{ok:true,phase:'resolved'});assert.equal(f.clears,1);
});
test('unknown issuance, wrong administrator, false/failed proof, and concurrent journal replacement remain blocked',async()=>{
 for(const mode of ['unknown','wrong','false','throw','changed']){const f=fixture();if(mode==='unknown')f.replace({...f.pending,actorId:null,sessionId:null});const value=await recoverSessionJournal({journal:f.journal,trustedAdminActorId:mode==='wrong'?sessionId:actorId,operationId,resolve:true,proveAbsent:async()=>{if(mode==='throw')throw Error('PRIVATE');if(mode==='changed')f.replace({...f.pending,operationId:sessionId});return mode!=='false'}});assert.equal(value.ok,false);assert.equal(f.clears,0);assert.equal(JSON.stringify(value).includes('PRIVATE'),false)}
});
test('proof child uses fixed script and matching bounded identity; credentials and provider errors cannot escape',async()=>{
 let captured;const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{};
 const proof=createRecoveryProof({nodeExecutable:'C:\\Node\\node.exe',env:{KITS_NAVER_OPERATOR_SECRET_KEY:'PRIVATE',KITS_AUTOBID_ENABLED:'true',KITS_AUTOBID_DATABASE_URL:'postgresql:PRIVATE',NODE_OPTIONS:'PRIVATE',KITS_ADMIN_ACTOR_ID:actorId},spawnChild:(...args)=>{captured=args;return child}});
 const pending=proof({actorId,sessionId});assert.match(captured[1][0],/confirm-admin-session-absent\.mjs$/);assert.deepEqual(captured[1].slice(1),[actorId,sessionId]);assert.equal(captured[2].env.KITS_NAVER_OPERATOR_SECRET_KEY,undefined);assert.equal(captured[2].env.NODE_OPTIONS,undefined);assert.equal(captured[2].env.KITS_AUTOBID_ENABLED,undefined);assert.equal(captured[2].windowsHide,true);
 child.stdout.emit('data',Buffer.from(JSON.stringify({absent:true,actorId,sessionId})));child.emit('close',0);assert.equal(await pending,true);
});
test('recovery entry does not read or clear journal when ordinary Electron single-instance lease is held',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kits-auth-recover-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const filename=path.join(dir,'client.json');fs.writeFileSync(filename,JSON.stringify({serverOrigin:'https://api.example.invalid',requestOrigin:'https://desktop.example.invalid',supabaseOrigin:'https://example.supabase.co',trustedProjectRef:'example',publishableKey:'sb_publishable_abcdefghij',trustedAdminActorId:actorId}));let paths=0,exit;
 const app={requestSingleInstanceLock:()=>false,releaseSingleInstanceLock:()=>{throw Error('not owned')},getPath:()=>{paths++;return dir},exit:code=>exit=code},out=[];
 assert.deepEqual(await runSessionRecovery({app,env:{KITS_ADMIN_CONFIG:filename,KITS_ADMIN_SESSION_RECOVERY:'resolve'},write:x=>out.push(x)}),{ok:false,phase:'application_running'});assert.equal(paths,0);assert.equal(exit,1);assert.equal(out.length,1);
});
test('session recovery IPC is sender-bound and reports uncertainty without clearing a journal or returning credentials',async()=>{
 const f=fixture(),handlers=new Map(),frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false},event={sender:webContents,senderFrame:frame};let signins=0;
 const lifecycle=createSessionLifecycle({enabled:true,journal:{...f.journal,begin(){throw Error('must not issue')},identify(){throw Error('must not identify')}},provider:{signIn:async()=>signins++,renew:async()=>null,revoke:async()=>false},now:()=>100});
 const dispose=installSessionIpc({enabled:true,ipcMain:{handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)},webContents,lifecycle});const read=handlers.get('session:recovery');
 assert.deepEqual(await read({...event,sender:{}}),{status:'unavailable'});assert.deepEqual(await read(event,{clear:true}),{status:'unavailable'});assert.deepEqual(await read(event),{status:'recovery_required',reason:'session_confirmation_required'});assert.equal(f.clears,0);assert.equal(signins,0);assert.equal(handlers.has('session:resolveRevocation'),false);dispose();assert.equal(handlers.size,0);
});

test('recovery polling reconciles only an independently absent unchanged known journal without issuing credentials',async()=>{
 for(const mode of ['absent','live','unknown','changed','error']){
  const f=fixture();if(mode==='unknown')f.replace({...f.pending,actorId:null,sessionId:null});let checks=0,signins=0;
  const lifecycle=createSessionLifecycle({enabled:true,journal:{...f.journal,begin(){throw Error()},identify(){throw Error()}},confirmJournalRevoked:async input=>{checks++;assert.equal(input.sessionId,sessionId);if(mode==='error')throw Error('PRIVATE');if(mode==='changed')f.replace({...f.pending,operationId:sessionId});return mode!=='live';},provider:{signIn:async()=>signins++,renew:async()=>null,revoke:async()=>false},now:()=>100});
  const handlers=new Map(),frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false};
  const dispose=installSessionIpc({enabled:true,ipcMain:{handle:(n,fn)=>handlers.set(n,fn),removeHandler:n=>handlers.delete(n)},webContents,lifecycle});
  const read=handlers.get('session:recovery');assert.equal((await read({sender:webContents,senderFrame:frame})).status,mode==='absent'?'not_required':'recovery_required');
  assert.equal(f.clears,mode==='absent'?1:0);assert.equal(checks,mode==='unknown'?0:1);assert.equal(signins,0);dispose();
 }
});

test('packaged exact recovery preserves a second live session and clears only after independent proof',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-packaged-recovery-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const scripts=path.join(directory,'app','scripts');
 const nodeExecutable=path.join(directory,'runtime','node','node.exe');
 const userData=path.join(directory,'user-data');
 const journal=path.join(userData,'auth-state','session-journal.json');
 for(const folder of [scripts,path.dirname(nodeExecutable),path.dirname(journal)])fs.mkdirSync(folder,{recursive:true});
 fs.copyFileSync(process.execPath,nodeExecutable);
 const otherSession='44444444-4444-4444-8444-444444444444';
 const stateFile=path.join(scripts,'state.json');
 fs.writeFileSync(stateFile,JSON.stringify([sessionId,otherSession]));
 const fixtureModule=`
import fs from 'node:fs';
const [actorId,sessionId,operationId,journalPath]=process.argv.slice(2);
const file=new URL('./state.json',import.meta.url);
const sessions=JSON.parse(fs.readFileSync(file));
if(operationId){
 const {pending}=JSON.parse(fs.readFileSync(journalPath));
 if(pending.kind!=='active'||pending.actorId!==actorId||pending.sessionId!==sessionId||pending.operationId!==operationId||process.env.KITS_AUTOBID_DATABASE_URL!=='fixture-owner'||process.env.KITS_ADMIN_RECOVERY_RUNTIME_DATABASE_URL!=='fixture-runtime'||!sessions.includes(sessionId))process.exit(2);
 fs.writeFileSync(file,JSON.stringify(sessions.filter(id=>id!==sessionId)));
}else if(process.env.KITS_AUTOBID_DATABASE_URL!=='fixture-runtime'||process.env.KITS_ADMIN_RECOVERY_DATABASE_URL){process.exit(2);}
const absent=!JSON.parse(fs.readFileSync(file)).includes(sessionId);
console.log(JSON.stringify({absent,actorId,sessionId}));
process.exitCode=absent?0:1;
`;
 for(const name of ['confirm-admin-session-absent.mjs','terminate-admin-recovery-session.mjs'])fs.writeFileSync(path.join(scripts,name),fixtureModule);
 const config=path.join(directory,'client.json');
 fs.writeFileSync(config,JSON.stringify({serverOrigin:'https://api.example.invalid',requestOrigin:'https://desktop.example.invalid',supabaseOrigin:'https://example.supabase.co',trustedProjectRef:'example',publishableKey:'sb_publishable_abcdefghij',trustedAdminActorId:actorId}));
 fs.writeFileSync(journal,JSON.stringify({version:1,pending:{actorId,sessionId,operationId,kind:'active'}}));
 let held=false;
 const app={isPackaged:true,requestSingleInstanceLock:()=>{assert.equal(held,false);held=true;return true},releaseSingleInstanceLock:()=>{held=false},getPath:()=>userData,exit:()=>{}};
 const env={...process.env,KITS_ADMIN_CONFIG:config,KITS_ADMIN_RECOVERY_NODE:nodeExecutable,KITS_AUTOBID_DATABASE_URL:'fixture-runtime'};
 const call=extra=>runSessionRecovery({app,env:{...env,...extra},write:()=>{}});
 assert.deepEqual(await call({KITS_ADMIN_SESSION_RECOVERY:'inspect'}),{ok:false,phase:'session_not_confirmed',operationId});
 assert.deepEqual(await call({KITS_ADMIN_SESSION_RECOVERY:'terminate',KITS_ADMIN_RECOVERY_OPERATION_ID:operationId,KITS_ADMIN_RECOVERY_DATABASE_URL:'fixture-owner'}),{ok:true,phase:'resolved'});
 assert.deepEqual(JSON.parse(fs.readFileSync(stateFile)),[otherSession]);
 assert.equal(JSON.parse(fs.readFileSync(journal)).pending,null);
});
