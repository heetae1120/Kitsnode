import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

test('standalone production sources implement real guarded withdrawal without legacy website stubs',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);
 let configurationPool;t.after(async()=>{await configurationPool?.end();await pool.end();});
 const actor={id:randomUUID(),sessionId:randomUUID()},login='standalone_fixture_'+randomUUID().replaceAll('-','');
 assert.equal((await pool.query('SELECT profile FROM kitsnode_member_private.deployment_profile WHERE singleton')).rows[0].profile,'standalone_v1');
 assert.equal((await pool.query("SELECT to_regprocedure('public.kits_member_deletion_step(text,uuid,uuid)') IS NULL AND to_regprocedure('kitsnode_member_private.cleanup_customer_ads_direct(uuid,uuid)') IS NULL AS absent")).rows[0].absent,true);
 const initially=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];assert.equal(initially.ready,false);assert.equal(Number(initially.version),0);
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[actor.id]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[actor.sessionId,actor.id]);
 await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor.id]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=1 WHERE singleton');
 await pool.query(`CREATE ROLE ${login} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);await pool.query(`GRANT kitsnode_autobid_config_server TO ${login}`);
 const url=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);url.username=login;configurationPool=new pg.Pool({connectionString:url.href,max:2});
 const store=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id}),serverStore=createAutobidAdminPostgresStore({enabled:true,pool:configurationPool,trustedAdminActorId:actor.id});
 async function fixture(state=null){
  const owner=randomUUID(),connectionId=randomUUID(),ruleId=randomUUID(),customerId=String(Math.floor(Math.random()*1e12)+1e12);
  await pool.query('INSERT INTO auth.users(id) VALUES($1)',[owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[randomUUID(),owner]);
  const binding=await store.recordConnection({actor,ownerId:owner,connectionId,customerId,adAccountId:customerId,operationId:randomUUID(),expectedRevision:0,evidence:{reference:'standalone reviewed synthetic',termsVersion:'v1',scope:'configuration only',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}});assert.equal(binding.ok,true);
  if(state){
   await store.recordVerifiedTarget({actor,connectionId,productId:'nad-standalone',campaignId:'cmp-standalone',groupId:'grp-standalone',connectionGeneration:binding.connectionGeneration,delegationGeneration:binding.delegationGeneration,verifiedUntil:new Date(Date.now()+300000).toISOString()});
   const execution=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:actor.id,resolveActor:async()=>actor});
   assert.equal((await execution.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-standalone',campaignId:'cmp-standalone',groupId:'grp-standalone',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:10000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true})).ruleVersion,0);
   const slot=Math.floor((Date.now()-1200000)/600000)*600000;
   await pool.query("INSERT INTO kitsnode_autobid_execution.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,proposed_bid,state) VALUES($1,$2,$3,$4,0,0,$5,'nad-standalone',$6,$7,$4,$8,900,600,700,$9)",[randomUUID(),ruleId,randomUUID(),slot,customerId,binding.connectionGeneration,binding.delegationGeneration,slot+600000,state]);
  }
  return {owner,connectionId,ruleId,binding,withdraw:async(ids=[actor.id])=>(await pool.query('SELECT public.kits_customer_withdraw_direct($1,$2::uuid[]) AS status',[owner,ids])).rows[0].status};
 }
 await t.test('normal server login can save settings while Auth, registry and execution mutation remain denied',async()=>{
  const f=await fixture();assert.equal((await serverStore.preferences.save({actor,scopeId:f.connectionId,generation:f.binding.delegationGeneration,expectedRevision:0,operationId:randomUUID(),preferences:{days:[0],startMinute:0,endMinute:1440,minBid:50,maxBid:1000,dailyBudget:10000,notes:''}})).ok,true);
  await assert.rejects(configurationPool.query('UPDATE auth.users SET banned_until=NULL'),error=>error.code==='42501');await assert.rejects(configurationPool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true'),error=>error.code==='42501');await assert.rejects(configurationPool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true'),error=>error.code==='42501');
  assert.equal(await f.withdraw(),'complete');assert.equal((await pool.query('SELECT 1 FROM auth.users WHERE id=$1',[f.owner])).rowCount,0);assert.equal((await pool.query('SELECT 1 FROM auth.sessions WHERE user_id=$1',[f.owner])).rowCount,0);
 });
 await t.test('protected registry administrators and server-trusted admin metadata cannot be withdrawn',async()=>{
  assert.equal((await pool.query('SELECT public.kits_customer_withdraw_direct($1,$2::uuid[]) AS status',[actor.id,[actor.id]])).rows[0].status,'admin_protected');const f=await fixture();await pool.query('UPDATE auth.users SET raw_app_meta_data=$2::jsonb WHERE id=$1',[f.owner,JSON.stringify({role:'admin'})]);assert.equal(await f.withdraw(),'admin_protected');assert.equal((await pool.query('SELECT active FROM kitsnode_autobid_admin.connections WHERE id=$1',[f.connectionId])).rows[0].active,true);
 });
 await t.test('wrong operator lists and unrelated FK references roll back archival without deleting sessions or data',async()=>{
  const wrong=await fixture();assert.equal(await wrong.withdraw([randomUUID()]),'configuration_unavailable');assert.equal((await pool.query('SELECT active,retained_archive FROM kitsnode_autobid_admin.connections WHERE id=$1',[wrong.connectionId])).rows[0].active,true);
  const f=await fixture();await pool.query('CREATE TABLE public.standalone_preserved_ref(id uuid PRIMARY KEY,owner_id uuid REFERENCES auth.users(id) ON DELETE CASCADE)');await pool.query('INSERT INTO public.standalone_preserved_ref VALUES($1,$2)',[randomUUID(),f.owner]);assert.equal(await f.withdraw(),'protected_reference');const row=(await pool.query('SELECT active,owner_id,retained_archive FROM kitsnode_autobid_admin.connections WHERE id=$1',[f.connectionId])).rows[0];assert.equal(row.active,true);assert.equal(row.owner_id,f.owner);assert.equal(row.retained_archive,null);assert.equal((await pool.query('SELECT 1 FROM auth.sessions WHERE user_id=$1',[f.owner])).rowCount,1);assert.equal((await pool.query('SELECT 1 FROM public.standalone_preserved_ref WHERE owner_id=$1',[f.owner])).rowCount,1);
 });
 await t.test('unsettled provider attempts keep the account fenced while blocking user deletion',async()=>{
  const f=await fixture('unconfirmed');assert.equal(await f.withdraw(),'protected_reference');assert.equal((await pool.query('SELECT 1 FROM auth.users WHERE id=$1',[f.owner])).rowCount,1);const row=(await pool.query('SELECT active,write_allowed,owner_id FROM kitsnode_autobid_admin.connections WHERE id=$1',[f.connectionId])).rows[0];assert.equal(row.active,false);assert.equal(row.write_allowed,false);assert.equal(row.owner_id,f.owner);assert.equal((await pool.query('SELECT state FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[f.ruleId])).rows[0].state,'unconfirmed');
 });
 await t.test('bootstrap refuses to replay into an existing deployment',async()=>{const sql=await readFile(new URL('../sql/autobid-standalone-bootstrap.sql',import.meta.url),'utf8');await assert.rejects(pool.query(sql),error=>error.message==='standalone_new_project_required');assert.equal((await pool.query('SELECT profile FROM kitsnode_member_private.deployment_profile WHERE singleton')).rows[0].profile,'standalone_v1');});
});
