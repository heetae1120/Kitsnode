import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdvertiserMembershipService} from './membership.mjs';
import {createMembershipHttp} from './membership-http.mjs';
const user='11111111-1111-4111-8111-111111111111', company='22222222-2222-4222-8222-222222222222', other='33333333-3333-4333-8333-333333333333';
function setup(handler,authUser={id:user,email:'staff@example.com',email_confirmed_at:'2026-01-01T00:00:00Z',aud:'authenticated'}) {
  const calls=[];
  const db={async query(sql,args=[]){calls.push({sql,args}); if(['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return {rowCount:0,rows:[]}; return await handler(sql,args);},release(){}};
  const pool={async connect(){return db;}};
  const authClient={auth:{async getUser(){return {data:{user:authUser},error:null};}}};
  return {calls,service:createAdvertiserMembershipService({pool,authClient,inviteBaseUrl:'https://example.com/accept',now:()=>Date.UTC(2026,0,1)})};
}
test('unverified email cannot join or create a company', async()=>{
  const {service,calls}=setup(()=>{throw Error('db');},{id:user,email:'staff@example.com',email_confirmed_at:null,aud:'authenticated'});
  assert.equal((await service.createCompany('t','회사')).code,'unauthenticated'); assert.equal(calls.length,0);
});
test('invite creation requires the company owner and never stores plaintext tokens', async()=>{
  const {service,calls}=setup(sql=>{if(sql.includes('SELECT id FROM')) return {rowCount:1,rows:[{id:company}]}; if(sql.includes('SELECT 1 FROM')) return {rowCount:1,rows:[{}]}; return {rowCount:1,rows:[]};});
  const result=await service.createInvite('token',company,'STAFF@example.com','ads'); assert.equal(result.ok,true);
  const invitation=calls.find(c=>c.sql.startsWith('INSERT INTO advertiser_admin_review.invitations'));
  const raw=new URLSearchParams(new URL(result.inviteUrl).hash.slice(1)).get('invite');
  assert.equal(raw.length,43); assert.equal(invitation.args[2],'staff@example.com'); assert.equal(Buffer.isBuffer(invitation.args[4]),true); assert.equal(invitation.args.some(x=>x===raw),false);
  assert.ok(calls.some(c=>c.sql.includes('audit_events')));
});
test('non-owner cannot create invites',async()=>{
  const {service,calls}=setup(sql=>sql.includes('SELECT id FROM')?{rowCount:1,rows:[{}]}:{rowCount:0,rows:[]});
  assert.equal((await service.createInvite('token',company,'staff@example.com','ads')).code,'forbidden');
  assert.equal(calls.some(c=>c.sql.startsWith('INSERT')),false);
});
test('invitation is email bound and email mismatch cannot create membership',async()=>{
  const {service,calls}=setup(sql=>sql.includes('SELECT i.id')?{rowCount:1,rows:[{id:other,company_id:company,email:'other@example.com',proposed_role:'ads'}]}:{rowCount:0,rows:[]});
  assert.equal((await service.acceptInvite('token','a'.repeat(43))).code,'invalid_invitation');
  assert.equal(calls.some(c=>c.sql.startsWith('INSERT')),false);
});
test('owner cannot remove last active owner',async()=>{
  const {service,calls}=setup(sql=>{if(sql.includes('SELECT id FROM'))return {rowCount:1,rows:[{}]}; if(sql.includes('SELECT 1 FROM'))return {rowCount:1,rows:[{}]}; if(sql.includes('SELECT role,status'))return {rowCount:1,rows:[{role:'owner',status:'active'}]}; if(sql.includes('count(*)'))return {rowCount:1,rows:[{n:1}]};return {rowCount:0,rows:[]};});
  const changes={role:'viewer',status:'removed',canReadAds:false,canReadInventory:false,canEditInventory:false,canEditSharedCalendar:false};
  assert.equal((await service.setMember('token',company,user,changes)).code,'last_owner');
  assert.equal(calls.some(c=>c.sql.startsWith('UPDATE advertiser_admin_review.memberships')),false);
});
test('http requires allowed origin, bearer and working limiter',async()=>{
  const service={async listCompanies(token){return {ok:true,companies:[token]};}};
  const handler=createMembershipHttp({service,allowedOrigins:['https://example.com'],allowRequest:async()=>true});
  const req=(origin,auth)=>new Request('https://api.example.com/companies',{headers:{origin,...(auth?{authorization:auth}:{})}});
  assert.equal((await handler(req('https://evil.example','Bearer x'))).status,403);
  assert.equal((await handler(req('https://example.com',null))).status,401);
  assert.deepEqual(await (await handler(req('https://example.com','Bearer x'))).json(),{ok:true,companies:['x']});
  const blocked=createMembershipHttp({service,allowedOrigins:['https://example.com'],allowRequest:async()=>{throw Error();}});
  assert.equal((await blocked(req('https://example.com','Bearer x'))).status,503);
});
test('suspended identity and viewer write permissions are rejected',async()=>{
  const {service,calls}=setup(()=>{throw Error('unexpected query');},{id:user,email:'staff@example.com',email_confirmed_at:'2026-01-01',aud:'authenticated',banned_until:'2099-01-01T00:00:00Z'});
  assert.equal((await service.createCompany('t','회사')).code,'unauthenticated'); assert.equal(calls.length,0);
  const viewer=setup(()=>{throw Error('unexpected query');}).service;
  assert.equal((await viewer.setMember('t',company,other,{role:'viewer',status:'active',canReadAds:false,canReadInventory:true,canEditInventory:true,canEditSharedCalendar:false})).code,'invalid_input');
});
test('http rejects streaming bodies that exceed the limit',async()=>{
  const handler=createMembershipHttp({service:{},allowedOrigins:['https://example.com'],allowRequest:async()=>true});
  const request=new Request('https://api.example.com/companies',{method:'POST',headers:{origin:'https://example.com',authorization:'Bearer x','content-type':'application/json'},body:'x'.repeat(4097)});
  assert.equal((await handler(request)).status,413);
});
test('only company owner may request account review',async()=>{
  const {service}=setup(sql=>sql.includes('SELECT id FROM')?{rowCount:1,rows:[{}]}:{rowCount:0,rows:[]});
  assert.equal((await service.createAdRequest('token',company,'12345')).code,'forbidden');
});
test('membership transaction runner receives only server-verified Auth subject',async()=>{
  const seen=[];
  const authClient={auth:{async getUser(token){return {data:{user:token==='valid'?{id:user,email:'staff@example.com',email_confirmed_at:'2026-01-01',aud:'authenticated'}:null},error:null};}}};
  const db={async query(){return {rows:[],rowCount:0};}};
  const service=createAdvertiserMembershipService({authClient,pool:{connect(){}},inviteBaseUrl:'http://127.0.0.1:4178/',runTransaction:async({subject,work})=>{seen.push(subject);return work(db);}});
  assert.deepEqual(await service.listCompanies('valid'),{ok:true,companies:[]});
  assert.deepEqual(seen,[user]);
  assert.equal((await service.listCompanies('invalid')).code,'unauthenticated');
  assert.deepEqual(seen,[user]);
});
