import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const socket=process.env.AUTOBID_PROD_DB_SOCKET;
if(!socket?.includes('/autobid-prod-db.'))throw Error('isolated_database_required');
const exec=promisify(execFile),args=['-X','-qAt','-h',socket,'-p','56562','-d','postgres','-v','ON_ERROR_STOP=1','-c'];
const sql=async q=>(await exec('psql',[...args,q],{timeout:6000})).stdout.trim();
const u='11111111-1111-4111-8111-111111111111',s='33333333-3333-4333-8333-333333333333';
test('legacy withdrawal holding auth row cannot deadlock a scope list request',async()=>{
 await sql(`insert into auth.sessions(id,user_id) values('${s}','${u}')`);
 const hold=sql(`set application_name='autobid_list_withdraw_hold';begin;select 1 from auth.users where id='${u}' for update;select pg_sleep(0.8);select pg_advisory_xact_lock(hashtextextended('${u}',0));commit`);
 let ready=false;
 for(let i=0;i<60;i++){if(await sql("select count(*) from pg_stat_activity where application_name='autobid_list_withdraw_hold' and wait_event='PgSleep'")==='1'){ready=true;break}await new Promise(r=>setTimeout(r,20))}
 assert.equal(ready,true);
 const before=Date.now();assert.equal(await sql(`select coalesce(public.kits_autobid_live_consent_list_candidate('${u}','${s}')::text,'null')`),'null');assert.ok(Date.now()-before<650);
 await hold;
});
