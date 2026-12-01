// Synthetic only: fake provider and a disposable local database. No network.
import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {createWindowBoundExecutor} from '../../keyword-api/autobid-candidates/shopping-window-bound-executor-candidate.mjs';
import {createLiveReconciliationObserver} from '../../keyword-api/autobid-candidates/shopping-live-reconciliation-service-candidate.mjs';
import {promisify} from 'node:util';import {execFile} from 'node:child_process';
const s=process.env.MOCK_RECON_SOCKET;if(!s?.includes('/autobid-reconciliation.'))throw Error('isolated_database_required');
const sql=q=>execFileSync('psql',['-X','-qAt','-h',s,'-p','56489','-d','postgres','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const owner='bbbbbbbb-0000-4000-8000-000000000001',conn='bbbbbbbb-0000-4000-8000-000000000002',scope='bbbbbbbb-0000-4000-8000-000000000003',slot='bbbbbbbb-0000-4000-8000-000000000004',intent='bbbbbbbb-0000-4000-8000-000000000005',observationId='bbbbbbbb-0000-4000-8000-000000000006';
test('timed executor requires separate consent and timeout remains held after synthetic reconciliation',async()=>{
 sql(`insert into auth.users(id,aud) values('${owner}','authenticated');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${owner}','read_connected',1,'123');insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,rule_revision,consent,running,rule_configured,min_bid,max_bid,max_change,reference_bid,timed_strategy) values('${scope}','${owner}','${conn}','123',1,'cmp-1','grp-1','nad-1','mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',1,true,true,true,50,1000,100,600,jsonb_build_object('version',1,'timezone','Asia/Seoul','windows',(select jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',2,'mobileRank',3,'maxBid',700)) from generate_series(0,6) d)))`);
 const claim=JSON.parse(sql(`select kits_autobid_durable_candidate.timed_claim_fixture_now('${slot}','${scope}',1)`));let writes=0,currentBid=600;
 const store={
  claim:async()=>{if(sql(`select kits_autobid_durable_candidate.synthetic_live_guard('${scope}',1,${claim.tickMs})`)!=='t')return null;const value=sql(`select kits_autobid_durable_candidate.window_intent_claim('${intent}','${slot}','${scope}',1,600)`);return value?JSON.parse(value):null},
  markSending:async x=>{const json=Buffer.from(JSON.stringify(x.window)).toString('base64');return sql(`select kits_autobid_durable_candidate.synthetic_mark_timestamped('${intent}','${scope}','${slot}',1,${claim.tickMs},${x.beforeBid},${x.proposedBid},convert_from(decode('${json}','base64'),'UTF8')::jsonb)`)==='t'},
  finish:async x=>sql(`select kits_autobid_durable_candidate.window_intent_finish('${intent}','${scope}','${x.status}')`)==='t',
 };
 const snapshot=()=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:currentBid,observedAt:Date.now()});
 const quote=(device,position)=>({ok:true,kind:'product',targetId:'nad-1',device,deviceEchoed:true,execution:'disabled',position,bid:700,fetchedAt:Date.now()});
 // Synthetic approval exercises the later timeout path; it is not proof of a
 // real provider effective-bid bound, for which the default remains deny.
 const run=createWindowBoundExecutor({enabled:true,store,read:async()=>snapshot(),estimate:async()=>({pc:quote('PC',2),mobile:quote('MOBILE',3)}),verifyLiveAuthority:async()=>true,verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,write:async({newBid})=>{writes++;currentBid=newBid;throw Error('synthetic timeout')}});
 assert.equal((await run({ruleId:scope,slotId:slot,ruleVersion:1})).status,'skipped');assert.equal(writes,0);
 sql(`insert into kits_autobid_durable_candidate.synthetic_live_consent values('${scope}','${owner}','synthetic-live-policy-not-for-production',true,clock_timestamp(),null)`);
 const outcome=await run({ruleId:scope,slotId:slot,ruleVersion:1});assert.equal(outcome.status,'unconfirmed');assert.equal(writes,1);
 const state=sql(`select state||':'||(sent_at_ms>0)::text from kits_autobid_durable_candidate.window_intent_fixture where id='${intent}'`);assert.equal(state,'unconfirmed:true');
 const sentAtMs=Number(sql(`select sent_at_ms from kits_autobid_durable_candidate.window_intent_fixture where id='${intent}'`));
 const observer=createLiveReconciliationObserver({enabled:true,store:{loadUnresolved:async()=>({attemptId:intent,status:'unconfirmed',customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',beforeBid:600,proposedBid:700,sentAtMs}),appendObservation:async x=>sql(`set role service_role;select public.autobid_test_record_observation('${x.observationId}','${x.attemptId}',${x.observedBid},${x.observedAtMs})`)==='t'},read:async()=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',useGroupBid:false,bid:currentBid,observedAtMs:Date.now()})});
 assert.equal((await observer({attemptId:intent,observationId})).comparison,'matches_proposed');
 assert.equal(sql(`select state from kits_autobid_durable_candidate.window_intent_fixture where id='${intent}'`),'unconfirmed');
 assert.equal((await run({ruleId:scope,slotId:slot,ruleVersion:1})).status,'skipped');assert.equal(writes,1);
});

test('synthetic service-only consume is atomic, disabled by default and never releases',async()=>{
 const o='dddddddd-0000-4000-8000-000000000001',c='dddddddd-0000-4000-8000-000000000002',sc='dddddddd-0000-4000-8000-000000000003',sl='dddddddd-0000-4000-8000-000000000004',it='dddddddd-0000-4000-8000-000000000005';
 sql(`insert into auth.users(id,aud) values('${o}','authenticated');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${c}','${o}','read_connected',1,'125');insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,rule_revision,consent,running,rule_configured,min_bid,max_bid,max_change,reference_bid,timed_strategy) values('${sc}','${o}','${c}','125',1,'cmp-3','grp-3','nad-3','mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',1,true,true,true,50,1000,100,600,jsonb_build_object('version',1,'timezone','Asia/Seoul','windows',(select jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',2,'mobileRank',3,'maxBid',700)) from generate_series(0,6) d)));insert into kits_autobid_durable_candidate.synthetic_live_consent values('${sc}','${o}','synthetic-live-policy-not-for-production',true,clock_timestamp(),null);insert into kits_autobid_durable_candidate.synthetic_send_assignment values('${sc}','${o}',true)`);
 const claim=JSON.parse(sql(`select kits_autobid_durable_candidate.timed_claim_fixture_now('${sl}','${sc}',1)`));
 sql(`select kits_autobid_durable_candidate.window_intent_claim('${it}','${sl}','${sc}',1,600)`);
 const window={...claim.window,startsAtMs:claim.windowStartMs,endsAtMs:claim.windowEndMs};const json=Buffer.from(JSON.stringify(window)).toString('base64');
 assert.equal(sql(`select kits_autobid_durable_candidate.synthetic_mark_timestamped('${it}','${sc}','${sl}',1,${claim.tickMs},600,700,convert_from(decode('${json}','base64'),'UTF8')::jsonb)`),'t');
 const consume=`select public.autobid_synthetic_consume_send('${it}','${sc}','${sl}',1,'125','cmp-3','grp-3','nad-3',600,700,${claim.windowStartMs},${claim.windowEndMs},700)`;
 assert.equal(sql(consume),'f');assert.equal(sql("select has_function_privilege('anon','public.autobid_synthetic_consume_send(uuid,uuid,uuid,bigint,text,text,text,text,int,int,bigint,bigint,int)','execute')"),'f');assert.equal(sql("select has_function_privilege('service_role','public.autobid_synthetic_consume_send(uuid,uuid,uuid,bigint,text,text,text,text,int,int,bigint,bigint,int)','execute')"),'t');
 sql('update kits_autobid_durable_candidate.synthetic_send_gate set enabled=true');
 assert.equal(sql(consume.replace("'nad-3'","'nad-other'")),'f');
 sql(`update kits_autobid_durable_candidate.synthetic_send_assignment set enabled=false where scope_id='${sc}'`);assert.equal(sql(consume),'f');
 sql(`update kits_autobid_durable_candidate.synthetic_send_assignment set enabled=true where scope_id='${sc}';update kits_autobid_durable_candidate.scope set running=false where id='${sc}'`);assert.equal(sql(consume),'f');
 sql(`update kits_autobid_durable_candidate.scope set running=true where id='${sc}'`);
 const exec=promisify(execFile),run=()=>exec('psql',['-X','-qAt','-h',s,'-p','56489','-d','postgres','-v','ON_ERROR_STOP=1','-c',`set role service_role;${consume}`]).then(r=>r.stdout.trim());
 assert.deepEqual((await Promise.all([run(),run()])).sort(),['f','t']);assert.equal(sql(consume),'f');
 assert.equal(sql(`select state from kits_autobid_durable_candidate.window_intent_fixture where id='${it}'`),'sending');
});

test('stop after durable sending fences provider and leaves an unresolved duplicate-safe attempt',async()=>{
 const o='cccccccc-0000-4000-8000-000000000001',c='cccccccc-0000-4000-8000-000000000002',sc='cccccccc-0000-4000-8000-000000000003',sl='cccccccc-0000-4000-8000-000000000004',it='cccccccc-0000-4000-8000-000000000005';
 sql(`insert into auth.users(id,aud) values('${o}','authenticated');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${c}','${o}','read_connected',1,'124');insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,rule_revision,consent,running,rule_configured,min_bid,max_bid,max_change,reference_bid,timed_strategy) values('${sc}','${o}','${c}','124',1,'cmp-2','grp-2','nad-2','mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',1,true,true,true,50,1000,100,600,jsonb_build_object('version',1,'timezone','Asia/Seoul','windows',(select jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',2,'mobileRank',3,'maxBid',700)) from generate_series(0,6) d)));insert into kits_autobid_durable_candidate.synthetic_live_consent values('${sc}','${o}','synthetic-live-policy-not-for-production',true,clock_timestamp(),null)`);
 const claim=JSON.parse(sql(`select kits_autobid_durable_candidate.timed_claim_fixture_now('${sl}','${sc}',1)`));
 const guard=()=>sql(`select kits_autobid_durable_candidate.synthetic_live_guard('${sc}',1,${claim.tickMs})`)==='t';
 const store={
  claim:async()=>{if(!guard())return null;const x=sql(`select kits_autobid_durable_candidate.window_intent_claim('${it}','${sl}','${sc}',1,600)`);return x?JSON.parse(x):null},
  markSending:async x=>{const json=Buffer.from(JSON.stringify(x.window)).toString('base64');return sql(`select kits_autobid_durable_candidate.synthetic_mark_timestamped('${it}','${sc}','${sl}',1,${claim.tickMs},${x.beforeBid},${x.proposedBid},convert_from(decode('${json}','base64'),'UTF8')::jsonb)`)==='t'},
  finish:async x=>sql(`select kits_autobid_durable_candidate.window_intent_finish('${it}','${sc}','${x.status}')`)==='t',
 };
 const snap=()=>({customerId:'124',campaignId:'cmp-2',groupId:'grp-2',productId:'nad-2',groupCampaignId:'cmp-2',productGroupId:'grp-2',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:600,observedAt:Date.now()});
 const quote=(device,position)=>({ok:true,kind:'product',targetId:'nad-2',device,deviceEchoed:true,execution:'disabled',position,bid:700,fetchedAt:Date.now()});
 let writes=0;
 const run=createWindowBoundExecutor({enabled:true,store,read:async()=>snap(),estimate:async()=>({pc:quote('PC',2),mobile:quote('MOBILE',3)}),verifyLiveAuthority:async({phase})=>{if(phase==='before_write')sql(`update kits_autobid_durable_candidate.scope set running=false where id='${sc}'`);return guard()},verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,write:async()=>{writes++;return {status:'accepted'}}});
 const outcome=await run({ruleId:sc,slotId:sl,ruleVersion:1});assert.equal(outcome.status,'unconfirmed');assert.equal(writes,0);
 assert.equal(sql(`select state from kits_autobid_durable_candidate.window_intent_fixture where id='${it}'`),'unconfirmed');
 // Even after restarting the rule, the unconfirmed original intent is not
 // re-sent or released merely by a second scheduler invocation.
 sql(`update kits_autobid_durable_candidate.scope set running=true where id='${sc}'`);
 assert.equal((await run({ruleId:sc,slotId:sl,ruleVersion:1})).status,'skipped');assert.equal(writes,0);
});
