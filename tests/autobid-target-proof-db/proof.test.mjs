import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID} from 'node:crypto';
import {createAutobidTargetProof} from '../../keyword-api/src/autobid-target-proof.mjs';
const socket=process.env.AUTOBID_TARGET_PROOF_SOCKET;if(!socket?.includes('/autobid-target-proof-db.'))throw Error('isolated_database_required');
const run=promisify(execFile);const sql=async q=>(await run('psql',['-X','-qAt','-h',socket,'-p','56578','-d','postgres','-v','ON_ERROR_STOP=1','-c',q],{timeout:10000})).stdout.trim();const json=async q=>JSON.parse((await sql(`select coalesce((${q})::text,'null')`)));
const admin=randomUUID(),sid=randomUUID(),owner=randomUUID(),conn=randomUUID(),ops=`ARRAY['${admin}']::uuid[]`,base={connectionId:conn,campaignId:'cmp-a',groupId:'grp-b',productId:'nad-c'};
const callBegin=()=>json(`kits_target_review.begin('${admin}','${sid}',${ops},'${conn}')`);
const callIssue=(b,product='nad-c')=>json(`kits_target_review.issue('${admin}','${sid}',${ops},'${b.ticketId}','${b.ownerId}','${b.connectionId}','${b.customerId}',${b.revision},'cmp-a','grp-b','${product}')`);
const settings=`'{"minBid":50,"maxBid":1000,"maxChange":10,"windows":[{"day":0,"startMinute":0,"endMinute":1440,"pcRank":1,"mobileRank":2,"maxBid":900}],"allowConsent":true}'::jsonb`;
const save=(proof,scope,op)=>json(`kits_target_review.save('${admin}','${sid}',${ops},'${owner}','${conn}','${scope}','${proof}','${op}',-1,${settings})`);
test('isolated proof service, rechecks and single-use consumption',async()=>{
 await sql(`insert into auth.users(id,aud) values('${admin}','authenticated'),('${owner}','authenticated');insert into auth.sessions(id,user_id) values('${sid}','${admin}');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${owner}','read_connected',1,'123');insert into kitsnode_member_private.protected_admin_subjects values('${admin}',now());update kitsnode_member_private.protected_admin_registry_state set ready=true;update kits_live_consent_candidate.management_gate set enabled=true;insert into kits_target_review.assignment values('${admin}','${conn}',true)`);
 assert.equal(await callBegin(),null);await sql('update kits_target_review.gate set enabled=true');
 const store={begin:callBegin,issue:callIssue};const reader={campaigns:async()=>({ok:true,data:[{nccCampaignId:'cmp-a',customerId:123,campaignTp:'SHOPPING'}]}),adgroups:async()=>({ok:true,data:[{nccAdgroupId:'grp-b',nccCampaignId:'cmp-a',customerId:123,adgroupType:'SHOPPING'}]}),shoppingAds:async()=>({ok:true,data:[{nccAdId:'nad-c',nccAdgroupId:'grp-b',customerId:123,type:'SHOPPING_PRODUCT_AD'}]})};
 const deps={enabled:true,verifySession:async()=>({id:admin,sessionId:sid}),store,readerForBinding:()=>reader};
 for(const [update,restore] of [[`update kits_target_review.assignment set active=false`,`update kits_target_review.assignment set active=true`],[`update kitsnode_ads_private.connections set status='disconnected'`,`update kitsnode_ads_private.connections set status='read_connected'`],[`update kitsnode_ads_private.connections set revision=revision+1`,`update kitsnode_ads_private.connections set revision=1`],[`update kitsnode_member_private.protected_admin_registry_state set ready=false`,`update kitsnode_member_private.protected_admin_registry_state set ready=true`],[`update auth.sessions set not_after=clock_timestamp()-interval '1 second'`,`update auth.sessions set not_after=null`]]){
  reader.shoppingAds=async()=>{await sql(update);return {ok:true,data:[{nccAdId:'nad-c',nccAdgroupId:'grp-b',customerId:123,type:'SHOPPING_PRODUCT_AD'}]}};
  assert.equal((await createAutobidTargetProof(deps)('synthetic',base)).ok,false);await sql(restore);
 }
 reader.shoppingAds=async()=>({ok:true,data:[{nccAdId:'nad-c',nccAdgroupId:'grp-b',customerId:123,type:'SHOPPING_PRODUCT_AD'}]});
 const t=await callBegin();await sql(`update kits_target_review.ticket set created_at=clock_timestamp()-interval '61 seconds' where id='${t.ticketId}'`);assert.equal(await callIssue(t),null);
 const result=await createAutobidTargetProof(deps)('synthetic',base);assert.equal(result.ok,true);
 const id=result.attestationId;const issuedTicket=JSON.parse(await sql(`select row_to_json(t)::text from (select id as "ticketId",owner_id as "ownerId",connection_id as "connectionId",account as "customerId",revision from kits_target_review.ticket where used order by created_at desc limit 1)t`));assert.equal(await callIssue(issuedTicket),null);
 await sql(`update kits_target_review.assignment set active=false`);assert.equal(await save(id,randomUUID(),randomUUID()),null);await sql(`update kits_target_review.assignment set active=true`);
 const scope=randomUUID(),op=randomUUID();assert.equal((await save(id,scope,op)).ok,true);assert.equal((await save(id,scope,op)).replayed,true);assert.equal(await save(id,randomUUID(),randomUUID()),null);
 const concurrentTicket=await callBegin();const issues=await Promise.all([callIssue(concurrentTicket,'nad-d'),callIssue(concurrentTicket,'nad-d')]);assert.equal(issues.filter(x=>x?.ok===true).length,1);
 const concurrentProof=issues.find(x=>x?.ok).id;const saves=await Promise.all([save(concurrentProof,randomUUID(),randomUUID()),save(concurrentProof,randomUUID(),randomUUID())]);assert.equal(saves.filter(x=>x?.ok===true).length,1);
 assert.equal(await sql(`select has_schema_privilege('service_role','kits_target_review','USAGE')`),'t');
 assert.equal(await sql(`select has_function_privilege('service_role','public.kits_autobid_live_rule_save_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb)','execute')`),'f');
 assert.equal(await sql(`select has_function_privilege('service_role','kits_target_review.begin(uuid,uuid,uuid[],uuid)','execute')`),'f');
 assert.equal(await sql(`select has_function_privilege('service_role','kits_target_review.issue(uuid,uuid,uuid[],uuid,uuid,uuid,text,bigint,text,text,text)','execute')`),'f');
 assert.equal(await sql(`select has_function_privilege('service_role','kits_target_review.save(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb)','execute')`),'t');
 assert.equal(await sql(`select prosecdef and proconfig @> ARRAY['search_path=pg_catalog'] and pg_get_userbyid(proowner)=current_user from pg_proc where oid='kits_target_review.save(uuid,uuid,uuid[],uuid,uuid,uuid,uuid,uuid,bigint,jsonb)'::regprocedure`),'t');
 const direct=await run('psql',['-X','-qAt','-h',socket,'-p','56578','-d','postgres','-v','ON_ERROR_STOP=1','-c',`set role service_role;select public.kits_autobid_live_rule_save_candidate('${admin}','${sid}',${ops},'${owner}','${conn}','${randomUUID()}','${id}','${randomUUID()}',-1,${settings})`]).then(()=>false,()=>true);assert.equal(direct,true);
 const roleTicket=await callBegin();const roleProof=await callIssue(roleTicket,'nad-role');const roleScope=randomUUID(),roleOp=randomUUID();
 const roleResult=JSON.parse(await sql(`set role service_role;select kits_target_review.save('${admin}','${sid}',${ops},'${owner}','${conn}','${roleScope}','${roleProof.id}','${roleOp}',-1,${settings})`));assert.equal(roleResult.ok,true);
 const revokedTicket=await callBegin();const revokedProof=await callIssue(revokedTicket,'nad-revoked');
 const lockSql=`begin;update kits_target_review.assignment set active=false where actor_id='${admin}' and connection_id='${conn}';select pg_sleep(1);commit`;
 const locker=run('psql',['-X','-qAt','-h',socket,'-p','56578','-d','postgres','-v','ON_ERROR_STOP=1','-c',lockSql]);
 // Observe the actual row lock holder, rather than assuming a fixed delay.
 let locked=false;for(let i=0;i<50;i++){if(await sql(`select count(*) from pg_stat_activity where query like 'begin;update kits_target_review.assignment set active=false%' and state='active'`) === '1'){locked=true;break}await new Promise(r=>setTimeout(r,20))}assert.equal(locked,true);
 const whileLocked=await sql(`set role service_role;select coalesce(kits_target_review.save('${admin}','${sid}',${ops},'${owner}','${conn}','${randomUUID()}','${revokedProof.id}','${randomUUID()}',-1,${settings})::text,'null')`);assert.equal(whileLocked,'null');await locker;
 const afterRevoked=await sql(`set role service_role;select coalesce(kits_target_review.save('${admin}','${sid}',${ops},'${owner}','${conn}','${randomUUID()}','${revokedProof.id}','${randomUUID()}',-1,${settings})::text,'null')`);assert.equal(afterRevoked,'null');
});
