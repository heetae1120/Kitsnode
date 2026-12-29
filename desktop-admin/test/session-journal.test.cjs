'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createFileSessionJournal}=require('../session-journal.cjs');
const {createSessionLifecycle}=require('../session-lifecycle.cjs');
const {spawnSync}=require('node:child_process');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222';
const session={actorId,sessionId,token:'SECRET-ACCESS-TOKEN',expiresAtMs:5000};
function fixture(t){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-session-journal-'));let held=false;const acquireLease=()=>{if(held)return null;held=true;return ()=>{held=false}};const open=()=>createFileSessionJournal({directory,acquireLease});t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return {directory,open};}
const provider=()=>({signIn:async()=>({...session}),renew:async()=>({...session,token:'SECRET-REFRESHED-TOKEN'}),revoke:async()=>true});

test('journal requires an exclusive caller lease and persists only exact nonsecret records',t=>{
 const f=fixture(t);assert.throws(()=>createFileSessionJournal({directory:f.directory}),/invalid_configuration/);
 const journal=f.open();assert.throws(f.open,/journal_locked/);assert.equal(journal.read(),null);
 const operationId=journal.begin({kind:'login',actorId:null,sessionId:null});journal.identify(operationId,{actorId,sessionId});
 assert.deepEqual(journal.read(),{operationId,kind:'active',actorId,sessionId});
 assert.throws(()=>journal.identify(operationId,{actorId,sessionId,token:'secret'}),/journal_unavailable/);
 const data=fs.readFileSync(path.join(f.directory,'session-journal.json'),'utf8');assert.equal(data.includes('token'),false);assert.equal(data.includes('password'),false);
 journal.close();const restarted=f.open();assert.equal(restarted.read().operationId,operationId);restarted.close();
});

test('crash marker blocks restarted login until exact independent confirmation',async t=>{
 const f=fixture(t),journal=f.open();let signIns=0,confirmed=false,seen;
 const first=createSessionLifecycle({enabled:true,journal,provider:{...provider(),signIn:async()=>{signIns++;assert.equal(journal.read().kind,'login');return session}},now:()=>100});
 assert.equal((await first.login()).status,'authenticated');assert.equal(journal.read().sessionId,sessionId);
 journal.close(); // Simulated process termination: no logout or clearing.
 const recovered=f.open(),second=createSessionLifecycle({enabled:true,journal:recovered,provider:{...provider(),signIn:async()=>{signIns++;return session}},now:()=>100,confirmJournalRevoked:async record=>{seen=record;return confirmed}});
 assert.deepEqual(await second.login(),{status:'unavailable'});assert.equal(signIns,1);
 assert.deepEqual(await second.resolveRevocation(),{status:'unavailable'});assert.equal(recovered.read().sessionId,sessionId);
 confirmed=true;assert.deepEqual(await second.resolveRevocation(),{status:'resolved'});assert.equal(seen.sessionId,sessionId);assert.equal('token' in seen,false);assert.equal(recovered.read(),null);
 assert.equal((await second.login()).status,'authenticated');assert.deepEqual(await second.logout(),{status:'signed_out',revocation:'confirmed'});assert.equal(recovered.read(),null);recovered.close();
});

test('unknown issuance survives restart without guessing or blanket session revocation',async t=>{
 const f=fixture(t),journal=f.open();let revokes=0;
 const lifecycle=createSessionLifecycle({enabled:true,journal,provider:{...provider(),signIn:async()=>{assert.equal(journal.read().actorId,null);throw Error('lost auth response')},revoke:async()=>{revokes++;return true}},now:()=>100});
 assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.equal(journal.read().sessionId,null);journal.close();
 const recovered=f.open(),next=createSessionLifecycle({enabled:true,journal:recovered,provider:provider(),now:()=>100});
 assert.deepEqual(await next.login(),{status:'unavailable'});assert.deepEqual(await next.resolveRevocation(),{status:'unavailable'});assert.equal(revokes,0);assert.equal(recovered.read().kind,'login');recovered.close();
});

test('refresh marker is flushed before issuance and confirmed logout clears it',async t=>{
 const f=fixture(t),journal=f.open();let loginOperation;
 const lifecycle=createSessionLifecycle({enabled:true,journal,provider:{...provider(),renew:async()=>{const record=journal.read();assert.equal(record.kind,'refresh');assert.equal(record.sessionId,sessionId);assert.notEqual(record.operationId,loginOperation);return {...session,token:'SECRET-REFRESHED-TOKEN'}}},now:()=>100});
 await lifecycle.login();loginOperation=journal.read().operationId;assert.equal((await lifecycle.refresh()).status,'authenticated');
 assert.equal(fs.readFileSync(path.join(f.directory,'session-journal.json'),'utf8').includes('SECRET'),false);
 assert.deepEqual(await lifecycle.shutdown(),{status:'signed_out',revocation:'confirmed'});assert.equal(journal.read(),null);journal.close();
});

test('explicit no-issuance rejection clears marker, failed revocation retains it',async t=>{
 const f=fixture(t),journal=f.open();let reject=true;
 const lifecycle=createSessionLifecycle({enabled:true,journal,provider:{...provider(),signIn:async()=>reject?{status:'rejected'}:session,revoke:async()=>false},now:()=>100});
 assert.deepEqual(await lifecycle.login(),{status:'rejected'});assert.equal(journal.read(),null);reject=false;await lifecycle.login();
 assert.deepEqual(await lifecycle.logout(),{status:'signed_out',revocation:'unconfirmed'});assert.equal(journal.read().sessionId,sessionId);journal.close();
});

test('malformed or oversized disk state fails closed and releases caller lease',t=>{
 const f=fixture(t);for(const text of ['not json','x'.repeat(1025),JSON.stringify({version:1,pending:{token:'secret'}})]){
  fs.writeFileSync(path.join(f.directory,'session-journal.json'),text);assert.throws(f.open,/journal_unavailable/);
 }
 fs.writeFileSync(path.join(f.directory,'session-journal.json'),JSON.stringify({version:1,pending:null}));const journal=f.open();journal.close();
});

test('storage write failure blocks issuance and cannot erase unresolved state',async t=>{
 const f=fixture(t),journal=f.open();let signIns=0;const filename=path.join(f.directory,'session-journal.json');fs.unlinkSync(filename);fs.mkdirSync(filename);
 const lifecycle=createSessionLifecycle({enabled:true,journal,provider:{...provider(),signIn:async()=>{signIns++;return session}},now:()=>100});
 assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.equal(signIns,0);assert.throws(()=>journal.read(),/journal_unavailable/);journal.close();
});

test('failed in-memory provider reconciliation cannot clear a journal early',async t=>{
 const f=fixture(t),journal=f.open();let proof=false;
 const lifecycle=createSessionLifecycle({enabled:true,journal,provider:{...provider(),signIn:async()=>{throw Error('unknown')},confirmRevocation:async()=>proof},confirmJournalRevoked:async()=>true,now:()=>100});
 await lifecycle.login();assert.deepEqual(await lifecycle.resolveRevocation(),{status:'unavailable'});assert.notEqual(journal.read(),null);
 proof=true;assert.deepEqual(await lifecycle.resolveRevocation(),{status:'resolved'});assert.equal(journal.read(),null);journal.close();
});

test('abrupt child process exit leaves the flushed issuance marker blocking a new lifecycle',async t=>{
 const f=fixture(t),modulePath=path.join(__dirname,'..','session-journal.cjs');
 const script="const {createFileSessionJournal}=require(process.argv[1]);const journal=createFileSessionJournal({directory:process.argv[2],acquireLease:()=>()=>{}});journal.begin({kind:'login',actorId:null,sessionId:null});process.exit(23);";
 const result=spawnSync(process.execPath,['-e',script,modulePath,f.directory],{encoding:'utf8'});assert.equal(result.status,23);assert.equal(result.stderr,'');
 const journal=f.open();let signIns=0;const lifecycle=createSessionLifecycle({enabled:true,journal,provider:{...provider(),signIn:async()=>{signIns++;return session}},now:()=>100});
 assert.equal(journal.read().kind,'login');assert.deepEqual(await lifecycle.login(),{status:'unavailable'});assert.equal(signIns,0);journal.close();
});

test('shutdown reconciles one active session after an unconfirmed logout only with exact absence proof',async t=>{
 for(const absent of [true,false]){
  const f=fixture(t),journal=f.open();
  let checked=0;
  const lifecycle=createSessionLifecycle({
   enabled:true,journal,now:()=>100,
   provider:{...provider(),revoke:async()=>false},
   confirmJournalRevoked:async record=>{
    checked++;
    assert.deepEqual(record,journal.read());
    assert.equal(record.kind,'active');
    return absent;
   }
  });
  assert.equal((await lifecycle.login()).status,'authenticated');
  const record=journal.read();
  assert.deepEqual(await lifecycle.shutdown(),{status:'signed_out',revocation:absent?'confirmed':'unconfirmed'});
  assert.equal(checked,1);
  assert.deepEqual(journal.read(),absent?null:record);
  journal.close();
 }
});