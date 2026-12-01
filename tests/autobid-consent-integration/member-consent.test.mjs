import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const socket=process.env.AUTOBID_CONSENT_SOCKET;if(!socket?.includes('/autobid-consent.'))throw Error('isolated database required');
const exec=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56559','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await exec('psql',[...args,q],{timeout:10000})).stdout.trim();
const actor='11111111-1111-4111-8111-111111111111',owner='22222222-2222-4222-8222-222222222222',sid='33333333-3333-4333-8333-333333333333',ownerSid='12121212-1212-4212-8212-121212121212',scope='55555555-5555-4555-8555-555555555555',conn='44444444-4444-4444-8444-444444444444';
const policy="'synthetic-shadow-v1','f09717530b4aad7492bfd24c131adc75019ca5ccd908ed3059795c45d484e170'";
const call=(user,session,action,operation,version=policy,rev=null)=>`select coalesce(public.autobid_test_member_consent('${user}','${session}','${scope}','${action}','${operation}',${action==='accept'?(rev??`(select revision from kits_autobid_schedule_private.scope where id='${scope}')`):'null'},${version})::text,'null')`;
const id=()=>crypto.randomUUID();
const start=`select public.kits_formal_mock_control('${actor}','${sid}',array['${actor}'::uuid],true,gen_random_uuid())`;
const init=async()=>{await sql(`delete from kitsnode_member_private.deletion_access_blocks where subject_id='${owner}';update kitsnode_ads_private.connections set status='read_connected' where id='${conn}';insert into auth.sessions(id,user_id) values('${ownerSid}','${owner}') on conflict(id) do update set user_id='${owner}',not_after=null;truncate kits_autobid_schedule_private.mock_claim;${start}`)};
const revision=async()=>Number(await sql(`select revision from kits_autobid_schedule_private.scope where id='${scope}'`));
const claim=async(rev)=>JSON.parse(await sql(`select coalesce(public.kits_formal_mock_claim(gen_random_uuid(),'${scope}',${rev})::text,'null')`));
test('real session shape and owner checks gate explicit mock-only acceptance',async()=>{
 await init();
 assert.equal(await sql(`select has_function_privilege('anon','public.autobid_test_member_consent(uuid,uuid,uuid,text,uuid,bigint,text,text)','execute')`),'f');
 assert.equal(await sql(`select has_function_privilege('authenticated','public.autobid_test_member_consent(uuid,uuid,uuid,text,uuid,bigint,text,text)','execute')`),'f');
 assert.equal(await sql(call(actor,sid,'accept',id())),'null');
 assert.equal(await sql(call(owner,sid,'accept',id())),'null');
 assert.equal(await sql(call(owner,ownerSid,'accept',id(),"'different','f09717530b4aad7492bfd24c131adc75019ca5ccd908ed3059795c45d484e170'")),'null');
 assert.equal(await claim(await revision()),null);
 const op=id(), acceptedRevision=await revision();let r=JSON.parse(await sql(call(owner,ownerSid,'accept',op,policy,acceptedRevision)));assert.equal(r.ok,true);assert.equal(r.execution,'disabled');assert.equal(r.replayed,false);
 assert.ok(await claim(await revision()));
 r=JSON.parse(await sql(call(owner,ownerSid,'accept',op,policy,acceptedRevision)));assert.equal(r.replayed,true);
 assert.equal(await sql(`select count(*) from kits_autobid_schedule_private.test_consent_events`),'1');
});
test('revoke during claim fences old work, including stale accept replay and reconsent',async()=>{
 const old=JSON.parse(await sql(`select json_build_object('claimId',id,'tickMs',tick_ms,'revision',revision)::text from kits_autobid_schedule_private.mock_claim where scope_id='${scope}'`));
 const [acceptOp,acceptedRevision]=(await sql(`select operation_id||':'||expected_revision from kits_autobid_schedule_private.test_consent_events where action='accept'`)).split(':');
 assert.equal(JSON.parse(await sql(call(owner,ownerSid,'revoke',id()))).ok,true);
 assert.equal(JSON.parse(await sql(call(owner,ownerSid,'accept',acceptOp,policy,Number(acceptedRevision)))).replayed,true);
 assert.equal(await claim(await revision()),null);
 assert.equal(JSON.parse(await sql(call(owner,ownerSid,'accept',id()))).ok,true);
 const result=JSON.stringify({status:'shadow_only',execution:'disabled',currentBid:600,proposedBid:610,blockers:[]});
 assert.equal(await sql(`select public.kits_formal_mock_append('${old.claimId}','${scope}',${old.revision},${old.tickMs},'${result}'::jsonb)`),'f');
});
test('expired session, deletion reservation and changed connection cannot authorize acceptance',async()=>{
 await sql(`update auth.sessions set not_after=clock_timestamp()-interval '1 minute' where id='${ownerSid}'`);
 assert.equal(await sql(call(owner,ownerSid,'revoke',id())),'null');
 await sql(`update auth.sessions set not_after=null where id='${ownerSid}';insert into kitsnode_member_private.deletion_access_blocks values('${owner}',gen_random_uuid())`);
 assert.equal(await sql(call(owner,ownerSid,'accept',id())),'null');
 await sql(`delete from kitsnode_member_private.deletion_access_blocks where subject_id='${owner}';update kitsnode_ads_private.connections set status='disconnected' where id='${conn}'`);
 assert.equal(await sql(call(owner,ownerSid,'accept',id())),'null');
 // Withdrawal remains available to the authenticated owner when disconnected.
 assert.equal(JSON.parse(await sql(call(owner,ownerSid,'revoke',id()))).ok,true);
});
test('stale displayed target revision is rejected and target mutation invalidates existing consent',async()=>{
 await init();const before=await revision();
 await sql(`update kits_autobid_schedule_private.scope set revision=revision+1 where id='${scope}'`);
 assert.equal(await sql(call(owner,ownerSid,'accept',id(),policy,before)),'null');
 assert.equal(JSON.parse(await sql(call(owner,ownerSid,'accept',id()))).ok,true);
 await sql(`update kits_autobid_schedule_private.scope set product_id='nad-changed' where id='${scope}'`);
 assert.equal(await claim(await revision()),null);
});
