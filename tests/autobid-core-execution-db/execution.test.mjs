import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {randomUUID} from 'node:crypto';
const socket=process.env.AUTOBID_EXEC_CORE_SOCKET;if(!socket?.includes('/autobid-exec-core.'))throw Error('isolated_database_required');
const run=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56568','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await run('psql',[...args,q],{timeout:10000})).stdout.trim();
const u='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',conn='33333333-3333-4333-8333-333333333333',scope='44444444-4444-4444-8444-444444444444',other='55555555-5555-4555-8555-555555555555',otherSid='66666666-6666-4666-8666-666666666666';
const pv='autobid-live-draft-v2',ph='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c';
const reset=async()=>{await sql(`truncate kits_exec_review.attempt,kits_exec_review.stop_op;update kits_exec_review.state set running=true,single_writer_agreement=true,control_version=control_version+1,confirmed_bid=600 where scope_id='${scope}';update kits_exec_review.gate set enabled=true;select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','accept',gen_random_uuid(),public.kits_autobid_live_consent_view_candidate('${u}','${sid}','${scope}')->'terms','${pv}','${ph}')`)};
const claim=async(slot=randomUUID(),attempt=randomUUID())=>JSON.parse(await sql(`select coalesce(public.kits_exec_claim_review('${scope}','${slot}',0,'${attempt}')::text,'null')`));
const mark=c=>sql(`select public.kits_exec_mark_review('${scope}','${c.slotId}',0,'${c.attemptId}',600,610)`);
const consume=c=>sql(`select public.kits_exec_consume_review('${scope}','${c.attemptId}','123','grp-test','nad-test',600,610)`);
const reasons={applied:'verified_observation',paused:'external_change_detected',unconfirmed:'write_unconfirmed',blocked:'control_changed',unchanged:'within_target'};
const finish=(c,status)=>sql(`select coalesce(public.kits_exec_finish_review('${scope}','${c.slotId}',0,'${c.attemptId}','${status}','${reasons[status]}')::text,'null')`);
const stop=(actor=u,session=sid)=>sql(`select coalesce(public.kits_exec_stop_review('${scope}','${actor}','${session}','${randomUUID()}')::text,'null')`);
test('claim requires explicit gate, running state, consent and single writer agreement',async()=>{
 await sql(`insert into auth.users(id,aud) values('${u}','authenticated'),('${other}','authenticated');insert into auth.sessions(id,user_id) values('${sid}','${u}'),('${otherSid}','${other}');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${u}','read_connected',1,'123');insert into kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) select '${scope}','${u}','${conn}',1,'123','cmp-test','grp-test','nad-test',50,1000,10,jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',1,'mobileRank',2,'maxBid',900) order by d),true from generate_series(0,6) d;insert into kits_exec_review.state(scope_id,confirmed_bid) values('${scope}',600);update kits_live_consent_candidate.control set enabled=true`);
 assert.equal(await claim(),null);
 await sql(`update kits_exec_review.gate set enabled=true;update kits_exec_review.state set running=true,single_writer_agreement=true`);assert.equal(await claim(),null);
 const t=await sql(`select (public.kits_autobid_live_consent_view_candidate('${u}','${sid}','${scope}')->'terms')::text`);
 assert.equal(await sql(`select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','accept',gen_random_uuid(),'${t}'::jsonb,'${pv}','${ph}') is not null`),'t');
 await sql(`update kits_exec_review.state set single_writer_agreement=false`);assert.equal(await claim(),null);
 await sql(`update kits_exec_review.state set single_writer_agreement=true`);assert.ok(await claim());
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
 await sql(`update kits_exec_review.state set running=true;update kits_exec_review.attempt set slot_ms=slot_ms-600000`);assert.equal(await claim(),null);
 await sql(`truncate kits_exec_review.attempt`);c=await claim();assert.equal(JSON.parse(await finish(c,'paused')).recorded,true);await sql(`update kits_exec_review.state set running=true;update kits_exec_review.attempt set slot_ms=slot_ms-600000`);assert.equal(await claim(),null);
});
test('transaction rollback after consume retains the in-flight fence',async()=>{
 await reset();const c=await claim();assert.equal(await mark(c),'t');assert.equal(await consume(c),'t');
 await sql(`begin;select public.kits_exec_finish_review('${scope}','${c.slotId}',0,'${c.attemptId}','applied','verified_observation');rollback`);
 assert.equal(await sql(`select state from kits_exec_review.attempt where id='${c.attemptId}'`),'consumed');assert.equal(await claim(),null);assert.equal(JSON.parse(await stop()).inFlight,true);
});
async function waitForSleep(app){for(let i=0;i<80;i++){if(await sql(`select count(*) from pg_stat_activity where application_name='${app}' and wait_event='PgSleep'`)==='1')return;await new Promise(r=>setTimeout(r,20))}throw Error('lock_not_acquired')}
test('stop and intent consumption serialize in both orders',async()=>{
 await reset();let c=await claim();assert.ok(c);assert.equal(await mark(c),'t');
 const hold=sql(`set application_name='exec_stop_first';begin;select public.kits_exec_stop_review('${scope}','${u}','${sid}',gen_random_uuid());select pg_sleep(0.7);commit`);await waitForSleep('exec_stop_first');
 assert.equal(await consume(c),'f');await hold;assert.equal(JSON.parse(await finish(c,'unconfirmed')).controlState,'stopped');
 await reset();c=await claim();assert.ok(c);assert.equal(await mark(c),'t');
 const consumed=sql(`set application_name='exec_consume_first';begin;select public.kits_exec_consume_review('${scope}','${c.attemptId}','123','grp-test','nad-test',600,610);select pg_sleep(0.7);commit`);await waitForSleep('exec_consume_first');
 const result=JSON.parse(await stop());assert.equal(result.stopped,true);assert.equal(result.inFlight,true);await consumed;assert.equal(JSON.parse(await finish(c,'unconfirmed')).controlState,'stopped');
});
