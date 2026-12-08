import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

test('indexed registered overview keeps draft and rule-only targets scoped, authenticated and read-only',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),sid=randomUUID(),a=randomUUID(),b=randomUUID(),generation=randomUUID(),role='overview_'+randomUUID().replaceAll('-','');let runtime;
 const before=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 t.after(async()=>{try{await runtime?.end();await pool.query('DROP FUNCTION IF EXISTS kitsnode_autobid_admin.registered_product_overview(uuid,uuid,bigint,uuid)');await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE connection_id=ANY($1::uuid[])',[[a,b]]);await pool.query('DELETE FROM kitsnode_autobid_admin.product_drafts WHERE connection_id=ANY($1::uuid[])',[[a,b]]);await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=ANY($1::uuid[])',[[a,b]]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=ANY($1::uuid[])',[[a,b]]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[before.ready,before.version]);await pool.query('DELETE FROM auth.users WHERE id=$1',[admin]);await pool.query('DROP ROLE IF EXISTS '+role);}finally{await pool.end();}});
 await pool.query(await readFile(new URL('../../supabase/migrations/20261203033651_autobid_registered_product_overview.sql',import.meta.url),'utf8'));
 await pool.query('CREATE ROLE '+role+' LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;GRANT kitsnode_autobid_config_server TO '+role);
 const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;runtime=new pg.Pool({connectionString:uri.href,max:2});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[admin]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 for(const [id,customer,account] of [[a,'111','1111'],[b,'222','2222']])await pool.query("INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,configure_allowed,write_allowed,evidence_ref,terms_version,delegation_scope,delegation_expires_at) VALUES($1,$2,$3,$4,1,$5,$5,true,true,false,false,'fixture','fixture','READ_ONLY','9999-12-31T23:59:59.999Z')",[id,admin,customer,account,generation]);
 const windows=fullWeekWindows({pcRank:2,mobileRank:3,maxBid:500}),settings={minBid:100,maxBid:500,maxChange:50,dailyBudget:10000,windows};
 for(const [connection,product] of [[a,'nad-draft'],[b,'nad-private']]){
  await pool.query("INSERT INTO kitsnode_autobid_admin.product_drafts(connection_id,product_id,generation,revision,settings) VALUES($1,$2,$3,1,$4::jsonb)",[connection,product,generation,JSON.stringify(settings)]);
  await pool.query("INSERT INTO kitsnode_autobid_admin.product_targets(connection_id,product_id,campaign_id,group_id,connection_generation,delegation_generation,active,verified_until) VALUES($1,$2,'cmp-one','grp-one',$3,$3,true,clock_timestamp()+interval '1 hour')",[connection,product,generation]);
 }
 await pool.query("INSERT INTO kitsnode_autobid_execution.rules(id,connection_id,customer_id,connection_generation,delegation_generation,admin_registry_version,campaign_id,group_id,product_id,min_bid,max_bid,max_change,daily_budget_won,windows,confirmed_bid,single_writer_agreement,running) SELECT $1,$2,'111',$3,$3,version,'cmp-one','grp-two','nad-rule',100,500,50,10000,$4::jsonb,200,true,false FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton",[randomUUID(),a,generation,JSON.stringify(windows)]);
 const store=createAutobidAdminPostgresStore({enabled:true,pool:runtime,trustedAdminActorId:admin});const actor={id:admin,sessionId:sid,expiresAtMs:Date.now()+3600000};
 const result=await store.productDrafts.list({actor,connectionId:a});assert.equal(result.ok,true);assert.deepEqual(result.items.map(x=>x.productId),['nad-draft','nad-rule']);assert.deepEqual(result.items[0].settings,settings);assert.equal(result.items[1].settings,null);assert.equal(result.items[1].groupId,'grp-two');
 assert.equal(JSON.stringify(result).includes('nad-private'),false);assert.equal((await store.productDrafts.list({actor,connectionId:b})).items[0].productId,'nad-private');
 await assert.rejects(runtime.query('SELECT * FROM kitsnode_autobid_execution.rules'),/permission denied/);
 assert.equal(await store.productDrafts.list({actor:{...actor,sessionId:randomUUID()},connectionId:a}),null);
 await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=false WHERE id=$1',[a]);assert.equal(await store.productDrafts.list({actor,connectionId:a}),null);await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=true WHERE id=$1',[a]);
 await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);assert.equal(await store.productDrafts.list({actor,connectionId:a}),null);
 const acl=(await pool.query("SELECT NOT has_function_privilege('anon','kitsnode_autobid_admin.registered_product_overview(uuid,uuid,bigint,uuid)','EXECUTE') AND NOT has_function_privilege('authenticated','kitsnode_autobid_admin.registered_product_overview(uuid,uuid,bigint,uuid)','EXECUTE') AS private")).rows[0];assert.equal(acl.private,true);
 assert.equal((await pool.query('SELECT count(*)::int AS count FROM kitsnode_autobid_execution.rules WHERE connection_id=$1 AND running',[a])).rows[0].count,0);
});
