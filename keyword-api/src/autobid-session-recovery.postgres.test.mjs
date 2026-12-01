import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {confirmSessionAbsent} from '../../scripts/confirm-admin-session-absent.mjs';
test('restricted role exact-session recovery requires row absence, not expiry, and never mutates Auth', {skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:2});await assertIsolatedAutobidPool(pool);t.after(()=>pool.end());
 if((await pool.query("SELECT to_regprocedure('kitsnode_autobid_admin.recovery_session_absent(uuid,uuid)') IS NOT NULL AS present")).rows[0].present!==true)await pool.query(await readFile(new URL('../../supabase/migrations/20261201171840_autobid_exact_session_recovery.sql',import.meta.url),'utf8'));
 const actorId=randomUUID(),other=randomUUID(),sessionId=randomUUID();await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[actorId,other]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actorId]);
 const restricted={connect:async()=>{const client=await pool.connect();await client.query('SET ROLE kitsnode_autobid_config_server');return {query:client.query.bind(client),release:()=>{void client.query('RESET ROLE').finally(()=>client.release())}}}};
 const check=()=>confirmSessionAbsent({pool:restricted,actorId,sessionId,trustedAdminActorId:actorId});
 assert.equal(await check(),true);await pool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()-interval '1 day')",[sessionId,actorId]);assert.equal(await check(),false);
 await pool.query('UPDATE auth.sessions SET user_id=$1 WHERE id=$2',[other,sessionId]);assert.equal(await check(),false);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sessionId]);assert.equal(await check(),true);
 const privileges=(await pool.query("SELECT has_table_privilege('kitsnode_autobid_config_server','auth.sessions','SELECT') AS direct,has_function_privilege('anon','kitsnode_autobid_admin.recovery_session_absent(uuid,uuid)','EXECUTE') AS anon")).rows[0];assert.deepEqual(privileges,{direct:false,anon:false});
 assert.equal(await confirmSessionAbsent({pool:restricted,actorId:other,sessionId,trustedAdminActorId:other}),false);assert.equal((await pool.query('SELECT count(*)::int AS n FROM auth.users WHERE id=ANY($1::uuid[])',[[actorId,other]])).rows[0].n,2);
});
