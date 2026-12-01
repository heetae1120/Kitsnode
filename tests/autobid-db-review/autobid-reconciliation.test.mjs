import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
import {createLiveReconciliationObserver} from '../../keyword-api/autobid-candidates/shopping-live-reconciliation-service-candidate.mjs';
const s=process.env.MOCK_RECON_SOCKET;if(!s?.includes('/autobid-reconciliation.'))throw Error('isolated database required');
const run=q=>execFileSync('psql',['-X','-qAt','-h',s,'-p','56489','-d','postgres','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const owner='11111111-1111-4111-8111-111111111111',scope='22222222-2222-4222-8222-222222222222',claim='33333333-3333-4333-8333-333333333333',intent='44444444-4444-4444-8444-444444444444',evidence='55555555-5555-4555-8555-555555555555';
test('fresh evidence is idempotent and never resolves an uncertain intent',()=>{
 run(`insert into auth.users(id,aud) values('${owner}','authenticated');insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,rule_revision) values('${scope}','${owner}','77777777-7777-4777-8777-777777777777','123',1,'cmp-1','grp-1','nad-1','mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',1);insert into kits_autobid_durable_candidate.timed_claim_fixture(id,scope_id,rule_revision,tick_ms,window_start_ms,window_end_ms,window_data,state) values('${claim}','${scope}',1,60000,0,120000,'{}','claimed');insert into kits_autobid_durable_candidate.window_intent_fixture(id,claim_id,scope_id,rule_revision,before_bid,proposed_bid,state,sent_at_ms) values('${intent}','${claim}','${scope}',1,600,610,'unconfirmed',floor(extract(epoch from clock_timestamp())*1000)::bigint-1000);`);
 const now=run('select floor(extract(epoch from clock_timestamp())*1000)::bigint');
 const q=`select public.autobid_test_record_observation('${evidence}','${intent}',610,${now})`;
 assert.equal(run(`set role service_role;${q}`),'t');assert.equal(run(`set role service_role;${q}`),'t');
 assert.equal(run(`set role service_role;select public.autobid_test_record_observation('${evidence}','${intent}',600,${now})`),'f');
 assert.equal(run(`select state from kits_autobid_durable_candidate.window_intent_fixture where id='${intent}'`),'unconfirmed');
 assert.equal(run(`select comparison from kits_autobid_durable_candidate.reconciliation_observation_fixture where id='${evidence}'`),'matches_proposed');
 assert.equal(run(`select count(*) from kits_autobid_durable_candidate.reconciliation_observation_fixture`),'1');
 assert.equal(run(`select has_function_privilege('authenticated','public.autobid_test_record_observation(uuid,uuid,integer,bigint)','execute')`),'f');
 assert.equal(run(`set role service_role;select public.autobid_test_record_observation('66666666-6666-4666-8666-666666666666','${intent}',610,${Number(now)-31000})`),'f');
 assert.equal(run(`set role service_role;select public.autobid_test_record_observation('66666666-6666-4666-8666-666666666666','${intent}',610,${Number(now)-5000})`),'f');
 run(`insert into kitsnode_member_private.deletion_access_blocks values('${owner}','dddddddd-dddd-4ddd-8ddd-dddddddddddd')`);
 assert.equal(run(`set role service_role;select public.autobid_test_record_observation('66666666-6666-4666-8666-666666666666','${intent}',610,${now})`),'f');
 run(`delete from kitsnode_member_private.deletion_access_blocks where subject_id='${owner}'`);
});
test('observer records synthetic provider evidence through service RPC without releasing hold',async()=>{
 const observationId='66666666-6666-4666-8666-666666666666';
 const now=Number(run('select floor(extract(epoch from clock_timestamp())*1000)::bigint'));
 const observer=createLiveReconciliationObserver({enabled:true,now:()=>now,
  store:{loadUnresolved:async()=>({attemptId:intent,status:run(`select state from kits_autobid_durable_candidate.window_intent_fixture where id='${intent}'`),customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',beforeBid:600,proposedBid:610,sentAtMs:now-1000}),
   appendObservation:async x=>run(`set role service_role;select public.autobid_test_record_observation('${x.observationId}','${x.attemptId}',${x.observedBid},${x.observedAtMs})`)==='t'},
  read:async()=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',useGroupBid:false,bid:610,observedAtMs:now})});
 assert.deepEqual(await observer({attemptId:intent,observationId}),{status:'hold',reason:'review_required',comparison:'matches_proposed',automaticRetry:false,execution:'disabled'});
 assert.equal(run(`select state from kits_autobid_durable_candidate.window_intent_fixture where id='${intent}'`),'unconfirmed');
});
test('only an active operator can record a review; it does not resolve an uncertain intent',()=>{
 const actor='88888888-8888-4888-8888-888888888888',sid='99999999-9999-4999-8999-999999999999',review='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 run(`insert into auth.users(id,aud) values('${actor}','authenticated');insert into auth.sessions values('${sid}','${actor}',null);insert into kits_autobid_durable_candidate.operator values('${actor}',true);`);
 const setup=`set role authenticated;set request.jwt.claim.sub='${actor}';set request.jwt.claims='{"session_id":"${sid}"}';`;
 const action=`select public.autobid_test_review_observation('${review}','${intent}','${evidence}','matches_proposed')`;
 assert.equal(run(setup+action),'t');assert.equal(run(setup+action),'t');
 assert.equal(run(`select state from kits_autobid_durable_candidate.window_intent_fixture where id='${intent}'`),'unconfirmed');
 assert.equal(run(`select count(*) from kits_autobid_durable_candidate.reconciliation_review_fixture`),'1');
 assert.equal(run(setup+`select public.autobid_test_review_observation('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','${intent}','${evidence}','matches_before')`),'f');
 run(`update kits_autobid_durable_candidate.operator set active=false where user_id='${actor}'`);
 assert.equal(run(setup+`select public.autobid_test_review_observation('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','${intent}','${evidence}','cannot_determine')`),'f');
 run(`update kits_autobid_durable_candidate.operator set active=true where user_id='${actor}';insert into kitsnode_member_private.deletion_access_blocks values('${actor}','cccccccc-cccc-4ccc-8ccc-cccccccccccc')`);
 assert.equal(run(setup+`select public.autobid_test_review_observation('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','${intent}','${evidence}','cannot_determine')`),'f');
});
test('withdrawal sketch retains review and observations without actor or target identifiers',()=>{
 const otherScope='12345678-1234-4234-8234-123456789012',otherClaim='12345678-1234-4234-8234-123456789013',otherIntent='12345678-1234-4234-8234-123456789014',otherObservation='12345678-1234-4234-8234-123456789015',otherReview='12345678-1234-4234-8234-123456789016',actor='88888888-8888-4888-8888-888888888888';
 run(`insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,rule_revision) values('${otherScope}','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab','12345678-1234-4234-8234-123456789017','123',1,'cmp-1','grp-1','nad-1','mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',1);insert into kits_autobid_durable_candidate.timed_claim_fixture values('${otherClaim}','${otherScope}',1,60000,0,120000,'{}','claimed');insert into kits_autobid_durable_candidate.window_intent_fixture(id,claim_id,scope_id,rule_revision,before_bid,proposed_bid,state,sent_at_ms) values('${otherIntent}','${otherClaim}','${otherScope}',1,600,610,'unconfirmed',1);insert into kits_autobid_durable_candidate.reconciliation_observation_fixture values('${otherObservation}','${otherIntent}',610,2,'matches_proposed');insert into kits_autobid_durable_candidate.reconciliation_review_fixture(id,intent_id,observation_id,actor_id,conclusion) values('${otherReview}','${otherIntent}','${otherObservation}','${actor}','matches_proposed');`);
 run(`select kits_autobid_durable_candidate.archive_reconciliation_fixture('${scope}','${actor}')`);
 assert.equal(run(`select count(*) from kits_autobid_durable_candidate.reconciliation_review_fixture where id='${otherReview}' and actor_id<>'${actor}'`),'1');
 assert.equal(run(`select count(*) from kits_autobid_durable_candidate.reconciliation_observation_fixture where id='${otherObservation}'`),'1');
 assert.equal(run('select count(*) from kits_autobid_durable_candidate.reconciliation_retained_observation_fixture'),'2');
 assert.equal(run("select count(*) from kits_autobid_durable_candidate.reconciliation_retained_fixture where actor_pseudonym<>'88888888-8888-4888-8888-888888888888' and conclusion='matches_proposed'"),'1');
});
test('synthetic send time is recorded atomically only after independent consent and guards',()=>{
 const o='aaaaaaaa-0000-4000-8000-000000000001',co='aaaaaaaa-0000-4000-8000-000000000002',sc='aaaaaaaa-0000-4000-8000-000000000003',cl='aaaaaaaa-0000-4000-8000-000000000004',it='aaaaaaaa-0000-4000-8000-000000000005';
 run(`insert into auth.users(id,aud) values('${o}','authenticated');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${co}','${o}','read_connected',1,'123');insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,rule_revision,consent,running,rule_configured,min_bid,max_bid,max_change,reference_bid,timed_strategy) values('${sc}','${o}','${co}','123',1,'cmp-1','grp-1','nad-1','mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',1,true,true,true,50,1000,100,600,jsonb_build_object('version',1,'timezone','Asia/Seoul','windows',(select jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',2,'mobileRank',3,'maxBid',700)) from generate_series(0,6) d)))`);
 const c=JSON.parse(run(`select kits_autobid_durable_candidate.timed_claim_fixture_now('${cl}','${sc}',1)`));
 const i=JSON.parse(run(`select kits_autobid_durable_candidate.window_intent_claim('${it}','${cl}','${sc}',1,600)`));assert.equal(i.attemptId,it);
 const w=Buffer.from(JSON.stringify({...c.window,startsAtMs:c.windowStartMs,endsAtMs:c.windowEndMs})).toString('base64');
 const mark=`select kits_autobid_durable_candidate.synthetic_mark_timestamped('${it}','${sc}','${cl}',1,${c.tickMs},600,700,convert_from(decode('${w}','base64'),'UTF8')::jsonb)`;
 assert.equal(run(mark),'f');assert.equal(run(`select sent_at_ms is null from kits_autobid_durable_candidate.window_intent_fixture where id='${it}'`),'t');
 run(`insert into kits_autobid_durable_candidate.synthetic_live_consent values('${sc}','${o}','synthetic-live-policy-not-for-production',true,clock_timestamp(),null)`);
 assert.equal(run(mark),'t');assert.equal(run(`select state||':'||(sent_at_ms>0)::text from kits_autobid_durable_candidate.window_intent_fixture where id='${it}'`),'sending:true');
 assert.equal(run(mark),'f');
});
