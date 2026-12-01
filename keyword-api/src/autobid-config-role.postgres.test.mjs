import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
const role='kitsnode_autobid_config_server';

test('configuration group can use bounded health helpers but cannot mutate Auth, authority, execution or connection identity',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);
 const owner=randomUUID(),session=randomUUID(),connection=randomUUID();let client;
 t.after(async()=>{try{
  if(client){await client.query('RESET ROLE');client.release();}
  const archived=(await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1 RETURNING retained_archive',[connection])).rows[0]?.retained_archive;
  if(archived)await pool.query('DELETE FROM kitsnode_autobid_admin.retained_archives WHERE id=$1',[archived]);
  await pool.query('DELETE FROM auth.sessions WHERE id=$1',[session]);await pool.query('DELETE FROM auth.users WHERE id=$1',[owner]);
 }finally{await pool.end();}});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[session,owner]);
 await pool.query(`INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,configure_allowed,write_allowed,evidence_ref,terms_version,delegation_scope,delegation_expires_at)
 VALUES($1,$2,'901','902',1,$3,$4,true,true,true,false,'synthetic-reviewed','v1','configuration only',clock_timestamp()+interval '1 hour')`,[connection,owner,randomUUID(),randomUUID()]);
 client=await pool.connect();await client.query(`SET ROLE ${role}`);
 const flags=(await client.query('SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication,rolcanlogin FROM pg_roles WHERE rolname=current_user')).rows[0];
 assert.equal(Object.values(flags).some(Boolean),false);
 assert.equal((await client.query('SELECT kitsnode_autobid_admin.subject_health($1) AS healthy',[owner])).rows[0].healthy,true);
 assert.deepEqual((await client.query('SELECT * FROM kitsnode_autobid_admin.lock_subject($1)',[owner])).rows[0],{present:true,healthy:true});
 assert.deepEqual((await client.query('SELECT * FROM kitsnode_autobid_admin.lock_subject($1)',[randomUUID()])).rows[0],{present:false,healthy:false});
 assert.equal((await client.query('SELECT kitsnode_autobid_admin.session_active($1,$2,NULL) AS ok',[owner,session])).rows[0].ok,true);
 assert.equal((await client.query('SELECT kitsnode_autobid_admin.lock_session($1,$2,0) AS ok',[owner,session])).rows[0].ok,false);
 assert.deepEqual((await client.query('SELECT * FROM kitsnode_autobid_admin.lock_lifecycle($1)',[owner])).rows[0],{legacy_blocked:false,current_blocked:false});
 assert.equal((await client.query('SELECT * FROM kitsnode_autobid_admin.lock_connection($1)',[connection])).rows[0].id,connection);
 assert.equal((await client.query('SELECT enabled FROM kitsnode_autobid_execution.gate')).rows[0].enabled,false);
 for(const [sql,args] of [
  ['SELECT * FROM auth.users',[]],['UPDATE auth.users SET banned_until=NULL WHERE id=$1',[owner]],
  ['UPDATE auth.sessions SET not_after=NULL WHERE id=$1',[session]],
  ['SELECT * FROM kitsnode_member_private.protected_admin_subjects',[]],
  ['UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true',[]],
  ['UPDATE kitsnode_autobid_execution.gate SET enabled=true',[]],
  ['SELECT * FROM kitsnode_autobid_execution.rules',[]],
  ['UPDATE kitsnode_autobid_admin.connections SET id=$2 WHERE id=$1',[connection,randomUUID()]],
  ['UPDATE kitsnode_autobid_admin.connections SET write_allowed=true WHERE id=$1',[connection]],
  ['SELECT kitsnode_autobid_admin.retain_connection($1,\'withdrawal\')',[connection]],
  ['SELECT kitsnode_autobid_admin.purge_expired_retention()',[]],
 ])await assert.rejects(client.query(sql,args),error=>error.code==='42501');
 const denied=(await client.query('SELECT * FROM kitsnode_autobid_admin.disconnect_connection($1,2)',[connection])).rows[0];assert.equal(denied.ok,false);assert.equal(Number(denied.revision),1);
 const retired=(await client.query('SELECT * FROM kitsnode_autobid_admin.disconnect_connection($1,1)',[connection])).rows[0];assert.equal(retired.ok,true);assert.equal(Number(retired.revision),2);assert.equal(retired.lifecycle,'retained');
 const row=(await client.query('SELECT active,owner_id,customer_id,revision FROM kitsnode_autobid_admin.connections WHERE id=$1',[connection])).rows[0];
 assert.equal(row.active,false);assert.equal(row.owner_id,null);assert.equal(row.customer_id,null);assert.equal(Number(row.revision),2);
});

test('bounded helpers have fixed search_path and default/public API execution remains revoked',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 const rows=(await pool.query(`SELECT p.proname,p.prosecdef,p.proconfig,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon_exec,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS auth_exec,
  has_function_privilege('service_role',p.oid,'EXECUTE') AS service_exec,
  has_function_privilege($1,p.oid,'EXECUTE') AS server_exec
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='kitsnode_autobid_admin' AND p.proname=ANY($2::text[])`,[role,['subject_health','lock_subject','session_active','lock_session','registry_snapshot','lock_registry','lifecycle_blocked','lock_lifecycle','lock_connection','disconnect_connection']])).rows;
 assert.equal(rows.length,10);for(const row of rows){assert.equal(row.prosecdef,true);assert.equal(row.proconfig.includes('search_path=pg_catalog'),true);assert.equal(row.anon_exec,false);assert.equal(row.auth_exec,false);assert.equal(row.service_exec,false);assert.equal(row.server_exec,true);}
});

test('session lock rechecks DB session expiry after waiting without granting Auth write permission',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:3});await assertIsolatedAutobidPool(pool);
 const owner=randomUUID(),session=randomUUID();let holder,server;
 t.after(async()=>{try{if(holder){await holder.query('ROLLBACK').catch(()=>{});holder.release();}if(server){await server.query('RESET ROLE');server.release();}await pool.query('DELETE FROM auth.sessions WHERE id=$1',[session]);await pool.query('DELETE FROM auth.users WHERE id=$1',[owner]);}finally{await pool.end();}});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[owner]);await pool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()+interval '250 milliseconds')",[session,owner]);
 holder=await pool.connect();await holder.query('BEGIN');await holder.query('SELECT id FROM auth.sessions WHERE id=$1 FOR UPDATE',[session]);
 server=await pool.connect();await server.query(`SET ROLE ${role}`);
 const pending=server.query('SELECT kitsnode_autobid_admin.lock_session($1,$2,NULL) AS active',[owner,session]);
 await new Promise(resolve=>setTimeout(resolve,350));await holder.query('COMMIT');
 assert.equal((await pending).rows[0].active,false);
});
