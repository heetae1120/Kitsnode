import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';
const socket=process.env.FOUNDATION_SOCKET;if(!socket?.includes('/autobid-foundation.'))throw Error('isolated_database_required');
const sql=q=>execFileSync('psql',['-X','-qAt','-h',socket,'-p','56493','-d','postgres','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
test('disabled review foundation installs with no user, service, or public runtime access',()=>{
 assert.equal(sql('select enabled from kits_autobid_live_private.control'),'f');
 assert.equal(sql('select count(*) from kits_autobid_live_private.rule'),'0');assert.equal(sql('select count(*) from kits_autobid_live_private.live_authorization'),'0');assert.equal(sql('select count(*) from kits_autobid_live_private.attempt'),'0');
 assert.equal(sql("select has_schema_privilege('service_role','kits_autobid_live_private','usage')"),'f');
 assert.equal(sql("select has_function_privilege('service_role','kits_autobid_live_private.reserve_timed(uuid,uuid,uuid,bigint,bigint)','execute')"),'f');
 assert.equal(sql("select has_function_privilege('anon','kits_autobid_live_private.reserve_timed(uuid,uuid,uuid,bigint,bigint)','execute')"),'f');
 assert.equal(sql("select has_table_privilege('authenticated','kits_autobid_live_private.attempt','select')"),'f');
 assert.equal(sql("select exists(select 1 from pg_indexes where schemaname='kits_autobid_live_private' and indexname='live_attempt_one_per_ten_minute_rule_review')"),'t');
 assert.equal(sql('select enabled from kits_autobid_schedule_private.mock_control'),'t');
});
test('transactional removal rollback restores foundation without altering mock state',()=>{
 sql('begin;drop schema kits_autobid_live_private cascade;rollback');
 assert.equal(sql("select to_regclass('kits_autobid_live_private.attempt') is not null"),'t');assert.equal(sql('select enabled from kits_autobid_schedule_private.mock_control'),'t');
});
