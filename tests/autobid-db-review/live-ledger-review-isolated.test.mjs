// Synthetic roles and disposable database only. No network or real credentials.
import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync,execFile} from 'node:child_process';import {promisify} from 'node:util';
const socket=process.env.LIVE_REVIEW_SOCKET;if(!socket?.includes('/autobid-live-ledger.'))throw Error('isolated_database_required');
const args=['-X','-qAt','-h',socket,'-p','56487','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=q=>execFileSync('psql',[...args,q],{encoding:'utf8'}).trim();const asyncSql=promisify(execFile);
const owner='11111111-1111-4111-8111-111111111111',conn='22222222-2222-4222-8222-222222222222',rule='33333333-3333-4333-8333-333333333333',attempt='44444444-4444-4444-8444-444444444444',slot='55555555-5555-4555-8555-555555555555';
test('independent default-off ledger fences authorization, caps, duplicate sends and uncertain outcomes',async()=>{
 sql(`insert into auth.users(id,aud) values('${owner}','authenticated');insert into kitsnode_ads_private.connections(id,user_id,status,write_verified,revision,customer_id) values('${conn}','${owner}','read_connected',true,1,'123');insert into kitsnode_member_private.protected_admin_registry_state values(true,true);insert into kitsnode_member_private.protected_admin_subjects values('${owner}');insert into kits_autobid_live_candidate.rule(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,revision,window_start,window_end,max_bid,max_change) values('${rule}','${owner}','${conn}','123',1,'cmp-1','grp-1','nad-1',1,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '10 minute',1000,100);insert into kits_autobid_live_candidate.assignment(rule_id,operator_id) values('${rule}','${owner}')`);
 const claim=`select kits_autobid_live_candidate.claim('${attempt}','${rule}','${slot}',1,600,700)`,consume=`select kits_autobid_live_candidate.consume('${attempt}','${rule}','${slot}',1,600,700)`;
 assert.equal(sql(`set role service_role;${claim}`),'f');
 assert.equal(sql("select has_function_privilege('anon','kits_autobid_live_candidate.claim(uuid,uuid,uuid,bigint,int,int)','execute')"),'f');assert.equal(sql("select has_table_privilege('service_role','kits_autobid_live_candidate.attempt','select')"),'f');
 sql(`update kits_autobid_live_candidate.control set enabled=true;update kits_autobid_live_candidate.rule set enabled=true;update kits_autobid_live_candidate.assignment set enabled=true`);
 assert.equal(sql(claim),'f'); // no real consent, despite configured rule
 sql(`insert into kits_autobid_live_candidate.live_authorization values('${rule}','${owner}',1,'${conn}','nad-1','live-bid-v1','66666666-6666-4666-8666-666666666666',true,clock_timestamp(),null)`);
 sql(`update kits_autobid_live_candidate.live_authorization set rule_revision=2`);assert.equal(sql(claim),'f');sql('update kits_autobid_live_candidate.live_authorization set rule_revision=1');
 sql(`update kits_autobid_live_candidate.live_authorization set product_id='nad-other'`);assert.equal(sql(claim),'f');sql("update kits_autobid_live_candidate.live_authorization set product_id='nad-1'");
 sql(`insert into kitsnode_member_private.deletion_access_blocks values('${owner}','99999999-9999-4999-8999-999999999999')`);assert.equal(sql(claim),'f');sql('delete from kitsnode_member_private.deletion_access_blocks');
 assert.equal(sql(claim.replace(',600,700)',',600,1010)')),'f');
 assert.equal(sql(`update kits_autobid_live_candidate.assignment set enabled=false;${claim}`),'f');sql('update kits_autobid_live_candidate.assignment set enabled=true');
 assert.equal(sql(`set role service_role;${claim}`),'t');assert.equal(sql(claim),'f');
 // Settings cannot change at the same revision, even through a privileged
 // accidental update. A valid edit increments revision and invalidates the
 // previously accepted consent, here rolled back after the assertion.
 sql(`do $$begin update kits_autobid_live_candidate.rule set group_id='grp-other' where id='${rule}';raise exception 'expected_revision_rejection';exception when check_violation then null;end$$`);
 sql(`do $$begin update kits_autobid_live_candidate.rule set max_change=10 where id='${rule}';raise exception 'expected_revision_rejection';exception when check_violation then null;end$$`);
 assert.equal(sql(`begin;update kits_autobid_live_candidate.rule set group_id='grp-other',revision=revision+1 where id='${rule}';select kits_autobid_live_candidate.guard('${rule}',2);rollback`),'f');
 sql(`update kits_autobid_live_candidate.attempt set tick_start=date_trunc('minute',clock_timestamp())-interval '2 minutes' where id='${attempt}'`);assert.equal(sql(consume),'f');sql(`update kits_autobid_live_candidate.attempt set tick_start=date_trunc('minute',clock_timestamp()) where id='${attempt}'`);
 assert.equal(sql(`begin;update kits_autobid_live_candidate.control set enabled=false;${consume};update kits_autobid_live_candidate.control set enabled=true;${consume};rollback`),'f\nf');
 assert.equal(sql(`begin;update kits_autobid_live_candidate.rule set enabled=false where id='${rule}';${consume};update kits_autobid_live_candidate.rule set enabled=true where id='${rule}';${consume};rollback`),'f\nf');
 const run=()=>asyncSql('psql',[...args,`set role service_role;${consume}`]).then(r=>r.stdout.trim());assert.deepEqual((await Promise.all([run(),run()])).sort(),['f','t']);assert.equal(sql(consume),'f');
 assert.equal(sql(`select kits_autobid_live_candidate.finish('${attempt}','applied')`),'f');assert.equal(sql(`select kits_autobid_live_candidate.finish('${attempt}','unconfirmed')`),'t');assert.equal(sql(claim),'f');assert.equal(sql(claim.replace(attempt,'77777777-7777-4777-8777-777777777777').replace(slot,'88888888-8888-4888-8888-888888888888')),'f');assert.equal(sql(`select state from kits_autobid_live_candidate.attempt where id='${attempt}'`),'unconfirmed');
 // Privileged fixture simulates a future verified outcome; a different UUID
 // still cannot create a second attempt during the DB-generated minute.
 if(sql(`select tick_start=date_trunc('minute',clock_timestamp()) from kits_autobid_live_candidate.attempt where id='${attempt}'`)==='t'){
  const next=claim.replace(attempt,'77777777-7777-4777-8777-777777777777').replace(slot,'88888888-8888-4888-8888-888888888888');
  assert.equal(sql(`begin;update kits_autobid_live_candidate.attempt set state='applied' where id='${attempt}';${next};rollback`),'f');
 }
});
test('two connections cannot register the same provider customer and product concurrently',async()=>{
 const c1='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',c2='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
 sql(`insert into kitsnode_ads_private.connections(id,user_id,status,write_verified,revision,customer_id) values('${c1}','${owner}','read_connected',true,1,'777'),('${c2}','${owner}','read_connected',true,1,'777')`);
 const add=(id,conn)=>`insert into kits_autobid_live_candidate.rule(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,window_start,window_end,max_bid,max_change) values('${id}','${owner}','${conn}','777',1,'cmp-777','grp-777','nad-777',clock_timestamp(),clock_timestamp()+interval '1 hour',1000,100) on conflict do nothing returning id`;
 const run=q=>asyncSql('psql',[...args,q]).then(r=>r.stdout.trim());
 const results=await Promise.all([run(add('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',c1)),run(add('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',c2))]);
 assert.equal(results.filter(Boolean).length,1);assert.equal(sql("select count(*) from kits_autobid_live_candidate.rule where customer_id='777' and product_id='nad-777'"),'1');
});
