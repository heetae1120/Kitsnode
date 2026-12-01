import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const socket=process.env.AUTOBID_LIFECYCLE_SOCKET;
if(!socket?.includes('/autobid-lifecycle.'))throw Error('isolated database required');
const run=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56559','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await run('psql',[...args,q],{timeout:10000})).stdout.trim();
const actor='11111111-1111-4111-8111-111111111111',sid='33333333-3333-4333-8333-333333333333';
const owner='a0000000-0000-4000-8000-000000000001',other='a0000000-0000-4000-8000-000000000002',conn='b0000000-0000-4000-8000-000000000001',scope='c0000000-0000-4000-8000-000000000001';
const claim='d0000000-0000-4000-8000-000000000001';
const result=`'{"status":"shadow_only","execution":"disabled","currentBid":600,"proposedBid":610,"blockers":[]}'::jsonb`;
const enable=`select public.kits_formal_mock_control('${actor}','${sid}',array['${actor}'::uuid],true,gen_random_uuid())`;
const setup=async()=>{
 await sql(`insert into auth.users(id,aud,raw_app_meta_data) values('${owner}','authenticated','{}'),('${other}','authenticated','{}') on conflict do nothing;
 insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${owner}','read_connected',1,'123');
 insert into kits_autobid_schedule_private.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,max_bid,active,revision,windows) select '${scope}','${owner}','${conn}','123',1,'cmp-test','grp-test','nad-test',1000,true,1,jsonb_agg(jsonb_build_object('day',d,'startMinute',0,'endMinute',1440,'pcRank',2,'mobileRank',3,'maxBid',1000)) from generate_series(0,6) d;
 insert into kits_autobid_schedule_private.test_consent values('${scope}',true);${enable}`);
};
const requestClaim=async()=>JSON.parse(await sql(`select public.kits_formal_mock_claim('${claim}','${scope}',1)::text`));
const reset=async()=>{await sql(`delete from kits_autobid_schedule_private.mock_claim where scope_id='${scope}';delete from kits_autobid_schedule_private.test_consent where scope_id='${scope}';delete from kits_autobid_schedule_private.scope where id='${scope}';delete from kitsnode_ads_private.connections where id='${conn}'`)};
const waitForSleep=async app=>{for(let i=0;i<100;i++){if(await sql(`select count(*) from pg_stat_activity where application_name='${app}' and wait_event='PgSleep'`)==='1')return;await new Promise(r=>setTimeout(r,20))}throw Error('worker lock timeout')};
test('disconnect invokes existing RPC, disables only owner scope and fences pending worker',async()=>{
 await setup();const c=await requestClaim();assert.ok(c?.claimId);
 assert.equal(await sql(`select kits_autobid_schedule_private.test_disconnect('${other}','${conn}')`),'f');
 assert.equal(await sql(`select kits_autobid_schedule_private.test_disconnect('${owner}','${conn}')`),'t');
 assert.equal(await sql(`select status from kitsnode_ads_private.connections where id='${conn}'`),'disconnected');
 assert.equal(await sql(`select allowed from kits_autobid_schedule_private.test_consent where scope_id='${scope}'`),'f');
 assert.equal(await sql(`select active::text||':'||windows::text from kits_autobid_schedule_private.scope where id='${scope}'`),'false:[]');
 assert.equal(await sql(`select public.kits_formal_mock_append('${claim}','${scope}',1,${c.tickMs},${result})`),'f');
 await reset();
});
test('disconnect serializes with a worker holding DB locks',async()=>{
 await setup();const c=await requestClaim();assert.ok(c?.claimId);
 const hold=sql(`set application_name='lifecycle_disconnect_hold';begin;select kits_autobid_schedule_private.mock_window('${scope}',1,${c.tickMs}) is not null;select pg_sleep(0.7);commit`);
 await waitForSleep('lifecycle_disconnect_hold');const start=Date.now();assert.equal(await sql(`select kits_autobid_schedule_private.test_disconnect('${owner}','${conn}')`),'t');assert.ok(Date.now()-start>=250);await hold;
 assert.equal(await sql(`select public.kits_formal_mock_append('${claim}','${scope}',1,${c.tickMs},${result})`),'f');await reset();
});
test('wrapped direct withdrawal cleans mock data and retains only anonymous result',async()=>{
 await setup();const c=await requestClaim();assert.ok(c?.claimId);
 await sql(`insert into kits_autobid_schedule_private.mock_claim values('d0000000-0000-4000-8000-000000000002','${scope}',1,${c.tickMs-60000},0,'{}','recorded',${result})`);
 const hold=sql(`set application_name='lifecycle_withdraw_hold';begin;select kits_autobid_schedule_private.mock_window('${scope}',1,${c.tickMs}) is not null;select pg_sleep(0.7);commit`);
 await waitForSleep('lifecycle_withdraw_hold');const start=Date.now();assert.equal(await sql(`select kits_autobid_schedule_private.test_withdraw('${owner}',array['${actor}'::uuid])`),'complete');assert.ok(Date.now()-start>=250);await hold;
 assert.equal(await sql(`select count(*) from auth.users where id='${owner}'`),'0');
 assert.equal(await sql(`select count(*) from kitsnode_ads_private.connections where id='${conn}'`),'0');
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.scope where id='${scope}'`),'0');
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.mock_claim where scope_id='${scope}'`),'0');
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.test_retained_result where result->>'proposedBid'='610'`),'1');
 assert.equal(await sql(`select public.kits_formal_mock_append('${claim}','${scope}',1,${c.tickMs},${result})`),'f');
});
test('worker starting during withdrawal waits, then rejects the deleted scope',async()=>{
 await setup();const c=await requestClaim();assert.ok(c?.claimId);
 const withdrawing=sql(`set application_name='lifecycle_withdraw_first';begin;select kits_autobid_schedule_private.test_withdraw('${owner}',array['${actor}'::uuid]);select pg_sleep(0.7);commit`);
 await waitForSleep('lifecycle_withdraw_first');const start=Date.now();
 assert.equal(await sql(`select public.kits_formal_mock_append('${claim}','${scope}',1,${c.tickMs},${result})`),'f');
 assert.ok(Date.now()-start>=250);await withdrawing;
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.scope where id='${scope}'`),'0');
});
test('failed disconnect or protected withdrawal cannot partially erase mock data',async()=>{
 await setup();
 await sql(`update kitsnode_ads_private.connections set status='disconnected' where id='${conn}'`);
 await assert.rejects(sql(`select kits_autobid_schedule_private.test_disconnect('${owner}','${conn}')`));
 assert.equal(await sql(`select active from kits_autobid_schedule_private.scope where id='${scope}'`),'t');
 assert.equal(await sql(`select allowed from kits_autobid_schedule_private.test_consent where scope_id='${scope}'`),'t');
 await sql(`update auth.users set raw_app_meta_data='{"role":"admin"}'::jsonb where id='${owner}'`);
 assert.equal(await sql(`select kits_autobid_schedule_private.test_withdraw('${owner}',array['${actor}'::uuid])`),'admin_protected');
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.scope where id='${scope}'`),'1');
 await reset();await sql(`update auth.users set raw_app_meta_data='{}'::jsonb where id='${owner}'`);
});
