import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {inspectExecutionWorkerReadiness} from './autobid-worker-readiness.mjs';
import {inspectReviewedRankSource} from './autobid-observed-source-readiness.mjs';

test('worker readiness accepts only the exact reviewed optional rank helper, never broader worker privileges',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:3});await assertIsolatedAutobidPool(pool);const role='rank_probe_'+randomUUID().replaceAll('-','');let runtime;
 t.after(async()=>{await runtime?.end();await pool.query('DROP ROLE '+role);await pool.end();});
 await pool.query('CREATE ROLE '+role+' LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; GRANT kitsnode_autobid_execution_worker TO '+role);const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;runtime=new pg.Pool({connectionString:uri.href,max:2});
 assert.equal((await inspectExecutionWorkerReadiness({pool:runtime})).ready,true,'legacy worker remains usable without rank source');
 assert.equal((await inspectExecutionWorkerReadiness({pool:runtime,observedRankEnabled:true})).ready,false,'observed mode requires installed reviewed helper');
 await pool.query(await readFile(new URL('../../supabase/migrations/20261204021355_autobid_advertising_profiles.sql',import.meta.url),'utf8'));
 await pool.query(await readFile(new URL('../../supabase/migrations/20261204023703_autobid_rank_observation_source.sql',import.meta.url),'utf8'));
 assert.equal((await inspectReviewedRankSource(pool,{required:true})).valid,true);
 assert.equal((await inspectExecutionWorkerReadiness({pool:runtime})).ready,true,'reviewed optional source does not break existing legacy worker');
 assert.equal((await inspectExecutionWorkerReadiness({pool:runtime,observedRankEnabled:true})).ready,true);
 for(const table of ['advertising_profiles','rank_collector_challenges','rank_collector_observations'])await assert.rejects(runtime.query('SELECT * FROM kitsnode_autobid_admin.'+table),/permission denied/);
 await pool.query('GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.rank_observation_worker(uuid,jsonb,integer) TO authenticated');assert.equal((await inspectExecutionWorkerReadiness({pool:runtime})).ready,false);await pool.query('REVOKE EXECUTE ON FUNCTION kitsnode_autobid_admin.rank_observation_worker(uuid,jsonb,integer) FROM authenticated');
 await pool.query("CREATE FUNCTION kitsnode_autobid_admin.unreviewed_rank_helper() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT true';REVOKE ALL ON FUNCTION kitsnode_autobid_admin.unreviewed_rank_helper() FROM PUBLIC;GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.unreviewed_rank_helper() TO kitsnode_autobid_execution_worker");assert.equal((await inspectExecutionWorkerReadiness({pool:runtime})).ready,false);await pool.query('DROP FUNCTION kitsnode_autobid_admin.unreviewed_rank_helper()');
 assert.equal((await inspectExecutionWorkerReadiness({pool:runtime,observedRankEnabled:true})).ready,true);
});
