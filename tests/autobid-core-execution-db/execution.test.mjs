import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID} from 'node:crypto';
const socket=process.env.AUTOBID_EXEC_CORE_SOCKET;if(!socket?.includes('/autobid-exec-core.'))throw Error('isolated_database_required');
const run=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56568','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await run('psql',[...args,q],{timeout:10000})).stdout.trim();
const u='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',conn='33333333-3333-4333-8333-333333333333',scope='44444444-4444-4444-8444-444444444444',other='55555555-5555-4555-8555-555555555555',otherSid='66666666-6666-4666-8666-666666666666';
const pv='autobid-live-draft-v2',ph='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c';
const reset=async()=>{await sql(`truncate kits_exec_review.attempt,kits_live_consent_candidate.core_operation;update kits_live_consent_candidate.core_gate set enabled=true;select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','accept',gen_random_uuid(),public.kits_autobid_live_consent_view_candidate('${u}','${sid}','${scope}')->'terms','${pv}','${ph}');update kits_live_consent_candidate.core_state set running=true,single_writer_agreement=true,control_version=control_version+1,confirmed_bid=600,last_observed_ms=NULL where scope_id='${scope}'`)};
const claim=async(slot=randomUUID(),attempt=randomUUID())=>JSON.parse(await sql(`select coalesce(public.kits_exec_claim_review('${scope}','${slot}',0,'${attempt}',(floor(extract(epoch from clock_timestamp())/600)*600000)::bigint)::text,'null')`));
const mark=c=>sql(`select public.kits_exec_mark_review('${scope}','${c.slotId}',0,'${c.attemptId}',600,610)`);
const consume=c=>sql(`select public.kits_exec_consume_review('${scope}','${c.attemptId}','123','grp-test','nad-test',600,610)`);
const reasons={applied:'verified_observation',paused:'external_change_detected',unconfirmed:'write_unconfirmed',blocked:'control_changed',unchanged:'within_target'};
const finish=(c,status)=>sql(`select coalesce(public.kits_exec_finish_review('${scope}','${c.slotId}',0,'${c.attemptId}','${status}','${reasons[status]}')::text,'null')`);
const stop=(actor=u,session=sid)=>sql(`select coalesce(public.kits_exec_stop_review('${scope}','${actor}','${session}',ARRAY[]::uuid[],'${randomUUID()}')::text,'null')`);
test('claim requires explicit gate, running state, consent and single writer agreement',async()=>{
 await sql(`insert into auth.users(id,aud) values('${u}','authenticated'),('${other}','authenticated');insert into auth.sessions(id,user_id) values('${sid}','${u}'),('${otherSid}','${other}');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${u}','read_connected',1,'123');insert into kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) select '${scope}','${u}','${conn}',1,'123','cmp-test','grp-test','nad-test',50,1000,10,jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',1,'mobileRank',2,'maxBid',900) order by d),true from generate_series(0,6) d;insert into kits_live_consent_candidate.core_state(scope_id,rule_revision,confirmed_bid) values('${scope}',0,600);update kits_live_consent_candidate.control set enabled=true`);
 assert.equal(await claim(),null);
 await sql(`update kits_live_consent_candidate.core_gate set enabled=true;update kits_live_consent_candidate.core_state set running=true,single_writer_agreement=true`);assert.equal(await claim(),null);
 const t=await sql(`select (public.kits_autobid_live_consent_view_candidate('${u}','${sid}','${scope}')->'terms')::text`);
 assert.equal(await sql(`select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','accept',gen_random_uuid(),'${t}'::jsonb,'${pv}','${ph}') is not null`),'t');
 await sql(`update kits_live_consent_candidate.core_state set single_writer_agreement=false`);assert.equal(await claim(),null);
 await sql(`update kits_live_consent_candidate.core_state set single_writer_agreement=true`);assert.ok(await claim());
});
test('parallel workers cannot duplicate a product and invalid caps never create intent',async()=>{
 await reset();const attempts=await Promise.all(Array.from({length:8},()=>claim()));assert.equal(attempts.filter(Boolean).length,1);const c=attempts.find(Boolean);
 assert.equal(await sql(`select public.kits_exec_mark_review('${scope}','${c.slotId}',0,'${c.attemptId}',600,910)`),'f');
 assert.equal(await sql(`select public.kits_exec_mark_review('${scope}','${c.slotId}',0,'${c.attemptId}',600,620)`),'f');
 assert.equal(await mark(c),'t');assert.equal(await sql(`select public.kits_exec_consume_review('${scope}','${c.attemptId}','123','grp-other','nad-test',600,610)`),'f');assert.equal(await consume(c),'t');assert.equal(await consume(c),'f');
});
test('stop checks active owner session and reports consumed intent as in flight',async()=>{
 assert.equal(await stop(other,otherSid),'null');await sql(`update auth.sessions set not_after=clock_timestamp()-interval '1 sec' where id='${sid}'`);assert.equal(await stop(),'null');await sql(`update auth.sessions set not_after=null where id='${sid}'`);
 const r=JSON.parse(await stop());assert.equal(r.stopped,true);assert.equal(r.inFlight,true);
 const c=JSON.parse(await sql(`select json_build_object('attemptId',id,'slotId',slot_id)::text from kits_exec_review.attempt where scope_id='${scope}'`));
 const outcome=JSON.parse(await finish(c,'applied'));assert.equal(outcome.recorded,true);assert.equal(outcome.controlState,'stopped');assert.equal(await claim(),null);
});
test('revoked consent or stop between intent and consume blocks provider boundary',async()=>{
 await reset();let c=await claim();assert.ok(c);assert.equal(await mark(c),'t');
 const revoked=await sql(`select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','revoke',gen_random_uuid(),null,'${pv}','${ph}') is not null`);assert.equal(revoked,'t');assert.equal(await consume(c),'f');assert.equal(JSON.parse(await finish(c,'unconfirmed')).controlState,'stopped');
});
test('unconfirmed or external-change pause fences future slots until explicit reconciliation',async()=>{
 await reset();
 let c=await claim();assert.equal(await mark(c),'t');assert.equal(await consume(c),'t');assert.equal(JSON.parse(await finish(c,'unconfirmed')).recorded,true);
 assert.equal(JSON.parse(await stop()).inFlight,true);
 // Re-arming running and moving the prior synthetic slot into the past cannot
 // bypass the unresolved product fence, even after process restart.
 await sql(`update kits_live_consent_candidate.core_state set running=true;update kits_exec_review.attempt set slot_ms=slot_ms-600000`);assert.equal(await claim(),null);
 await sql(`truncate kits_exec_review.attempt`);c=await claim();assert.equal(JSON.parse(await finish(c,'paused')).recorded,true);await sql(`update kits_live_consent_candidate.core_state set running=true;update kits_exec_review.attempt set slot_ms=slot_ms-600000`);assert.equal(await claim(),null);
});
test('transaction rollback after consume retains the in-flight fence',async()=>{
 await reset();const c=await claim();assert.equal(await mark(c),'t');assert.equal(await consume(c),'t');
 await sql(`begin;select public.kits_exec_finish_review('${scope}','${c.slotId}',0,'${c.attemptId}','applied','verified_observation');rollback`);
 assert.equal(await sql(`select state from kits_exec_review.attempt where id='${c.attemptId}'`),'consumed');assert.equal(await claim(),null);assert.equal(JSON.parse(await stop()).inFlight,true);
});
async function waitForSleep(app){for(let i=0;i<80;i++){if(await sql(`select count(*) from pg_stat_activity where application_name='${app}' and wait_event='PgSleep'`)==='1')return;await new Promise(r=>setTimeout(r,20))}throw Error('lock_not_acquired')}
test('stop and intent consumption serialize in both orders',async()=>{
 await reset();let c=await claim();assert.ok(c);assert.equal(await mark(c),'t');
 const hold=sql(`set application_name='exec_stop_first';begin;select public.kits_exec_stop_review('${scope}','${u}','${sid}',ARRAY[]::uuid[],gen_random_uuid());select pg_sleep(0.7);commit`);await waitForSleep('exec_stop_first');
 assert.equal(await consume(c),'f');await hold;assert.equal(JSON.parse(await finish(c,'unconfirmed')).controlState,'stopped');
 await reset();c=await claim();assert.ok(c);assert.equal(await mark(c),'t');
 const consumed=sql(`set application_name='exec_consume_first';begin;select public.kits_exec_consume_review('${scope}','${c.attemptId}','123','grp-test','nad-test',600,610);select pg_sleep(0.7);commit`);await waitForSleep('exec_consume_first');
 const result=JSON.parse(await stop());assert.equal(result.stopped,true);assert.equal(result.inFlight,true);await consumed;assert.equal(JSON.parse(await finish(c,'unconfirmed')).controlState,'stopped');
});
test('UI stop and executor stop control the same running state and status',async()=>{
 await reset();let c=await claim();assert.ok(c);assert.equal(await mark(c),'t');
 const uiStop=JSON.parse(await sql(`select public.kits_autobid_core_control_candidate('${u}','${sid}',ARRAY[]::uuid[],'${scope}','stop',gen_random_uuid(),NULL,NULL)::text`));
 assert.equal(uiStop.ok,true);assert.equal(uiStop.inFlight,true);assert.equal(await consume(c),'f');assert.equal(await claim(),null);
 let view=JSON.parse(await sql(`select public.kits_autobid_core_status_candidate('${u}','${sid}',ARRAY[]::uuid[],'${scope}')::text`));assert.equal(view.running,false);assert.equal(view.inFlight,true);
 assert.equal(JSON.parse(await finish(c,'unconfirmed')).controlState,'stopped');
 await reset();c=await claim();assert.equal(await mark(c),'t');assert.equal(await consume(c),'t');
 assert.equal(JSON.parse(await stop()).inFlight,true);view=JSON.parse(await sql(`select public.kits_autobid_core_status_candidate('${u}','${sid}',ARRAY[]::uuid[],'${scope}')::text`));assert.equal(view.running,false);assert.equal(view.inFlight,true);
 assert.equal(JSON.parse(await finish(c,'applied')).controlState,'stopped');view=JSON.parse(await sql(`select public.kits_autobid_core_status_candidate('${u}','${sid}',ARRAY[]::uuid[],'${scope}')::text`));assert.equal(view.running,false);assert.equal(view.inFlight,false);assert.equal(view.latest.state,'completed');assert.equal(view.latest.afterStop,true);
});
test('consent withdrawal stops the same UI and worker state and old synthetic claim is disabled',async()=>{
 await reset();const before=JSON.parse(await sql(`select public.kits_autobid_core_status_candidate('${u}','${sid}',ARRAY[]::uuid[],'${scope}')::text`));assert.equal(before.running,true);
 assert.equal(await sql(`select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','revoke',gen_random_uuid(),null,'${pv}','${ph}') is not null`),'t');
 const after=JSON.parse(await sql(`select public.kits_autobid_core_status_candidate('${u}','${sid}',ARRAY[]::uuid[],'${scope}')::text`));assert.equal(after.running,false);assert.ok(after.controlVersion>before.controlVersion);assert.equal(await claim(),null);
 assert.equal(await sql(`select public.kits_autobid_core_claim_candidate('${scope}',gen_random_uuid(),0,${after.controlVersion})`),'f');
});
test('operator start is versioned and cannot restart unresolved execution',async()=>{
 await reset();const admin='77777777-7777-4777-8777-777777777777',adminSid='88888888-8888-4888-8888-888888888888';
 await sql(`insert into auth.users(id,aud) values('${admin}','authenticated');insert into auth.sessions(id,user_id) values('${adminSid}','${admin}');insert into kitsnode_member_private.protected_admin_subjects(subject_id) values('${admin}');update kitsnode_member_private.protected_admin_registry_state set ready=true`);
 assert.equal(JSON.parse(await stop()).stopped,true);
 let version=Number(await sql(`select control_version from kits_live_consent_candidate.core_state where scope_id='${scope}'`));
 const start=async expected=>JSON.parse(await sql(`select coalesce(public.kits_autobid_core_control_candidate('${admin}','${adminSid}',ARRAY['${admin}'::uuid],'${scope}','start',gen_random_uuid(),0,${expected})::text,'null')`));
 assert.equal(await start(version-1),null);assert.equal((await start(version)).ok,true);
 const c=await claim();assert.ok(c);assert.equal(await mark(c),'t');assert.equal(await consume(c),'t');assert.equal(JSON.parse(await finish(c,'unconfirmed')).controlState,'stopped');
 version=Number(await sql(`select control_version from kits_live_consent_candidate.core_state where scope_id='${scope}'`));assert.equal(await start(version),null);
});
test('claimed work is consistently in flight for UI status and stop',async()=>{
 await reset();const c=await claim();assert.ok(c);
 const before=JSON.parse(await sql(`select public.kits_autobid_core_status_candidate('${u}','${sid}',ARRAY[]::uuid[],'${scope}')::text`));assert.equal(before.inFlight,true);
 const stopped=JSON.parse(await sql(`select public.kits_autobid_core_control_candidate('${u}','${sid}',ARRAY[]::uuid[],'${scope}','stop',gen_random_uuid(),NULL,NULL)::text`));assert.equal(stopped.inFlight,true);assert.equal(await mark(c),'f');
});
test('a slot or time window expiring during a row-lock wait rejects mark and consume',async()=>{
 // Override only this disposable fixture's clock. Production candidate still
 // uses database clock_timestamp() and accepts no caller-controlled clock.
 await sql(`create table kits_exec_review.test_clock(offset_ms bigint not null);insert into kits_exec_review.test_clock values(0);create function kits_exec_review.test_now() returns timestamptz language sql volatile as $$select clock_timestamp()+offset_ms*interval '1 millisecond' from kits_exec_review.test_clock$$`);
 const definition=await sql(`select pg_get_functiondef('kits_exec_review.eligible(uuid,bigint)'::regprocedure)`);
 assert.ok(definition.includes('clock_timestamp()'));await sql(definition.replaceAll('clock_timestamp()','kits_exec_review.test_now()'));
 const waitForLock=async app=>{for(let i=0;i<80;i++){if(await sql(`select count(*) from pg_stat_activity where application_name='${app}' and wait_event_type='Lock'`)==='1')return;await new Promise(r=>setTimeout(r,20))}throw Error('lock_wait_not_observed')};
 for(const phase of ['mark','consume']){
  await sql(`update kits_exec_review.test_clock set offset_ms=0`);await reset();const c=await claim();assert.ok(c);
  if(phase==='consume')assert.equal(await mark(c),'t');
  const holder=sql(`set application_name='clock_holder_${phase}';begin;select id from kits_exec_review.attempt where id='${c.attemptId}' for update;select pg_sleep(0.8);commit`);await waitForSleep(`clock_holder_${phase}`);
  const command=phase==='mark'?`select public.kits_exec_mark_review('${scope}','${c.slotId}',0,'${c.attemptId}',600,610)`:`select public.kits_exec_consume_review('${scope}','${c.attemptId}','123','grp-test','nad-test',600,610)`;
  const pending=sql(`set application_name='clock_pending_${phase}';${command}`);await waitForLock(`clock_pending_${phase}`);
  // Mark crosses the 10-minute slot, consume crosses the window end.
  const offset=phase==='mark'?600001:Math.max(1,c.windowEndsAtMs-Date.now()+1000);
  await sql(`update kits_exec_review.test_clock set offset_ms=${offset}`);assert.equal(await pending,'f');await holder;
  assert.equal(await sql(`select state from kits_exec_review.attempt where id='${c.attemptId}'`),phase==='mark'?'claimed':'sending');
 }
 await sql(`update kits_exec_review.test_clock set offset_ms=0`);await sql(definition);assert.equal(await sql(`select pg_get_functiondef('kits_exec_review.eligible(uuid,bigint)'::regprocedure)`),definition);
});
test('database clock reversal inside the same slot stops future execution',async()=>{
 await sql(`create table kits_exec_review.fixed_clock(value_ms bigint not null);insert into kits_exec_review.fixed_clock select floor(extract(epoch from clock_timestamp())*1000/600000)::bigint*600000+300000;create function kits_exec_review.fixed_now() returns timestamptz language sql volatile as $$select to_timestamp(value_ms/1000.0) from kits_exec_review.fixed_clock$$`);
 const definition=await sql(`select pg_get_functiondef('kits_exec_review.eligible(uuid,bigint)'::regprocedure)`);assert.ok(definition.includes('clock_timestamp()'));await sql(definition.replaceAll('clock_timestamp()','kits_exec_review.fixed_now()'));
 await reset();const c=await claim();assert.ok(c);const before=Number(await sql(`select control_version from kits_live_consent_candidate.core_state where scope_id='${scope}'`));
 // Both instants remain in the same 10-minute slot and active 24-hour window.
 await sql(`update kits_exec_review.fixed_clock set value_ms=value_ms-1000`);assert.equal(await mark(c),'f');
 assert.equal(await sql(`select not running and control_version>${before} from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'t');
 await sql(`update kits_exec_review.fixed_clock set value_ms=value_ms+2000`);assert.equal(await mark(c),'f');
 await sql(definition);assert.equal(await sql(`select pg_get_functiondef('kits_exec_review.eligible(uuid,bigint)'::regprocedure)`),definition);
});
test('any rule revision change stops the rule and invalidates target-specific evidence',async()=>{
 await reset();const c=await claim();assert.ok(c);assert.equal(await mark(c),'t');assert.equal(await consume(c),'t');
 await sql(`update kits_live_consent_candidate.rule set product='nad-new-test',revision=revision+1 where id='${scope}'`);
 assert.equal(await sql(`select not running and not single_writer_agreement and confirmed_bid is null and rule_revision=1 from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'t');
 const saved=JSON.parse(await finish(c,'applied'));assert.equal(saved.status,'unconfirmed');assert.equal(saved.reason,'target_or_rule_changed_after_send');assert.equal(saved.controlState,'stopped');
 assert.equal(await sql(`select confirmed_bid is null and not single_writer_agreement and not running from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'t');
});
