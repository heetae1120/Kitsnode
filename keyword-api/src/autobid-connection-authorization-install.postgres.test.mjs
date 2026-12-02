import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
import {createRuntimeCredentials} from './autobid-runtime-credentials.mjs';
import {installManagedConnection} from '../../scripts/install-managed-connection.mjs';
import {installConnectionAuthorization} from '../../scripts/install-connection-authorization.mjs';

test('connection authorization install preserves original receipt and reviews all six baseline contracts, exact source, catalog receipt and narrow ACLs',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:3});await assertIsolatedAutobidPool(pool);
 const previous=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 const admin=randomUUID(),manifest=Object.fromEntries((await readStandaloneSourceManifest()).map(x=>[x.source,x.sha256]));
 t.after(async()=>{try{await pool.query('DROP FUNCTION IF EXISTS kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid); DROP TABLE IF EXISTS kitsnode_member_private.connection_authorization_installation; DROP FUNCTION IF EXISTS kitsnode_autobid_admin.managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid); DROP TABLE IF EXISTS kitsnode_member_private.managed_connection_installation');await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[previous.ready,previous.version]);await pool.query('DELETE FROM auth.users WHERE id=$1',[admin]);await pool.query('DROP ROLE IF EXISTS kitsnode_autobid_runtime');}finally{await pool.end();}});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb',[JSON.stringify(manifest)]);
 const credentials=await createRuntimeCredentials({pool,trustedProjectRef:'example',sourceConnectionUrl:process.env.KITS_AUTOBID_TEST_DB_URL,storeSecret:async()=>({commit:async()=>{},rollback:async()=>{}})});assert.equal(credentials.phase,'created');
 await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const base={pool,trustedAdminActorId:admin,runtimeOperationId:credentials.operationId},before=(await pool.query('SELECT * FROM kitsnode_member_private.deployment_profile')).rows;
 // Hosted Supabase's installer has object ownership and CREATEROLE, but is
 // not a superuser and cannot SET ROLE despite group membership.
 const installerRole='managed_owner_'+randomUUID().replaceAll('-','');
 await pool.query('CREATE ROLE '+installerRole+' LOGIN INHERIT NOSUPERUSER BYPASSRLS CREATEROLE CREATEDB');
 const ownership=(await pool.query("SELECT format('ALTER SCHEMA %I OWNER TO %I',nspname,$1::text) AS sql FROM pg_namespace WHERE nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') UNION ALL SELECT format('ALTER %s %s OWNER TO %I',CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,c.oid::regclass,$1::text) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') AND c.relkind IN('r','p','S') UNION ALL SELECT format('ALTER FUNCTION %s OWNER TO %I',p.oid::regprocedure,$1::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution') OR n.nspname='public' AND p.proname IN('kits_customer_withdraw_direct','kits_customer_withdraw_before_autobid_retention')",[installerRole])).rows;
 for(const item of ownership)await pool.query(item.sql);
 await pool.query('GRANT kitsnode_autobid_config_server TO '+installerRole+' WITH ADMIN TRUE, INHERIT FALSE, SET FALSE');
 const installerUri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);installerUri.username=installerRole;
 const restrictedOwner=new pg.Pool({connectionString:installerUri.href,max:2});t.after(()=>restrictedOwner.end());
 assert.equal((await restrictedOwner.query("SELECT pg_has_role(current_user,'kitsnode_autobid_config_server','MEMBER') AS member")).rows[0].member,true);
 await assert.rejects(restrictedOwner.query('SET ROLE kitsnode_autobid_config_server'),error=>error.code==='42501');
 const originalPreview=await installManagedConnection({...base,pool:restrictedOwner});assert.equal(originalPreview.phase,'preview',JSON.stringify(originalPreview));
 assert.equal((await installManagedConnection({...base,pool:restrictedOwner,apply:true,expectedSourceSha256:originalPreview.sourceSha256})).phase,'applied');
 const originalReceipt=(await pool.query('SELECT * FROM kitsnode_member_private.managed_connection_installation')).rows;
 const restrictedPreview=await installConnectionAuthorization({...base,pool:restrictedOwner});
 assert.equal(restrictedPreview.phase,'preview',JSON.stringify(restrictedPreview));
 base.pool=restrictedOwner;
 const preview=await installConnectionAuthorization(base);assert.equal(preview.phase,'preview',JSON.stringify(preview));assert.equal(preview.checks.baseline_catalog,true);
 assert.equal((await pool.query("SELECT to_regprocedure('kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)') AS value")).rows[0].value,null);
 assert.equal((await installConnectionAuthorization({...base,apply:true,expectedSourceSha256:'a'.repeat(64)})).phase,'blocked');
 const installed=await installConnectionAuthorization({...base,apply:true,expectedSourceSha256:preview.sourceSha256});assert.equal(installed.phase,'applied',JSON.stringify(installed));
 assert.equal((await installConnectionAuthorization(base)).phase,'verified');assert.deepEqual((await pool.query('SELECT * FROM kitsnode_member_private.deployment_profile')).rows,before);assert.deepEqual((await pool.query('SELECT * FROM kitsnode_member_private.managed_connection_installation')).rows,originalReceipt);
 const rights=(await pool.query("SELECT has_function_privilege('kitsnode_autobid_runtime','kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)','EXECUTE') AS rpc,has_table_privilege('kitsnode_autobid_runtime','kitsnode_autobid_admin.connections','INSERT,UPDATE') AS direct")).rows[0];assert.deepEqual(rights,{rpc:true,direct:false});
 await pool.query('GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid) TO authenticated');assert.equal((await installConnectionAuthorization(base)).phase,'blocked');
 await pool.query('REVOKE EXECUTE ON FUNCTION kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid) FROM authenticated');assert.equal((await installConnectionAuthorization(base)).phase,'verified');
 await pool.query('GRANT UPDATE ON kitsnode_autobid_admin.connections TO kitsnode_autobid_runtime');assert.equal((await installConnectionAuthorization(base)).phase,'blocked');await pool.query('REVOKE UPDATE ON kitsnode_autobid_admin.connections FROM kitsnode_autobid_runtime');
 assert.equal((await installConnectionAuthorization(base)).phase,'verified');await pool.query("UPDATE kitsnode_member_private.connection_authorization_installation SET schema_sha256=repeat('b',64)");assert.equal((await installConnectionAuthorization(base)).phase,'blocked');
});
