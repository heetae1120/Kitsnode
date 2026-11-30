import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createTemporaryCredentialPilot} from './member-temporary-credential-http.mjs';
import {temporaryCredentialSchema} from './member-temporary-credential-store.mjs';

const staff='https://staff.example', web='https://members.example';
const master='00000000-0000-4000-8000-000000000001', customer='00000000-0000-4000-8000-000000000002';
const email='customer@example.com', password='new good password 123';
function setup(t,overrides={}){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(temporaryCredentialSchema);
 const mail=[],changes=[],checks=[];
 let masterAllowed=true;
 const handle=createTemporaryCredentialPilot({enabled:true,db:{
  prepare(sql){const s=db.prepare(sql);return {bind(...args){return {
   first:async()=>s.get(...args),run:async()=>({meta:{changes:s.run(...args).changes}})
  };}};}
 },pepper:'1'.repeat(64),intranetOrigin:staff,memberOrigin:web,pilotMemberIds:[customer],
 resolveActor:async req=>req.headers.get('authorization')==='Bearer synthetic-staff-session'?master:null,
 authorizeMaster:async actor=>actor===master&&masterAllowed,
 eligibleMember:async subject=>({id:subject,verifiedEmail:email,protected:false}),
 sendCredential:async value=>{mail.push(value);return true;},
 changePassword:async value=>{changes.push(value);return true;},
 consumeBudget:async (req,op)=>{checks.push(op);return true;},...overrides});
 const send=(op,data,{origin=op==='issue'?staff:web,method='POST',signedIn=true,headers={}}={})=>handle(new Request("https://staff.example/test/"+op,{
  method,headers:{origin,'content-type':'application/json',...(op==='issue'&&signedIn?{authorization:'Bearer synthetic-staff-session'}:{}),...headers},
  body:method==='POST'?JSON.stringify(data):undefined
 }),op);
 return {send,mail,changes,checks,revoke:()=>{masterAllowed=false;}};
}

test('synthetic end to end: trusted recipient, no normal session, one new password update',async t=>{
 const {send,mail,changes}=setup(t);
 const issued=await send('issue',{memberId:customer,email:'not-the-member@example.com',actorId:customer});
 assert.equal(issued.status,200);assert.deepEqual(await issued.json(),{status:'sent'});
 assert.equal(mail[0].to,email);assert.equal(issued.headers.get('cache-control'),'private, no-store');
 const exchanged=await send('exchange',{email,code:mail[0].code});
 assert.equal(exchanged.headers.get('access-control-allow-origin'),web);
 const {status,ticket,...other}=await exchanged.json();
 assert.equal(status,'password_change_only');assert.match(ticket,/^[a-f0-9]{32}$/);assert.deepEqual(other,{});
 assert.equal((await send('exchange',{email,code:mail[0].code})).status,400);
 const both=await Promise.all([send('finish',{email,ticket,password}),send('finish',{email,ticket,password})]);
 assert.deepEqual(both.map(r=>r.status).sort(),[200,400]);
 assert.deepEqual(changes,[{memberId:customer,verifiedEmail:email,password}]);
});

test('requires authenticated current master and explicit pilot target; disabled by default',async t=>{
 const {send,mail,revoke}=setup(t);
 assert.equal((await createTemporaryCredentialPilot()(new Request(staff),'issue')).status,404);
 assert.equal((await send('issue',{memberId:customer,actorId:master},{signedIn:false})).status,403);
 assert.equal((await send('issue',{memberId:master})).status,403);
 assert.equal((await send('issue',{memberId:'00000000-0000-4000-8000-000000000003'})).status,403);
 revoke();assert.equal((await send('issue',{memberId:customer})).status,403);assert.equal(mail.length,0);
});

test('isolates origins; rejects GET, oversized bodies and over-budget requests',async t=>{
 const {send}=setup(t,{consumeBudget:async(_req,op)=>op!=='finish'});
 const preflight=await send('exchange',null,{method:'OPTIONS',headers:{'access-control-request-method':'POST'}});
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-credentials'),null);
 const denied=await send('exchange',{}, {origin:'https://else.example'});
 assert.equal(denied.status,404);assert.equal(denied.headers.get('access-control-allow-origin'),null);
 assert.equal((await send('exchange',{}, {method:'GET'})).status,405);
 assert.equal((await send('exchange',{x:'a'.repeat(2049)})).status,400);
 assert.equal((await send('finish',{})).status,429);
});

test('provider errors do not expose secrets or permit password mutation before sent mail',async t=>{
 const {send,changes}=setup(t,{sendCredential:async()=>{throw Error('secret provider payload');}});
 const failure=await send('issue',{memberId:customer});
 assert.equal(failure.status,503);
 assert.deepEqual(await failure.json(),{status:'unavailable'});
 assert.equal((await send('exchange',{email,code:'a'.repeat(32)})).status,400);
 assert.equal(changes.length,0);
});
