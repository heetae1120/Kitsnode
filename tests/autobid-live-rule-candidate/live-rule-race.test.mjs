import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const socket=process.env.AUTOBID_LIVE_RULE_SOCKET;if(!socket?.includes('/autobid-live-rule.'))throw Error('isolated_database_required');
const run=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56563','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await run('psql',[...args,q],{timeout:8000})).stdout.trim();
const u='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',conn='cccccccc-cccc-4ccc-8ccc-cccccccccccc',scope='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const pv='autobid-live-draft-v2',ph='f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c';
const revoke=`select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','revoke',gen_random_uuid(),NULL,'${pv}','${ph}') is not null`;
async function ready(app){for(let i=0;i<60;i++){if(await sql(`select count(*) from pg_stat_activity where application_name='${app}' and wait_event='PgSleep'`)==='1')return;await new Promise(r=>setTimeout(r,20))}throw Error('lock_not_acquired')}
test('revoke and disconnect fence an in-flight consent check',async()=>{
 await sql(`insert into auth.users(id,aud) values('${u}','authenticated');insert into auth.sessions(id,user_id) values('${sid}','${u}');insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${u}','read_connected',1,'123');insert into kits_live_consent_candidate.rule(id,owner_id,connection_id,connection_revision,account,campaign,ad_group,product,min_bid,max_bid,max_change,windows,active) values('${scope}','${u}','${conn}',1,'123','cmp-a','grp-a','nad-a',50,1000,10,'[{"day":0,"startMinute":0,"endMinute":1440,"pcRank":1,"mobileRank":2,"maxBid":900}]',true);update kits_live_consent_candidate.control set enabled=true;`);
 const t=await sql(`select (public.kits_autobid_live_consent_view_candidate('${u}','${sid}','${scope}')->'terms')::text`);
 const accept=await sql(`select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','accept',gen_random_uuid(),'${t}'::jsonb,'${pv}','${ph}') is not null`);assert.equal(accept,'t');
 const hold=sql(`set application_name='live_guard_hold';begin;select public.kits_autobid_live_consent_guard_candidate('${scope}',0);select pg_sleep(0.8);commit`);await ready('live_guard_hold');
 const before=Date.now();assert.equal(await sql(revoke),'t');assert.ok(Date.now()-before>300);await hold;
 assert.equal(await sql(`select public.kits_autobid_live_consent_guard_candidate('${scope}',0)`),'f');
 await sql(`select public.kits_autobid_live_consent_change_candidate('${u}','${sid}','${scope}','accept',gen_random_uuid(),'${t}'::jsonb,'${pv}','${ph}')`);
 assert.equal(await sql(`select public.kits_ads_disconnect('${u}','${conn}')`),'t');
 assert.equal(await sql(`select public.kits_autobid_live_consent_guard_candidate('${scope}',0)`),'f');
 assert.equal(await sql(`select jsonb_array_length(public.kits_autobid_live_consent_list_candidate('${u}','${sid}')->'scopes')`),'1');
 assert.equal(await sql(revoke),'t');
});
