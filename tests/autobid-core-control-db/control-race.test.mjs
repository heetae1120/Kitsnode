import test from 'node:test';import assert from 'node:assert/strict';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const socket=process.env.AUTOBID_CORE_DB_SOCKET;if(!socket?.includes('/autobid-core-db.'))throw Error('isolated_database_required');
const run=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56573','-d','postgres','-v','ON_ERROR_STOP=1','-c'],sql=async q=>(await run('psql',[...args,q],{timeout:9000})).stdout.trim();
const owner='22222222-2222-4222-8222-222222222222',admin='11111111-1111-4111-8111-111111111111',sid='44444444-4444-4444-8444-444444444444',ownerSid='55555555-5555-4555-8555-555555555555',scope='77777777-7777-4777-8777-777777777777';
async function wait(name){for(let i=0;i<80;i++){if(await sql(`select count(*) from pg_stat_activity where application_name='${name}' and wait_event='PgSleep'`)==='1')return;await new Promise(r=>setTimeout(r,20))}throw Error('lock not acquired')}
test('a queued old start cannot undo a newer stop',async()=>{
 const terms=await sql(`select (public.kits_autobid_live_consent_view_candidate('${owner}','${ownerSid}','${scope}')->'terms')::text`);
 await sql(`select public.kits_autobid_live_consent_change_candidate('${owner}','${ownerSid}','${scope}','accept',gen_random_uuid(),'${terms}'::jsonb,'autobid-live-draft-v2','f652e2edc24bfdd5c3ade674e7a91a14cedf692a7e44a0049f48bffdaeb8450c')`);
 const hold=sql(`set application_name='core_stop_hold';begin;select public.kits_autobid_core_control_candidate('${owner}','${ownerSid}',array['${admin}'::uuid],'${scope}','stop',gen_random_uuid(),null,null);select pg_sleep(0.7);commit`);await wait('core_stop_hold');
 const late=sql(`select coalesce(public.kits_autobid_core_control_candidate('${admin}','${sid}',array['${admin}'::uuid],'${scope}','start',gen_random_uuid(),1,5)::text,'null')`);
 await hold;assert.equal(await late,'null');assert.equal(await sql(`select running from kits_live_consent_candidate.core_state where scope_id='${scope}'`),'f');
});
