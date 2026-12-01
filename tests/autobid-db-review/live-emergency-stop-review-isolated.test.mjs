import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync,execFile} from 'node:child_process';import {promisify} from 'node:util';
const socket=process.env.FOUNDATION_SOCKET;if(!socket?.includes('/autobid-foundation.'))throw Error('isolated_database_required');const args=['-X','-qAt','-h',socket,'-p','56493','-d','postgres','-v','ON_ERROR_STOP=1','-c'];const sql=q=>execFileSync('psql',[...args,q],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();const run=promisify(execFile);
test('mock stop atomically stops live, and mock resume never starts live',()=>{
 sql('update kits_autobid_live_private.control set enabled=true');assert.equal(sql('select generation from kits_autobid_live_private.control'),'1');
 sql('update kits_autobid_schedule_private.mock_control set enabled=false');assert.equal(sql('select enabled from kits_autobid_live_private.control'),'f');assert.equal(sql('select generation from kits_autobid_live_private.control'),'2');
 sql('update kits_autobid_schedule_private.mock_control set enabled=true');assert.equal(sql('select enabled from kits_autobid_live_private.control'),'f');
 assert.equal(sql("select has_function_privilege('service_role','kits_autobid_live_private.stop_from_mock_control()','execute')"),'f');
});
test('stop waits for in-progress live lock and ends disabled',async()=>{
 sql('update kits_autobid_live_private.control set enabled=true');
 const first=run('psql',[...args,'begin;select enabled from kits_autobid_live_private.control where id for update;select pg_sleep(0.6);commit']);
 // Test-only synchronization; the production path has no sleep.
 await new Promise(r=>setTimeout(r,100));const second=run('psql',[...args,'update kits_autobid_schedule_private.mock_control set enabled=false']);await Promise.all([first,second]);
 assert.equal(sql('select enabled from kits_autobid_live_private.control'),'f');
});
