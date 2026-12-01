import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createActiveSessionVerifier} from '../../supabase/functions/kitsnode-ad-api/src/invite-active-session.mjs';
import {createMemberMockConsentHttp,POLICY} from '../autobid-consent-integration/member-consent-http.review.mjs';
import {createFormalMockRpcReview} from '../../autobid-origin-snapshot/keyword-api/src/autobid-formal-mock-rpc-review.mjs';
import {createTimedProviderRead} from '../../autobid-origin-snapshot/keyword-api/src/shopping-timed-provider-read-candidate.mjs';
import {createTimedMockRunner} from '../../autobid-origin-snapshot/keyword-api/src/shopping-timed-mock-runner-candidate.mjs';
const url=process.env.AUTOBID_AUTH_URL,db=process.env.AUTOBID_AUTH_DB;
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url||'')||!/^autobid-auth-e2e-\d+-db$/.test(db||''))throw Error('disposable environment required');
const exec=promisify(execFile),uuid=v=>typeof v==='string'&&/^[0-9a-f-]{36}$/i.test(v);
const sql=async q=>(await exec('docker',['exec',db,'psql','-U','supabase_admin','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{timeout:10000})).stdout.trim();
const lit=x=>x==null?'NULL':`'${String(typeof x==='object'?JSON.stringify(x):x).replaceAll("'","''")}'`;
async function signup(){const r=await fetch(`${url}/signup`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`autobid-${randomUUID()}@example.test`,password:'SyntheticOnly-123456!'})});assert.equal(r.status,200);return r.json()}
const getUser=async token=>{const r=await fetch(`${url}/user`,{headers:{authorization:`Bearer ${token}`}});return r.ok?{data:{user:await r.json()},error:null}:{data:null,error:true}};
const isActive=async({userId,sessionId})=>uuid(userId)&&uuid(sessionId)&&await sql(`select exists(select 1 from auth.sessions where id=${lit(sessionId)} and user_id=${lit(userId)} and (not_after is null or not_after>now()))`)==='t';
const verifySession=createActiveSessionVerifier({authClient:{auth:{getUser}},isActive});
const fields={autobid_test_member_consent:['p_user','p_session','p_scope','p_action','p_operation','p_revision','p_version','p_digest'],kits_formal_mock_claim:['p_claim','p_scope','p_revision'],kits_formal_mock_load:['p_claim','p_scope','p_revision','p_tick'],kits_formal_mock_append:['p_claim','p_scope','p_revision','p_tick','p_result']};
const serviceClient={async rpc(name,input){if(!fields[name])throw Error('unexpected rpc');const args=fields[name].map(k=>lit(input[k])).join(',');return {data:JSON.parse(await sql(`select coalesce(to_jsonb(public.${name}(${args})),'null'::jsonb)::text`))}}};
const scope=randomUUID(),conn=randomUUID(),origin='https://fixture.example';
const loadScope=async({userId,scopeId})=>{if(!uuid(userId)||!uuid(scopeId))return null;const row=await sql(`select json_build_object('ownerId',owner_id,'scopeId',id,'revision',revision,'campaign',campaign_id,'group',group_id,'product',product_id)::text from kits_autobid_schedule_private.scope where id=${lit(scopeId)} and owner_id=${lit(userId)}`);return row?JSON.parse(row):null};
let afterVerified=async()=>true;
const app=createMemberMockConsentHttp({enabled:true,origin,verifySession,allowRequest:async()=>afterVerified(),loadScope,serviceClient});
const call=async(token,body)=>{const r=await app(new Request('https://fixture.invalid/',{method:'POST',headers:{origin,authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)}));return {status:r.status,body:await r.json()}};
const details=(action,revision)=>({action,scopeId:scope,operationId:randomUUID(),...(action==='accept'?{revision}:{}),version:POLICY.version,digest:POLICY.digest});
const revision=async()=>Number(await sql(`select revision from kits_autobid_schedule_private.scope where id=${lit(scope)}`));
const makeWorker=onRead=>{const rpc=createFormalMockRpcReview({enabled:true,serviceClient});let reads=0;const provider=createTimedProviderRead({loadClaim:rpc.loadClaim,catalogForScope:()=>async({action})=>{if(++reads===1)await onRead();return {ok:true,items:action==='campaigns'?[{id:'cmp-test'}]:action==='groups'?[{id:'grp-test',status:'ELIGIBLE',bid:100,userLock:false}]:[{id:'nad-test',status:'ELIGIBLE',bid:600,useGroupBid:false,userLock:false}]}},estimateForScope:()=>async({device,position})=>({ok:true,kind:'product',targetId:'nad-test',device,deviceEchoed:true,execution:'disabled',position,bid:800,fetchedAt:Date.now()})});return createTimedMockRunner({enabled:true,store:rpc.store,provider})};
test('GoTrue token → consent HTTP → DB → mock worker; revoke fences in-flight work',{timeout:30000},async()=>{
 const owner=await signup(),other=await signup();
 const w=Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440,pcRank:2,mobileRank:3,maxBid:1000}));
 await sql(`insert into kitsnode_ads_private.connections values(${lit(conn)},${lit(owner.user.id)},'read_connected',1,'123');insert into kits_autobid_schedule_private.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,max_bid,active,revision,windows) values(${lit(scope)},${lit(owner.user.id)},${lit(conn)},'123',1,'cmp-test','grp-test','nad-test',1000,true,0,${lit(w)}::jsonb);update kits_autobid_schedule_private.mock_control set enabled=true,generation=generation+1 where id`);
 assert.notEqual((await call(other.access_token,{action:'view',scopeId:scope})).status,200);
 const view=await call(owner.access_token,{action:'view',scopeId:scope});assert.equal(view.status,200);assert.equal(view.body.policy.version,POLICY.version);
 assert.notEqual((await call(other.access_token,details('accept',view.body.revision))).status,200);
 assert.equal((await call(owner.access_token,details('accept',view.body.revision))).status,200);
 const first=await makeWorker(async()=>{})({ruleId:scope,ruleVersion:await revision()});assert.equal(first.status,'recorded');
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.mock_claim where scope_id=${lit(scope)} and state='recorded'`),'1');
 // Fresh slot for the independent revocation test; fixture-only cleanup.
 await sql(`truncate kits_autobid_schedule_private.mock_claim`);
 const old=await revision();let revoked=false;const pending=await makeWorker(async()=>{if(!revoked){revoked=true;assert.equal((await call(owner.access_token,details('revoke'))).status,200)}})({ruleId:scope,ruleVersion:old});
 assert.notEqual(pending.status,'recorded');assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.mock_claim where state='recorded'`),'0');
 assert.equal((await call(owner.access_token,details('accept',await revision()))).status,200);
 const row=JSON.parse(await sql(`select json_build_object('id',id,'tick',tick_ms)::text from kits_autobid_schedule_private.mock_claim where scope_id=${lit(scope)}`));
 const outcome={status:'shadow_only',execution:'disabled',currentBid:600,proposedBid:610,blockers:[]};
 assert.equal(await sql(`select public.kits_formal_mock_append(${lit(row.id)},${lit(scope)},${old},${row.tick},${lit(outcome)}::jsonb)`),'f');
 const session=await verifySession(owner.access_token);
 // Revoke the session after HTTP verification but before the DB operation.
 // The DB must recheck it and leave the previously accepted state untouched.
 afterVerified=async()=>{await sql(`delete from auth.sessions where id=${lit(session.sessionId)}`);return true};
 assert.equal((await call(owner.access_token,details('revoke'))).status,409);
 assert.equal(await sql(`select allowed from kits_autobid_schedule_private.test_consent where scope_id=${lit(scope)}`),'t');
 afterVerified=async()=>true;
 assert.notEqual((await call(owner.access_token,details('revoke'))).status,200);
});
