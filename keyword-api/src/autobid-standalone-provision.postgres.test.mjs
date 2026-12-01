import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {provisionAdminStandalone} from '../../scripts/provision-admin-standalone.mjs';

test('new-project provision dry run, full DDL rollback, atomic install and replay refusal use actual production sources',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const administrator=randomUUID();await pool.query('INSERT INTO auth.users(id) VALUES($1)',[administrator]);
 const absent=async()=>assert.equal((await pool.query("SELECT to_regnamespace('kitsnode_member_private') IS NULL AND to_regnamespace('kitsnode_autobid_admin') IS NULL AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='kitsnode_autobid_config_server') AS absent")).rows[0].absent,true);
 const input={pool,trustedAdminActorId:administrator};
 const review=await provisionAdminStandalone(input);
 assert.equal(review.ok,true,JSON.stringify(review));assert.equal(review.phase,'dry_run');assert.equal(review.manifest.length,6);await absent();
 await pool.query('CREATE TABLE public.unrelated_fixture(id integer)');
 assert.equal((await provisionAdminStandalone({...input,apply:true})).phase,'blocked');await absent();await pool.query('DROP TABLE public.unrelated_fixture');
 const broken=await provisionAdminStandalone({...input,apply:true,loadSources:async()=>Promise.all(review.manifest.map(async({source},index)=>({source,sql:await readFile(new URL(`../../${source}`,import.meta.url),'utf8')+(index===5?'\nSELECT nonexistent_provision_fixture_function();':'')})))});
 assert.equal(broken.phase,'failed');assert.equal(broken.ok,false);await absent();
 const applied=await provisionAdminStandalone({...input,apply:true});
 assert.equal(applied.ok,true,JSON.stringify(applied));assert.equal(applied.phase,'applied');assert.deepEqual(applied.manifest,review.manifest);
 const state=(await pool.query(`SELECT (SELECT ready FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton) AS ready,
  (SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton) AS enabled,
  (SELECT rolcanlogin FROM pg_roles WHERE rolname='kitsnode_autobid_config_server') AS login,
  (SELECT count(*) FROM auth.sessions) AS sessions,
  (SELECT source_manifest FROM kitsnode_member_private.deployment_profile WHERE singleton) AS manifest`)).rows[0];
 assert.equal(state.ready,false);assert.equal(state.enabled,false);assert.equal(state.login,false);assert.equal(state.sessions,'0');assert.equal(Object.keys(state.manifest).length,6);
 assert.equal((await pool.query('SELECT count(*) FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[administrator])).rows[0].count,'1');
 const repeated=await provisionAdminStandalone({...input,apply:true});assert.equal(repeated.ok,false);assert.equal(repeated.phase,'blocked');
 assert.equal((await pool.query('SELECT source_manifest FROM kitsnode_member_private.deployment_profile WHERE singleton')).rows[0].source_manifest[review.manifest[0].source],review.manifest[0].sha256);
});
