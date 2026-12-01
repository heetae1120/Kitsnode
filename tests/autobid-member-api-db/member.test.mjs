import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID} from 'node:crypto';
import {createAutobidCoreHttp} from '../../keyword-api/src/autobid-core-http.mjs';
import {createAutobidTargetProof} from '../../keyword-api/src/autobid-target-proof.mjs';
const socket=process.env.AUTOBID_MEMBER_SOCKET;if(!socket?.includes('/autobid-member-api-db.'))throw Error('isolated_database_required');
const run=promisify(execFile), sql=async q=>(await run('psql',['-X','-qAt','-h',socket,'-p','56591','-d','postgres','-v','ON_ERROR_STOP=1','-c',q],{timeout:10000})).stdout.trim();
const jq=async q=>JSON.parse(await sql(`select coalesce((${q})::text,'null')`));
const admin=randomUUID(),owner=randomUUID(),sid=randomUUID(),ownerSid=randomUUID(),conn=randomUUID(),scope=randomUUID(),ops=`ARRAY['${admin}']::uuid[]`;const origin='https://review.invalid';
const windows=Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440,pcRank:1,mobileRank:2,maxBid:900}));const input={connectionId:conn,campaignId:'cmp-a',groupId:'grp-b',productId:'nad-c'};
const verifySession=async token=>token==='admin'?{id:admin,sessionId:sid}:token==='owner'?{id:owner,sessionId:ownerSid}:null;
const store={
 view:({actor,productId})=>jq(`public.kits_autobid_core_dashboard_review('${actor.id}','${actor.sessionId}',${ops},'${productId}')`),
 stop:({actor,productId,operationId})=>jq(`public.kits_autobid_core_control_candidate('${actor.id}','${actor.sessionId}',${ops},'${productId}','stop','${operationId}',null,null)`),
 async save({actor,productId,operationId,expectedRevision,rule}){
  const previous=await jq(`(select jsonb_build_object('id',attestation_id) from kits_live_consent_candidate.management_event where operation_id='${operationId}' and actor_id='${actor.id}' and scope_id='${productId}')`);
  const proof=previous?{ok:true,attestationId:previous.id}:await target('admin',input);if(!proof.ok)return null;
  const settings=JSON.stringify({minBid:rule.minBid,maxBid:rule.maxBid,maxChange:rule.maxChange,windows:rule.windows,allowConsent:true});
  const saved=await jq(`kits_target_review.save('${actor.id}','${actor.sessionId}',${ops},'${owner}','${conn}','${productId}','${proof.attestationId}','${operationId}',${expectedRevision},'${settings}'::jsonb)`);return saved?.ok===true&&saved.mode==='draft_only'&&saved.execution==='disabled'?{ok:true,mode:'review',execution:'disabled'}:null;
 }
};
const target=createAutobidTargetProof({enabled:true,verifySession,store:{begin:()=>jq(`kits_target_review.begin('${admin}','${sid}',${ops},'${conn}')`),issue:b=>jq(`kits_target_review.issue('${b.actorId}','${b.sessionId}',${ops},'${b.ticketId}','${b.ownerId}','${b.connectionId}','${b.customerId}',${b.revision},'${b.campaignId}','${b.groupId}','${b.productId}')`)},readerForBinding:()=>({campaigns:async()=>({ok:true,data:[{nccCampaignId:'cmp-a',customerId:123,campaignTp:'SHOPPING'}]}),adgroups:async()=>({ok:true,data:[{nccAdgroupId:'grp-b',nccCampaignId:'cmp-a',customerId:123,adgroupType:'SHOPPING'}]}),shoppingAds:async()=>({ok:true,data:[{nccAdId:'nad-c',nccAdgroupId:'grp-b',customerId:123,type:'SHOPPING_PRODUCT_AD'}]})})});
const app=createAutobidCoreHttp({enabled:true,origin,verifySession,allowRequest:async()=>true,store});
const request=(token,body)=>new Request(origin,{method:'POST',headers:{origin,authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)});
// Explicitly isolated start harness. Production HTTP remains default OFF and rejects start.
async function isolatedStart(token,productId,ruleRevision,controlVersion,operationId){const actor=await verifySession(token);if(!actor)return null;return jq(`kits_target_review.member_start('${actor.id}','${actor.sessionId}',${ops},'${productId}','${operationId}',${ruleRevision},${controlVersion})`)}
test('HTTP saves and displays; isolated member-start harness uses unified DB, then HTTP stops',async()=>{
 await sql(`insert into auth.users(id,aud) values('${admin}','authenticated'),('${owner}','authenticated');insert into auth.sessions(id,user_id) values('${sid}','${admin}'),('${ownerSid}','${owner}');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${owner}','read_connected',1,'123');insert into kitsnode_member_private.protected_admin_subjects values('${admin}',now());update kitsnode_member_private.protected_admin_registry_state set ready=true;update kits_live_consent_candidate.management_gate set enabled=true;update kits_target_review.gate set enabled=true;update kits_live_consent_candidate.control set enabled=true;update kits_live_consent_candidate.core_gate set enabled=true;insert into kits_target_review.assignment values('${admin}','${conn}',true);insert into kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) values('${scope}','${owner}','${conn}',1,'123','cmp-a','grp-b','nad-c',50,1000,10,'${JSON.stringify(windows)}',true);`);
 const before=await app(request('owner',{action:'view',productId:scope}));assert.equal(before.status,200);assert.equal((await before.json()).status,'stopped');
 const rule={revision:0,minBid:50,maxBid:1000,maxChange:20,windows};const saveOp=randomUUID();const save=await app(request('admin',{action:'save',productId:scope,operationId:saveOp,expectedRevision:0,rule}));assert.equal(save.status,200);const replay=await app(request('admin',{action:'save',productId:scope,operationId:saveOp,expectedRevision:0,rule}));assert.equal(replay.status,200);
 const after=await (await app(request('owner',{action:'view',productId:scope}))).json();assert.equal(after.rule.revision,1);assert.equal(after.rule.maxChange,20);
 const unauthorized=await app(request('owner',{action:'save',productId:scope,operationId:randomUUID(),expectedRevision:1,rule:{...rule,revision:1,maxChange:30}}));assert.equal(unauthorized.status,409);
 assert.equal(await isolatedStart('owner',scope,1,after.controlVersion,randomUUID()),null);
 const terms=await jq(`public.kits_autobid_live_consent_view_candidate('${owner}','${ownerSid}','${scope}')`);const consent=await jq(`public.kits_autobid_live_consent_change_candidate('${owner}','${ownerSid}','${scope}','accept','${randomUUID()}','${JSON.stringify(terms.terms)}'::jsonb,'autobid-live-draft-v2','f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c')`);assert.equal(consent.ok,true);
 await sql(`insert into kits_live_consent_candidate.core_state(scope_id,rule_revision,confirmed_bid,single_writer_agreement) values('${scope}',1,600,true) on conflict(scope_id) do update set confirmed_bid=600,single_writer_agreement=true`);
 assert.equal(await isolatedStart('admin',scope,1,after.controlVersion,randomUUID()),null);
 await sql(`update kits_live_consent_candidate.target_attestation set product='nad-other' where id=(select attestation_id from kits_live_consent_candidate.management_event where operation_id='${saveOp}')`);
 assert.equal(await isolatedStart('owner',scope,1,after.controlVersion,randomUUID()),null);
 await sql(`update kits_live_consent_candidate.target_attestation set product='nad-c' where id=(select attestation_id from kits_live_consent_candidate.management_event where operation_id='${saveOp}')`);
 const startOp=randomUUID();assert.equal((await isolatedStart('owner',scope,1,after.controlVersion,startOp)).ok,true);assert.equal((await isolatedStart('owner',scope,1,after.controlVersion,startOp)).replayed,true);
 const running=await (await app(request('owner',{action:'view',productId:scope}))).json();assert.equal(running.running,true);
 const slot=Number(await sql("select (floor(extract(epoch from clock_timestamp())/600)*600000)::bigint"));const attempt=randomUUID(),slotId=randomUUID();const claim=await jq(`public.kits_exec_claim_review('${scope}','${slotId}',1,'${attempt}',${slot})`);assert.ok(claim);assert.equal(await sql(`select public.kits_exec_finish_review('${scope}','${slotId}',1,'${attempt}','unchanged','within_target') is not null`),'t');
 const result=await (await app(request('owner',{action:'view',productId:scope}))).json();assert.equal(result.result.outcome,'calculated');
 const stopped=await app(request('owner',{action:'stop',productId:scope,operationId:randomUUID()}));assert.equal(stopped.status,200);assert.equal((await stopped.json()).inFlight,false);
 assert.equal((await (await app(request('owner',{action:'view',productId:scope}))).json()).running,false);
 const replayAfterStop=await isolatedStart('owner',scope,1,after.controlVersion,startOp);assert.equal(replayAfterStop.replayed,true);assert.equal((await (await app(request('owner',{action:'view',productId:scope}))).json()).running,false);
 const disabled=await app(request('admin',{action:'start',productId:scope,operationId:randomUUID(),expectedRevision:1,expectedControlVersion:after.controlVersion}));assert.equal(disabled.status,409);
 const pv='autobid-live-draft-v2',ph='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c';
 async function waitHold(name){for(let i=0;i<100;i++){if(await sql(`select count(*) from pg_stat_activity where application_name='${name}' and wait_event='PgSleep'`)==='1')return;await new Promise(r=>setTimeout(r,15))}throw Error('lock_not_acquired')}
 const current=async()=>Number(await sql(`select control_version from kits_live_consent_candidate.core_state where scope_id='${scope}'`));
 // A core-state row lock makes disconnect fail atomically, leaving connection unchanged.
 const held=sql(`set application_name='member_state_hold';begin;select scope_id from kits_live_consent_candidate.core_state where scope_id='${scope}' for update;select pg_sleep(0.6);commit`);await waitHold('member_state_hold');
 const denied=await run('psql',['-X','-qAt','-h',socket,'-p','56591','-d','postgres','-v','ON_ERROR_STOP=1','-c',`select public.kits_ads_disconnect('${owner}','${conn}')`]).then(()=>false,()=>true);assert.equal(denied,true);await held;
 assert.equal(await sql(`select status||':'||revision from kitsnode_ads_private.connections where id='${conn}'`),'read_connected:1');
 // Unresolved ledger attempts fence the owner's start even with valid consent.
 await sql(`update kits_exec_review.attempt set state='unconfirmed' where id='${attempt}'`);assert.equal(await isolatedStart('owner',scope,1,await current(),randomUUID()),null);await sql(`update kits_exec_review.attempt set state='unchanged' where id='${attempt}'`);
 const revoke=sql(`set application_name='member_revoke_hold';begin;select public.kits_autobid_live_consent_change_candidate('${owner}','${ownerSid}','${scope}','revoke',gen_random_uuid(),null,'${pv}','${ph}');select pg_sleep(0.6);commit`);await waitHold('member_revoke_hold');
 const startWhileRevoking=isolatedStart('owner',scope,1,await current(),randomUUID());await revoke;assert.equal(await startWhileRevoking,null);assert.equal(await sql(`select running from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'f');
 const freshTerms=await jq(`public.kits_autobid_live_consent_view_candidate('${owner}','${ownerSid}','${scope}')`);assert.equal((await jq(`public.kits_autobid_live_consent_change_candidate('${owner}','${ownerSid}','${scope}','accept',gen_random_uuid(),'${JSON.stringify(freshTerms.terms)}'::jsonb,'${pv}','${ph}')`)).ok,true);
 // A new consent never implicitly restarts the previously stopped control.
 assert.equal(await sql(`select running from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'f');
 const startBeforeRevoke=await current();assert.equal((await isolatedStart('owner',scope,1,startBeforeRevoke,randomUUID())).ok,true);
 assert.equal((await jq(`public.kits_autobid_live_consent_change_candidate('${owner}','${ownerSid}','${scope}','revoke',gen_random_uuid(),null,'${pv}','${ph}')`)).ok,true);
 assert.equal(await sql(`select running from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'f');assert.ok(await current()>startBeforeRevoke);
 const reTerms=await jq(`public.kits_autobid_live_consent_view_candidate('${owner}','${ownerSid}','${scope}')`);assert.equal((await jq(`public.kits_autobid_live_consent_change_candidate('${owner}','${ownerSid}','${scope}','accept',gen_random_uuid(),'${JSON.stringify(reTerms.terms)}'::jsonb,'${pv}','${ph}')`)).ok,true);
 assert.equal(await sql(`select running from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'f');
 const restartControl=await current();assert.equal((await isolatedStart('owner',scope,1,restartControl,randomUUID())).ok,true);
 // Real DELETE and deletion reservation are tested in rolled-back transactions
 // so their intermediate fences are observable without destroying this fixture.
 assert.equal(await sql(`begin;delete from kitsnode_ads_private.connections where id='${conn}';select not running and confirmed_bid is null and not single_writer_agreement from kits_live_consent_candidate.core_state where scope_id='${scope}';rollback`),'t');
 assert.equal(await sql(`begin;select public.kits_member_deletion_step('reserve','${owner}',gen_random_uuid());select not running and confirmed_bid is null and not single_writer_agreement from kits_live_consent_candidate.core_state where scope_id='${scope}';rollback`),'reserved\nt');
 const disconnect=sql(`set application_name='member_disconnect_hold';begin;select public.kits_ads_disconnect('${owner}','${conn}');select pg_sleep(0.6);commit`);await waitHold('member_disconnect_hold');
 const startWhileDisconnecting=isolatedStart('owner',scope,1,await current(),randomUUID());await disconnect;assert.equal(await startWhileDisconnecting,null);assert.equal(await sql(`select running from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'f');
 assert.ok(await current()>restartControl);assert.equal(await sql(`select confirmed_bid is null and not single_writer_agreement from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'t');
 // Restoring a connection cannot resurrect a previously running control.
 await sql(`update kitsnode_ads_private.connections set status='read_connected',revision=revision+1 where id='${conn}'`);assert.equal(await sql(`select running from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'f');
 assert.equal(await isolatedStart('owner',scope,1,await current(),randomUUID()),null);
 assert.equal(await jq(`public.kits_exec_claim_review('${scope}','${randomUUID()}',1,'${randomUUID()}',${slot})`),null);
 await sql(`select public.kits_member_deletion_step('reserve','${owner}',gen_random_uuid())`);assert.equal(await isolatedStart('owner',scope,1,await current(),randomUUID()),null);assert.equal(await jq(`public.kits_exec_claim_review('${scope}','${randomUUID()}',1,'${randomUUID()}',${slot})`),null);

});
