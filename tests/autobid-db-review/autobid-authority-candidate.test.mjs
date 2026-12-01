import test from 'node:test';import assert from 'node:assert/strict';import {execFile,spawn} from 'node:child_process';import {promisify} from 'node:util';
const {MOCK_AUTHORITY_SOCKET:s,MOCK_AUTHORITY_PORT:p}=process.env;if(!s?.includes('/autobid-authority.')||p!=='56476')throw Error('isolated database required');
const args=['-X','-qAt','-h',s,'-p',p,'-d','postgres','-v','ON_ERROR_STOP=1','-c'],run=promisify(execFile);const sql=async q=>(await run('psql',[...args,q],{timeout:6000})).stdout.trim();
const owner='11111111-1111-4111-8111-111111111111',operator='22222222-2222-4222-8222-222222222222',sid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',scope='cccccccc-cccc-4ccc-8ccc-cccccccccccc',conn='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const start=(id='dddddddd-dddd-4ddd-8ddd-dddddddddddd')=>`public.autobid_durable_candidate_operator_control('${operator}','${sid}',array['${operator}'::uuid],'${id}','${scope}','start','{"expectedControlVersion":0}'::jsonb)`;
test('operator start requires service, active session and locked exact ready registry',async()=>{
 await sql(`insert into auth.users(id,aud) values('${owner}','authenticated'),('${operator}','authenticated');insert into auth.sessions values('${sid}','${operator}',null);insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${owner}','read_connected',1,'123');insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,consent,rule_revision,rule_configured) values('${scope}','${owner}','${conn}','123',1,'cmp-1','grp-1','nad-1','mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',true,0,true);insert into kitsnode_member_private.protected_admin_subjects(subject_id) values('${operator}')`);
 assert.equal(await sql("select has_function_privilege('authenticated','public.autobid_durable_candidate_operator_control(uuid,uuid,uuid[],uuid,uuid,text,jsonb)','execute')"),'f');
 await assert.rejects(sql(`select ${start()}`),/operator_registry_unavailable/);
 await sql('update kitsnode_member_private.protected_admin_registry_state set ready=true');
 await assert.rejects(sql(`select public.autobid_durable_candidate_operator_control('${operator}','${sid}',array['${owner}'::uuid],'dddddddd-dddd-4ddd-8ddd-dddddddddddd','${scope}','start','{"expectedControlVersion":0}')`),/operator_registry_unavailable/);
 const denied=await sql(`begin;set local role authenticated;select set_config('request.jwt.claim.sub','${operator}',true);select set_config('request.jwt.claims','{"session_id":"${sid}"}',true);select public.autobid_durable_candidate_control('dddddddd-dddd-4ddd-8ddd-dddddddddddd','${scope}','start','{"expectedControlVersion":0}');commit`);assert.doesNotMatch(denied,/"result": true/);
 assert.match(await sql(`select ${start()}`),/"result": true/);
 await sql(`update kits_autobid_durable_candidate.scope set running=false,control_version=0;delete from auth.sessions where id='${sid}'`);
 assert.doesNotMatch(await sql(`select ${start('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')}`),/"result": true/);
});
test('registry update waits for an in-flight operator transaction',async()=>{
 await sql(`insert into auth.sessions values('${sid}','${operator}',null)`);
 const child=spawn('psql',[...args,`begin;select ${start('ffffffff-ffff-4fff-8fff-ffffffffffff')};select pg_sleep(1.2) /*authority_lock_test*/;commit`]);let err='';child.stderr.on('data',x=>err+=x);const done=new Promise((resolve,reject)=>child.on('close',n=>n===0?resolve():reject(Error(err))));
 let seen=false;for(let i=0;i<60;i++){if(await sql("select count(*) from pg_stat_activity where pid<>pg_backend_pid() and wait_event='PgSleep' and query like '%authority_lock_test%'")==='1'){seen=true;break}await new Promise(r=>setTimeout(r,20))}assert.ok(seen);
 const t=Date.now();await sql('update kitsnode_member_private.protected_admin_registry_state set ready=false');assert.ok(Date.now()-t>500);await done;
 await assert.rejects(sql(`select ${start('12121212-1212-4212-8212-121212121212')}`),/operator_registry_unavailable/);
});
test('owner cleanup never changes shared operator registry or leaves bridge rows',async()=>{
 assert.equal(await sql('select count(*) from kits_autobid_durable_candidate.operator'),'0');
 await sql(`select kits_autobid_durable_candidate.scrub_member('${owner}')`);
 assert.equal(await sql(`select count(*) from kits_autobid_durable_candidate.scope where owner_id='${owner}'`),'0');
 assert.equal(await sql(`select count(*) from kitsnode_member_private.protected_admin_subjects where subject_id='${operator}'`),'1');
 assert.equal(await sql('select count(*) from kits_autobid_durable_candidate.operator'),'0');
});
