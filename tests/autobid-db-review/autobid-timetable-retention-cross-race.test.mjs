import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
const socket=process.env.AUTOBID_RETENTION_SOCKET;
if(!socket?.includes('/autobid-timetable-retention.'))throw Error('isolated database required');
const args=['-X','-qAt','-h',socket,'-p','56555','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const run=q=>promisify(execFile)('psql',[...args,q],{timeout:8000});
const spawnSql=q=>{const p=spawn('psql',[...args,q]);let err='',out='';p.stderr.on('data',x=>err+=x);p.stdout.on('data',x=>out+=x);return new Promise(resolve=>p.on('close',code=>resolve({code,err,out})));};
test('administrator deletion during another owner timetable save fails closed',async()=>{
 const owner='22222222-2222-4222-8222-222222222222',actor='11111111-1111-4111-8111-111111111111',session='33333333-3333-4333-8333-333333333333',scope='55555555-5555-4555-8555-555555555555';
 await run(`insert into auth.sessions values('${session}','${actor}',null)`);
 const save=spawnSql(`begin;select public.kits_autobid_mock_timetable('${actor}','${session}',array['${actor}'::uuid],'${scope}','save',gen_random_uuid(),1,'[{"day":0,"startMinute":0,"endMinute":1440,"pcRank":2,"mobileRank":3,"maxBid":1000}]');select pg_sleep(1);commit`);
 await new Promise(r=>setTimeout(r,250));
 await assert.rejects(run(`delete from auth.users where id='${actor}'`),/autobid_member_busy|protected_admin_subjects_subject_id_fkey/);
 const saved=await save;assert.equal(saved.code,0);assert.match(saved.out,/"ok": true/);
 assert.equal((await run(`select count(*) from kits_autobid_schedule_private.scope where owner_id='${owner}'`)).stdout.trim(),'1');
});
test('simultaneous owner and assigned operator deletion has no deadlock',async()=>{
 const owner='22222222-2222-4222-8222-222222222222',actor='77777777-7777-4777-8777-777777777777',scope='55555555-5555-4555-8555-555555555555',operation='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 await run(`insert into auth.users(id,aud) values('${actor}','authenticated');insert into kits_autobid_schedule_private.assignment values('${actor}','${scope}',true);insert into kits_autobid_schedule_private.audit values('${operation}','${actor}','${scope}',0,'[]'::jsonb,1,clock_timestamp())`);
 // Force the opposite lock order used by the two retention paths: owner
 // removes audit before assignment; departing actor removes assignment first.
 const [a,b]=await Promise.all([
  spawnSql(`begin;select 1 from kits_autobid_schedule_private.audit where operation_id='${operation}' for update;select pg_sleep(0.5);delete from auth.users where id='${owner}';commit`),
  spawnSql(`begin;select 1 from kits_autobid_schedule_private.assignment where actor_id='${actor}' and scope_id='${scope}' for update;select pg_sleep(0.5);delete from auth.users where id='${actor}';commit`),
 ]);
 assert.ok(!`${a.err}\n${b.err}`.includes('deadlock detected'),`deadlock: ${a.err}\n${b.err}`);
 assert.ok(a.code===0||/autobid_retention_busy|could not obtain lock/.test(a.err),a.err);
 assert.ok(b.code===0||/autobid_retention_busy|could not obtain lock/.test(b.err),b.err);
 await run(`delete from auth.users where id in ('${owner}','${actor}')`);
 assert.equal((await run(`select count(*) from kits_autobid_schedule_private.scope where owner_id='${owner}'`)).stdout.trim(),'0');
 assert.equal((await run(`select count(*) from kits_autobid_schedule_private.assignment where actor_id='${actor}'`)).stdout.trim(),'0');
 assert.equal((await run(`select count(*) from kits_autobid_schedule_private.audit where actor_id='${actor}'`)).stdout.trim(),'0');
 assert.equal((await run(`select count(*) from kits_autobid_schedule_private.retained_audit where owner_pseudonym in ('${owner}','${actor}') or actor_pseudonym in ('${owner}','${actor}')`)).stdout.trim(),'0');
});
