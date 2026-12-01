import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
const socket=process.env.AUTOBID_RACE_SOCKET;
if(!socket?.includes('/autobid-timetable-race.'))throw Error('isolated database required');
const args=['-X','-qAt','-h',socket,'-p','56549','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=promisify(execFile);
const run=q=>sql('psql',[...args,q],{timeout:8000});
const owner='22222222-2222-4222-8222-222222222222',conn='44444444-4444-4444-8444-444444444444';
test('disconnect and timetable locking',async()=>{
 const disconnect=spawn('psql',[...args,`begin;select 1 from kitsnode_ads_private.connections where id='${conn}' for update;select pg_sleep(1);select public.kits_ads_disconnect('${owner}','${conn}');commit`]);
 let out='';disconnect.stderr.on('data',x=>{out+=x});
 await new Promise(r=>setTimeout(r,250));
 const timetable=run("select public.kits_autobid_mock_timetable('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333',array['11111111-1111-4111-8111-111111111111'::uuid],'55555555-5555-4555-8555-555555555555','load')").catch(e=>e);
 const code=await new Promise(r=>disconnect.on('close',r));const result=await timetable;
 if(process.env.AUTOBID_RACE_FIXED==='yes'){
  assert.equal(code,0,out);assert.equal(result.stdout.trim(),'');
 }else assert.ok((code!==0&&out.includes('deadlock detected'))||String(result?.stderr||'').includes('deadlock detected'),'expected actual PostgreSQL deadlock');
});
