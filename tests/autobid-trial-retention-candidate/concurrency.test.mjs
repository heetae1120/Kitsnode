import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const socket=process.env.AUTOBID_TRIAL_RETENTION_SOCKET;if(!socket?.includes('/autobid-trial-retention.'))throw Error('disposable DB required');
const exec=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56562','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await exec('psql',[...args,q],{timeout:10000})).stdout.trim();
const a='e0000000-0000-4000-8000-000000000001',c='e0000000-0000-4000-8000-000000000002',s='e0000000-0000-4000-8000-000000000003',op='11111111-1111-4111-8111-111111111111';
test('concurrent withdrawals serialize, preserve one snapshot and cannot delete another owner',async()=>{
 await sql(`insert into auth.users(id,aud) values('${a}','authenticated');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${c}','${a}','read_connected',1,'123');insert into kits_autobid_schedule_private.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,max_bid,active,revision,windows) values('${s}','${a}','${c}','123',1,'cmp-c','grp-c','nad-c',1000,true,1,'[]');insert into kits_autobid_schedule_private.mock_trial_scope_changes(change_id,scope_id,source,before_revision,before_max_bid,before_windows,after_revision,after_max_bid,after_windows) values(gen_random_uuid(),'${s}','user_requested_mock_trial',0,800,'[]',1,1000,'[]')`);
 const query=`select public.kits_customer_withdraw_direct('${a}',array['${op}'::uuid])`;
 const out=await Promise.all([sql(query),sql(query)]);assert.deepEqual(out.sort(),['complete','not_found']);
 assert.equal(await sql(`select count(*) from autobid_trial_retention_review.retained_snapshot where before_max_bid=800 and before_windows='[]'::jsonb`),'1');
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.mock_trial_scope_changes t join kits_autobid_schedule_private.scope s on s.id=t.scope_id where s.owner_id='b0000000-0000-4000-8000-000000000002'`),'1');
});
test('new trial snapshot racing an uncommitted scope removal cannot become orphaned',async()=>{
 const u='f1000000-0000-4000-8000-000000000001',conn='f1000000-0000-4000-8000-000000000002',scope='f1000000-0000-4000-8000-000000000003';
 await sql(`insert into auth.users(id,aud) values('${u}','authenticated');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${u}','read_connected',1,'123');insert into kits_autobid_schedule_private.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,max_bid,active,revision,windows) values('${scope}','${u}','${conn}','123',1,'cmp-d','grp-d','nad-d',1000,true,1,'[]');insert into kits_autobid_schedule_private.mock_trial_scope_changes(change_id,scope_id,source,before_revision,before_max_bid,before_windows,after_revision,after_max_bid,after_windows) values(gen_random_uuid(),'${scope}','user_requested_mock_trial',0,810,'[]',1,1000,'[]')`);
 const holding=sql(`set application_name='autobid_trial_withdraw_hold';begin;select public.kits_customer_withdraw_direct('${u}',array['${op}'::uuid]);select pg_sleep(0.7);commit`);
 let ready=false;for(let i=0;i<80;i++){if(await sql("select count(*) from pg_stat_activity where application_name='autobid_trial_withdraw_hold' and wait_event='PgSleep'")==='1'){ready=true;break}await new Promise(r=>setTimeout(r,20))}assert.equal(ready,true);
 await assert.rejects(sql(`insert into kits_autobid_schedule_private.mock_trial_scope_changes(change_id,scope_id,source,before_revision,before_max_bid,before_windows,after_revision,after_max_bid,after_windows) values(gen_random_uuid(),'${scope}','user_requested_mock_trial',0,820,'[]',1,1000,'[]')`));
 assert.match(await holding,/complete/);
 assert.equal(await sql(`select count(*) from autobid_trial_retention_review.retained_snapshot where before_max_bid=810`),'1');
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.mock_trial_scope_changes where scope_id='${scope}'`),'0');
});
