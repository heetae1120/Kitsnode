import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const sock=process.env.LIVE_DRAFT_SOCKET;if(!sock?.includes('/autobid-live-draft.'))throw Error('isolated_db_required');
const exec=promisify(execFile),owner='11111111-1111-4111-8111-111111111111',other='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',conn='22222222-2222-4222-8222-222222222222',scope='33333333-3333-4333-8333-333333333333',session='44444444-4444-4444-8444-444444444444',otherSession='55555555-5555-4555-8555-555555555555',operation='66666666-6666-4666-8666-666666666666',policy='autobid-live-draft-v1',hash='6adbd8478f6b2e9fffe5f338e3e73ddd4e5daf2eb48f7b5365d851d5dd185b3f';
async function sql(q){return (await exec('psql',['-X','-qAt','-h',sock,'-p','56508','-d','postgres','-v','ON_ERROR_STOP=1','-c',q],{timeout:6000})).stdout.trim()}
const call=(who,sid,op=operation,action='accept',rev=3,version=policy)=>`set role authenticated;set request.jwt.claim.sub='${who}';set request.jwt.claims='{"session_id":"${sid}"}';select public.autobid_live_draft_candidate('${op}','${scope}','${action}',${rev},'${version}','${hash}')`;
test('draft stays OFF until enabled, requires active owner and current rule, and retains only idempotent draft records',async()=>{
 await sql(`insert into auth.users(id,aud) values('${owner}','authenticated'),('${other}','authenticated');insert into auth.sessions values('${session}','${owner}',null),('${otherSession}','${other}',null);insert into kitsnode_ads_private.connections(id,user_id,status,revision,customer_id) values('${conn}','${owner}','read_connected',1,'123');insert into kits_autobid_durable_candidate.scope(id,owner_id,connection_id,customer_id,connection_revision,campaign_id,group_id,product_id,policy_version,policy_hash,rule_revision,consent,running,rule_configured,timed_strategy) values('${scope}','${owner}','${conn}','123',1,'cmp-1','grp-1','nad-1','mock-only-v1','0000000000000000000000000000000000000000000000000000000000000000',3,true,false,true,'{"version":1,"timezone":"Asia/Seoul","windows":[]}'::jsonb)`);
 assert.equal(await sql(call(owner,session)),'');await sql('update kits_autobid_durable_candidate.live_draft_gate set enabled=true');
 assert.equal(await sql(call(other,otherSession)),'');assert.equal(await sql(call(owner,otherSession)),'');assert.equal(await sql(call(owner,session,operation,'accept',2)),'');assert.equal(await sql(call(owner,session,operation,'accept',3,'mock-only-v1')),'');
 assert.match(await sql(call(owner,session)),/draft_only/);assert.match(await sql(call(owner,session)),/draft_only/);assert.equal(await sql('select count(*) from kits_autobid_durable_candidate.live_draft_event'),'1');
 assert.equal(await sql(call(owner,session,operation,'revoke')),'');
 await sql(`insert into kitsnode_member_private.deletion_access_blocks(subject_id,request_id) values('${owner}','77777777-7777-4777-8777-777777777777')`);
 assert.equal(await sql(call(owner,session,'88888888-8888-4888-8888-888888888888','revoke')),'');
 await sql(`delete from kitsnode_member_private.deletion_access_blocks where subject_id='${owner}'`);
 assert.match(await sql(call(owner,session,'88888888-8888-4888-8888-888888888888','revoke')),/draft_only/);
 assert.equal(await sql('select active from kits_autobid_durable_candidate.live_draft_state'),'f');
 await exec('pg_ctl',['-D',process.env.LIVE_DRAFT_DATA,'restart','-m','fast','-o',`-p 56508 -k ${sock} -c listen_addresses=`],{timeout:10000});
 assert.equal(await sql('select count(*) from kits_autobid_durable_candidate.live_draft_event'),'2');assert.equal(await sql('select active from kits_autobid_durable_candidate.live_draft_state'),'f');
 await sql(`delete from auth.sessions where id='${session}'`);assert.equal(await sql(call(owner,session,'99999999-9999-4999-8999-999999999999')),'');
 assert.equal(await sql("select has_table_privilege('authenticated','kits_autobid_durable_candidate.live_draft_event','select')"),'f');
 await assert.rejects(sql(`delete from auth.users where id='${owner}'`),/cleanup_required/);
 await assert.rejects(sql(`update auth.users set deleted_at=clock_timestamp() where id='${owner}'`),/cleanup_required/);
 assert.equal(await sql(`select public.autobid_live_draft_mock_scrub('${owner}')`),'t');
 assert.equal(await sql('select count(*) from kits_autobid_durable_candidate.live_draft_state'),'0');
 assert.equal(await sql('select count(*) from kits_autobid_durable_candidate.live_draft_event'),'0');
 assert.equal(await sql('select count(*) from kits_autobid_durable_candidate.live_draft_retained_event'),'2');
 assert.equal(await sql(`select count(*) from kits_autobid_durable_candidate.live_draft_retained_event where owner_pseudonym='${owner}' or id='${operation}'`),'0');
 await sql(`delete from auth.users where id='${owner}'`);
});
