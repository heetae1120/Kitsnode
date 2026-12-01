import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const socket=process.env.AUTOBID_RULE_ADMIN_SOCKET;if(!socket?.includes('/autobid-rule-admin.'))throw Error('isolated_database_required');
const run=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56564','-d','postgres','-v','ON_ERROR_STOP=1','-c'];const sql=async q=>(await run('psql',[...args,q],{timeout:8000})).stdout.trim();
const admin='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222',sid='44444444-4444-4444-8444-444444444444',conn='66666666-6666-4666-8666-666666666666',scope='77777777-7777-4777-8777-777777777777',proof='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const settings=JSON.stringify({minBid:50,maxBid:1000,maxChange:30,windows:[{day:0,startMinute:0,endMinute:1440,pcRank:1,mobileRank:2,maxBid:900}],allowConsent:true});
async function ready(){for(let i=0;i<60;i++){if(await sql("select count(*) from pg_stat_activity where application_name='admin_disconnect_hold' and wait_event='PgSleep'")==='1')return;await new Promise(r=>setTimeout(r,20))}throw Error('lock_not_acquired')}
test('connection change racing management fails closed',async()=>{
 await sql(`update auth.sessions set not_after=null where id='${sid}';insert into kits_live_consent_candidate.target_attestation values('${proof}','${admin}','${owner}','${conn}',1,'123','cmp-test','grp-test','nad-test',clock_timestamp()+interval '5 minutes',NULL)`);
 const hold=sql(`set application_name='admin_disconnect_hold';begin;update kitsnode_ads_private.connections set status='disconnected',revision=revision+1 where id='${conn}';select pg_sleep(0.8);commit`);await ready();
 const result=await sql(`select coalesce(public.kits_autobid_live_rule_save_candidate('${admin}','${sid}',array['${admin}'::uuid],'${owner}','${conn}','${scope}','${proof}',gen_random_uuid(),1,'${settings}'::jsonb)::text,'null')`);assert.equal(result,'null');await hold;
 assert.equal(await sql(`select revision from kits_live_consent_candidate.rule where id='${scope}'`),'1');assert.equal(await sql(`select used_operation is null from kits_live_consent_candidate.target_attestation where id='${proof}'`),'t');
});
test('same customer and product cannot receive competing rules through different connections',async()=>{
 const c1='10000000-0000-4000-8000-000000000001',c2='10000000-0000-4000-8000-000000000002',p1='20000000-0000-4000-8000-000000000001',p2='20000000-0000-4000-8000-000000000002',r1='30000000-0000-4000-8000-000000000001',r2='30000000-0000-4000-8000-000000000002';
 await sql(`insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${c1}','${owner}','read_connected',1,'123'),('${c2}','${owner}','read_connected',1,'123');insert into kits_live_consent_candidate.target_attestation values('${p1}','${admin}','${owner}','${c1}',1,'123','cmp-a','grp-a','nad-race',clock_timestamp()+interval '5 minutes',NULL),('${p2}','${admin}','${owner}','${c2}',1,'123','cmp-a','grp-a','nad-race',clock_timestamp()+interval '5 minutes',NULL)`);
 const create=(c,p,r)=>sql(`select coalesce(public.kits_autobid_live_rule_save_candidate('${admin}','${sid}',array['${admin}'::uuid],'${owner}','${c}','${r}','${p}',gen_random_uuid(),-1,'${settings}'::jsonb)::text,'null')`);
 const result=await Promise.all([create(c1,p1,r1),create(c2,p2,r2)]);assert.equal(result.filter(x=>x!=='null').length,1);
 assert.equal(await sql("select count(*) from kits_live_consent_candidate.rule where account='123' and product='nad-race'"),'1');
 assert.equal(await sql(`select count(*) from kits_live_consent_candidate.target_attestation where id in ('${p1}','${p2}') and used_operation is not null`),'1');
});
