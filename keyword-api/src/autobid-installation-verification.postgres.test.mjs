import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {verifyAdminInstallation} from '../../scripts/verify-admin-installation.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';

test('post-installation inspection verifies exact immutable sources and refuses activation or changed profile',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);
 const administrator=randomUUID(),manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));
 const originalRegistry=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 const originalSubjects=(await pool.query('SELECT subject_id FROM kitsnode_member_private.protected_admin_subjects')).rows.map(x=>x.subject_id);
 const originalManifest=(await pool.query('SELECT source_manifest FROM kitsnode_member_private.deployment_profile WHERE singleton')).rows[0].source_manifest;
 const unusedBefore=(await pool.query('SELECT NOT EXISTS(SELECT 1 FROM kitsnode_autobid_execution.rules WHERE running) AND NOT EXISTS(SELECT 1 FROM kitsnode_autobid_execution.attempts) AS ok')).rows[0].ok;
 t.after(async()=>{try{await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects');for(const subject of originalSubjects)await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[subject]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[originalRegistry.ready,originalRegistry.version]);await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb WHERE singleton',[JSON.stringify(originalManifest)]);await pool.query('DELETE FROM auth.users WHERE id=$1',[administrator]);}finally{await pool.end();}});
 await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects');
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[administrator]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[administrator]);
 await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false,version=1 WHERE singleton');await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb WHERE singleton',[JSON.stringify(manifest)]);
 const verified=await verifyAdminInstallation({pool,trustedAdminActorId:administrator});assert.equal(verified.ok,unusedBefore,JSON.stringify(verified));assert.equal(verified.checks.profile_manifest,true);assert.equal(verified.checks.designated_administrator,true);assert.equal(JSON.stringify(verified).includes(administrator),false);
 await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true WHERE singleton');const activated=await verifyAdminInstallation({pool,trustedAdminActorId:administrator});assert.equal(activated.ok,false);assert.equal(activated.checks.administrator_disabled,false);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false WHERE singleton');
 await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb WHERE singleton',[JSON.stringify({...manifest,extra:'a'.repeat(64)})]);const changed=await verifyAdminInstallation({pool,trustedAdminActorId:administrator});assert.equal(changed.ok,false);assert.equal(changed.checks.profile_manifest,false);assert.equal((await pool.query('SHOW transaction_read_only')).rows[0].transaction_read_only,'off');
});
