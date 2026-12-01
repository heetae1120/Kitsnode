import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {createLiveConsentCandidate,LIVE_CONSENT_DRAFT as policy} from '../../keyword-api/src/autobid-live-consent-candidate.mjs';
const url=process.env.AUTOBID_LIVE_AUTH_URL,db=process.env.AUTOBID_LIVE_AUTH_DB;
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url||'')||!/^autobid-live-auth-e2e-\d+-db$/.test(db||''))throw Error('disposable environment required');
const exec=promisify(execFile),sql=async q=>(await exec('docker',['exec',db,'psql','-U','supabase_admin','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{timeout:10000})).stdout.trim();
const lit=x=>x==null?'NULL':`'${String(typeof x==='object'?JSON.stringify(x):x).replaceAll("'","''")}'`;
async function signup(){const r=await fetch(`${url}/signup`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`test-${randomUUID()}@example.test`,password:'SyntheticOnly-123456!'})});assert.equal(r.status,200);return r.json()}
const getUser=async token=>{const r=await fetch(`${url}/user`,{headers:{authorization:`Bearer ${token}`}});return r.ok?{data:{user:await r.json()},error:null}:{data:null,error:true}};
// This adapter exists only in the test. It maps the production-candidate
// contract to isolated review SQL; it is not an operational RPC or endpoint.
const serviceClient={async rpc(name,p){
 if(name==='kits_invite_active_session')return {data:(await sql(`select exists(select 1 from auth.sessions where id=${lit(p.p_session)} and user_id=${lit(p.p_user)} and (not_after is null or not_after>now()))`))==='t'};
 if(name==='kits_autobid_live_consent_view_candidate'){
  const row=await sql(`select jsonb_build_object('scopeId',s.id,'revision',s.revision,'account',c.customer_id,'campaign',s.campaign_id,'group',s.group_id,'product',s.product_id,'minBid',t.min_bid,'maxBid',s.max_bid,'maxChange',t.max_change,'windows',s.windows)::text from kits_autobid_schedule_private.scope s join kitsnode_ads_private.connections c on c.id=s.connection_id join autobid_live_draft_review.terms t on t.scope_id=s.id and t.rule_revision=s.revision join auth.sessions a on a.id=${lit(p.p_session)} and a.user_id=s.owner_id and (a.not_after is null or a.not_after>now()) where s.id=${lit(p.p_scope)} and s.owner_id=${lit(p.p_user)} and s.active and c.user_id=s.owner_id and c.status='read_connected' and c.revision=s.connection_revision and c.customer_id=s.customer_id and not exists(select 1 from kitsnode_member_private.deletion_access_blocks d where d.subject_id=s.owner_id)`);
  return {data:row?{ok:true,mode:'draft_only',execution:'disabled',terms:JSON.parse(row)}:null};
 }
 if(name==='kits_autobid_live_consent_change_candidate'){
  const args=[p.p_user,p.p_session,p.p_scope,p.p_action,p.p_operation,p.p_terms?.revision??null,p.p_terms,p.p_version,p.p_hash].map(lit).join(',');
  return {data:JSON.parse(await sql(`select coalesce(public.autobid_live_consent_review(${args})::text,'null')`))};
 }
 throw Error('unexpected rpc');
}};
const scope=randomUUID(),conn=randomUUID(),origin='https://fixture.example';let beforeRpc=async()=>true;
const app=createLiveConsentCandidate({enabled:true,origin,authClient:{auth:{getUser}},serviceClient,allowRequest:async()=>beforeRpc()});
const call=async(token,body)=>{const r=await app(new Request('https://fixture.invalid/',{method:'POST',headers:{origin,authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r.status,body:await r.json()}};
const accept=(terms,operationId=randomUUID())=>({action:'accept',scopeId:scope,operationId,accepted:true,terms,version:policy.version,hash:policy.hash});
const revoke=()=>({action:'revoke',scopeId:scope,operationId:randomUUID(),accepted:false});
test('GoTrue owner token → DB-bound consent draft; withdrawal and stale sessions fail closed',{timeout:30000},async()=>{
 const owner=await signup(),other=await signup();const windows=Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440,pcRank:2,mobileRank:3,maxBid:1000}));
 await sql(`insert into kitsnode_ads_private.connections values(${lit(conn)},${lit(owner.user.id)},'read_connected',1,'123');insert into kits_autobid_schedule_private.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,max_bid,active,revision,windows) values(${lit(scope)},${lit(owner.user.id)},${lit(conn)},'123',1,'cmp-test','grp-test','nad-test',1000,true,0,${lit(windows)}::jsonb);insert into autobid_live_draft_review.terms values(${lit(scope)},0,50,10);update autobid_live_draft_review.gate set enabled=true`);
 assert.notEqual((await call(other.access_token,{action:'view',scopeId:scope})).status,200);
 const view=await call(owner.access_token,{action:'view',scopeId:scope});assert.equal(view.status,200);assert.equal(view.body.policy.hash,policy.hash);
 assert.notEqual((await call(other.access_token,accept(view.body.terms))).status,200);
 const initial=accept(view.body.terms);assert.equal((await call(owner.access_token,initial)).status,200);assert.equal(await sql(`select public.autobid_live_consent_guard_review(${lit(scope)},0)`),'t');
 assert.equal((await call(owner.access_token,revoke())).status,200);assert.equal(await sql(`select public.autobid_live_consent_guard_review(${lit(scope)},0)`),'f');
 const replay=await call(owner.access_token,initial);assert.equal(replay.status,200);assert.equal(replay.body.replayed,true);assert.equal(await sql(`select public.autobid_live_consent_guard_review(${lit(scope)},0)`),'f');
 await sql(`update kits_autobid_schedule_private.scope set revision=revision+1 where id=${lit(scope)};update autobid_live_draft_review.terms set rule_revision=1 where scope_id=${lit(scope)}`);
 assert.notEqual((await call(owner.access_token,accept(view.body.terms))).status,200);
 const updated=await call(owner.access_token,{action:'view',scopeId:scope});assert.equal(updated.status,200);assert.equal(updated.body.terms.revision,1);
 assert.equal((await call(owner.access_token,accept(updated.body.terms))).status,200);assert.equal(await sql(`select public.autobid_live_consent_guard_review(${lit(scope)},1)`),'t');
 const session=JSON.parse(Buffer.from(owner.access_token.split('.')[1],'base64url').toString()).session_id;
 beforeRpc=async()=>{await sql(`delete from auth.sessions where id=${lit(session)}`);return true};
 assert.equal((await call(owner.access_token,revoke())).status,409);beforeRpc=async()=>true;
 assert.notEqual((await call(owner.access_token,revoke())).status,200);
 assert.equal(await sql(`select active from autobid_live_draft_review.state where scope_id=${lit(scope)}`),'t');
});
