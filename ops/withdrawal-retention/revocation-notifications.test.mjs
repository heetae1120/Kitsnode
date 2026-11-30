import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createRevocationNotices,createRevocationOutbox} from './revocation-notifications.mjs';
const id='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
function setup(t,e){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(readFileSync(new URL('./revocation-notifications.sql',import.meta.url),'utf8'));
 const outbox=createRevocationOutbox({prepare(sql){const q=db.prepare(sql);return{bind(...a){return{run:async()=>({meta:{changes:q.run(...a).changes}}),first:async()=>q.get(...a)}}};}});
 const calls=[];
 const svc=createRevocationNotices({outbox,verifyEvent:async key=>key===id?{caseId:id,observedAt:100,...e}:null,now:()=>300,
 publishIntranet:async x=>{calls.push(['intranet',x]);return 'accepted';},sendMail:async x=>{calls.push(['email',x]);if(e.timeout)throw Error('uncertain');return 'accepted';}});
 return {outbox,svc,calls};
}
test('confirmed exact grant emits one report and one mail without exposing advertiser data',async t=>{
 const {svc,calls}=setup(t,{stage:'revocation_confirmed',exactGrantVerified:true,collectionStopped:true,token:'SECRET',account:'original'});
 const keys=await svc.enqueue(id);assert.equal(keys.length,2);
 assert.deepEqual(await svc.enqueue(id),keys);
 await Promise.all([...keys,...keys].map(x=>svc.deliver(x)));
 assert.deepEqual(calls.map(x=>x[0]).sort(),['email','intranet']);
 assert.doesNotMatch(JSON.stringify(calls),/SECRET|original|slack/i);
 assert.equal(calls.find(x=>x[0]==='intranet')[1].team,'sera');
});
test('ambiguous errors do not announce confirmed loss; only report that review is needed',async t=>{
 const {svc,calls}=setup(t,{stage:'review_required'});
 assert.deepEqual(await svc.enqueue(other),[]);
 const keys=await svc.enqueue(id);await Promise.all(keys.map(x=>svc.deliver(x)));
 assert.deepEqual(calls.map(x=>x[0]),['intranet']);
 assert.match(calls[0][1].title,/확인 필요/);
});
test('unverified loss or cleanup never sends',async t=>{
 for(const stage of ['revocation_confirmed','cleanup_complete']){
  const {svc,calls}=setup(t,{stage,collectionStopped:true});
  assert.deepEqual(await svc.enqueue(id),[]);assert.equal(calls.length,0);
 }
});
test('an uncertain mail response does not resend or block the team report',async t=>{
 const {svc,calls,outbox}=setup(t,{stage:'revocation_confirmed',exactGrantVerified:true,collectionStopped:true,timeout:true});
 const [report,email]=await svc.enqueue(id);
 assert.equal(await svc.deliver(email),'uncertain');
 assert.equal(await svc.deliver(email),'not_pending');
 assert.equal(await svc.deliver(report),'sent');
 assert.equal((await outbox.get(email)).state,'uncertain');
 assert.equal(calls.length,2);
});
