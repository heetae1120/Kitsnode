import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidManagedConnectionStore,validManagedConnectionReview} from './autobid-managed-connection-store.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
const migration='../../supabase/migrations/20261202163832_autobid_connection_authorization.sql';

test('explicit managed authorization preserves enrollment and enforces restricted-role authority, expiry, exact review and stopped state',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:5});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),sid=randomUUID(),role='authorize_'+randomUUID().replaceAll('-',''),connections=[];let runtime;
 const previous=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 t.after(async()=>{try{await runtime?.end();await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=false');
  await pool.query('DELETE FROM kitsnode_autobid_execution.attempts WHERE rule_id IN(SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=ANY($1::uuid[]))',[connections]);
  await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE connection_id=ANY($1::uuid[])',[connections]);await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE actor_id=$1',[admin]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=ANY($1::uuid[])',[connections]);
  await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[previous.ready,previous.version]);await pool.query('DELETE FROM auth.users WHERE id=$1',[admin]);await pool.query('DROP ROLE IF EXISTS '+role);
  await pool.query('DROP FUNCTION IF EXISTS kitsnode_autobid_admin.authorize_standing_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)');await pool.query('DROP FUNCTION IF EXISTS kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)');await pool.query('DROP FUNCTION IF EXISTS kitsnode_autobid_admin.managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)');
 }finally{await pool.end();}});
 await pool.query(await readFile(new URL('../../supabase/migrations/20261202105356_autobid_managed_connection.sql',import.meta.url),'utf8'));
 const definition=async()=> (await pool.query("SELECT pg_get_functiondef('kitsnode_autobid_admin.managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)'::regprocedure) AS body")).rows[0].body;
 const original=await definition();await pool.query(await readFile(new URL(migration,import.meta.url),'utf8'));assert.equal(await definition(),original);
 await pool.query('CREATE ROLE '+role+' LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; GRANT kitsnode_autobid_config_server TO '+role);
 const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;runtime=new pg.Pool({connectionString:uri.href,max:3});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[admin]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const expiresAtMs=Date.now()+3600000,actor={id:admin,sessionId:sid,expiresAtMs};actor.generation=(await createAutobidAdminPostgresStore({enabled:true,pool:runtime,trustedAdminActorId:admin}).administratorState({actorId:admin,sessionId:sid,expiresAtMs})).generation;
 const store=createAutobidManagedConnectionStore({enabled:true,pool:runtime,trustedAdminActorId:admin}),evidence={reference:'Synthetic explicit write authorization',termsVersion:'managed-autobid-v1',scope:'AUTOBID_CONFIGURE_WRITE',expiresAt:new Date(expiresAtMs).toISOString()};
 const enrolled=await store.review({actor,mode:'connect',customerId:'9876202',adAccountId:'9876303',evidence:{reference:'Existing synthetic advertiser',termsVersion:'managed-read-v1',scope:'READ_ONLY',expiresAt:'9999-12-31T23:59:59.999Z'}});assert.ok(enrolled);connections.push(enrolled.connectionId);assert.equal((await store.apply({actor,operationId:randomUUID(),review:enrolled})).ok,true);
 const input={actor,mode:'authorize',connectionId:enrolled.connectionId,customerId:enrolled.customerId,adAccountId:enrolled.adAccountId,evidence};
 const row=async()=>(await pool.query('SELECT * FROM kitsnode_autobid_admin.connections WHERE id=$1',[input.connectionId])).rows[0];
 const direct=async(action,payload,operationId=null)=>(await runtime.query('SELECT kitsnode_autobid_admin.authorize_managed_connection($1,$2,$3,$4,$5,$6::jsonb,$7) AS value',[admin,sid,expiresAtMs,actor.generation,action,JSON.stringify(payload),operationId])).rows[0].value;
 const {actor:ignored,...raw}=input;
 await t.test('SQL independently rejects unauthorized evidence and mismatched account scope',async()=>{
  for(const altered of [{customerId:'123'},{adAccountId:'456'},{extra:true},{evidence:{...evidence,scope:'READ_ONLY'}},{evidence:{...evidence,termsVersion:'managed-read-v1'}},{evidence:{...evidence,expiresAt:new Date(Date.now()-1000).toISOString()}},{evidence:{...evidence,expiresAt:new Date(Date.now()+86460000).toISOString()}}])assert.equal(await direct('review',{...raw,...altered}),null);
  await assert.rejects(runtime.query('UPDATE kitsnode_autobid_admin.connections SET configure_allowed=true,write_allowed=true'),/permission denied/);
  for(const field of ['active','read_allowed']){await pool.query(`UPDATE kitsnode_autobid_admin.connections SET ${field}=false WHERE id=$1`,[input.connectionId]);assert.equal(await store.review(input),null);await pool.query(`UPDATE kitsnode_autobid_admin.connections SET ${field}=true WHERE id=$1`,[input.connectionId]);}
 });
 let reviewed;
 await t.test('gate, stopped rules and unresolved attempts are hard blockers at review and apply',async()=>{
  reviewed=await store.review(input);assert.ok(reviewed);assert.equal(validManagedConnectionReview(reviewed),true);
  await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true');assert.equal(await store.review(input),null);assert.equal(await store.apply({actor,operationId:randomUUID(),review:reviewed}),null);await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=false');
  const current=await row(),ruleId=randomUUID(),slot=Math.floor(Date.now()/600000)*600000;
  await pool.query("INSERT INTO kitsnode_autobid_execution.rules(id,connection_id,customer_id,connection_generation,delegation_generation,admin_registry_version,campaign_id,group_id,product_id,min_bid,max_bid,max_change,daily_budget_won,windows,confirmed_bid,single_writer_agreement,running) VALUES($1,$2,$3,$4,$5,$6,'cmp-auth','grp-auth','nad-auth',50,1000,100,1000,$7::jsonb,300,true,true)",[ruleId,input.connectionId,current.customer_id,current.connection_generation,current.delegation_generation,reviewed.registryVersion,JSON.stringify(fullWeekWindows({pcRank:1,mobileRank:1,maxBid:900}))]);
  assert.equal(await store.review(input),null);assert.equal(await store.apply({actor,operationId:randomUUID(),review:reviewed}),null);await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=false WHERE id=$1',[ruleId]);
  const attemptId=randomUUID();await pool.query("INSERT INTO kitsnode_autobid_execution.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,proposed_bid,state) VALUES($1,$2,$3,$4,0,0,$5,'nad-auth',$6,$7,$4,$8,900,300,400,'unconfirmed')",[attemptId,ruleId,randomUUID(),slot,current.customer_id,current.connection_generation,current.delegation_generation,slot+600000]);
  for(const state of ['claimed','sending','consumed','paused','unconfirmed']){await pool.query('UPDATE kitsnode_autobid_execution.attempts SET state=$2 WHERE id=$1',[attemptId,state]);assert.equal(await store.review(input),null);assert.equal(await store.apply({actor,operationId:randomUUID(),review:reviewed}),null);}
  await pool.query('DELETE FROM kitsnode_autobid_execution.attempts WHERE id=$1',[attemptId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId]);
 });
 await t.test('tampered, stale, expired and authority-mismatched reviews never change permissions',async()=>{
  reviewed=await store.review(input);assert.ok(reviewed);
  for(const changed of [{reviewDigest:'b'.repeat(64)},{evidence:{...evidence,reference:'forged replacement'}},{configureAllowed:false},{customerId:'123'},{expectedRevision:reviewed.expectedRevision+1}])assert.equal(await direct('apply',{...reviewed,...changed},randomUUID()),null);
  assert.equal(await store.apply({actor:{...actor,expiresAtMs:expiresAtMs+1},operationId:randomUUID(),review:reviewed}),null);
  assert.equal(await store.apply({actor:{...actor,sessionId:randomUUID()},operationId:randomUUID(),review:reviewed}),null);
  assert.equal(await createAutobidManagedConnectionStore({enabled:true,pool:runtime,trustedAdminActorId:admin,now:()=>reviewed.expiresAtMs}).apply({actor,operationId:randomUUID(),review:reviewed}),null);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET revision=revision+1 WHERE id=$1',[input.connectionId]);assert.equal(await store.apply({actor,operationId:randomUUID(),review:reviewed}),null);assert.equal((await row()).write_allowed,false);
 });
 await t.test('apply records bounded evidence, rotates both generations and supports exact replay only',async()=>{
  reviewed=await store.review(input);assert.ok(reviewed);const before=await row(),operationId=randomUUID();const applied=await store.apply({actor,operationId,review:reviewed});assert.equal(applied?.ok,true);assert.equal(applied.mode,'authorize');assert.equal(applied.revision,Number(before.revision)+1);
  const after=await row();for(const flag of ['read_allowed','configure_allowed','write_allowed'])assert.equal(after[flag],true);assert.notEqual(after.connection_generation,before.connection_generation);assert.notEqual(after.delegation_generation,before.delegation_generation);assert.equal(after.delegation_scope,evidence.scope);assert.equal(after.evidence_ref,evidence.reference);assert.equal(after.delegation_expires_at.toISOString(),evidence.expiresAt);
  assert.equal((await store.apply({actor,operationId,review:reviewed}))?.replayed,true);assert.equal(await store.apply({actor,operationId:randomUUID(),review:reviewed}),null);
  const op=(await pool.query('SELECT kind,payload FROM kitsnode_autobid_admin.operations WHERE id=$1',[operationId])).rows[0];assert.equal(op.kind,'connection');assert.deepEqual(op.payload,reviewed);assert.equal(await definition(),original);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET revision=revision+1 WHERE id=$1',[input.connectionId]);assert.equal(await store.apply({actor,operationId,review:reviewed}),null);
 });
 await t.test('expired active read connection can be explicitly renewed with fresh bounded authorization',async()=>{
  await pool.query("UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",[input.connectionId]);
  const before=await row();assert.ok(before.delegation_expires_at.getTime()<Date.now());
  const fresh={...evidence,reference:'Synthetic explicit renewal after expiry',expiresAt:new Date(Date.now()+1800000).toISOString()},renewal=await store.review({...input,evidence:fresh});assert.ok(renewal);assert.equal(renewal.expectedRevision,Number(before.revision));
  assert.ok((await row()).delegation_expires_at.getTime()<Date.now());
  const renewed=await store.apply({actor,operationId:randomUUID(),review:renewal});assert.equal(renewed?.ok,true);const after=await row();assert.equal(after.delegation_expires_at.toISOString(),fresh.expiresAt);assert.equal(Number(after.revision),Number(before.revision)+1);assert.notEqual(after.delegation_generation,before.delegation_generation);
 });
 await t.test('standing association has no program deadline, upgrades approved bindings only and preserves provider scope and private ACLs',async()=>{
  const oldDefinition=(await pool.query("SELECT pg_get_functiondef('kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)'::regprocedure) AS body")).rows[0].body;
  await pool.query("UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()-interval '1 hour' WHERE id=$1",[input.connectionId]);
  const before=await row();await pool.query(await readFile(new URL('../../supabase/migrations/20261203022617_autobid_standing_connection.sql',import.meta.url),'utf8'));
  const upgraded=await row();assert.equal(upgraded.delegation_expires_at.toISOString(),'9999-12-31T23:59:59.999Z');assert.equal(upgraded.connection_generation,before.connection_generation);assert.equal(upgraded.delegation_generation,before.delegation_generation);
  assert.equal((await pool.query("SELECT pg_get_functiondef('kitsnode_autobid_admin.authorize_managed_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)'::regprocedure) AS body")).rows[0].body,oldDefinition);
  const standing={reference:'program-managed:existing-kitsnode-advertiser',termsVersion:'managed-autobid-standing-v1',scope:'AUTOBID_CONFIGURE_WRITE',expiresAt:'9999-12-31T23:59:59.999Z'};
  const prepared=await store.review({...input,evidence:standing});assert.ok(prepared);assert.equal(validManagedConnectionReview(prepared),true);assert.equal((await store.apply({actor,operationId:randomUUID(),review:prepared})).ok,true);
  for(const patch of [{reference:'forged'},{expiresAt:'9998-12-31T23:59:59.999Z'},{scope:'READ_ONLY'}])assert.equal(await store.review({...input,evidence:{...standing,...patch}}),null);
  const privateAcl=(await pool.query("SELECT NOT has_function_privilege('anon','kitsnode_autobid_admin.authorize_standing_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)','EXECUTE') AND NOT has_function_privilege('authenticated','kitsnode_autobid_admin.authorize_standing_connection(uuid,uuid,bigint,uuid,text,jsonb,uuid)','EXECUTE') AS ok")).rows[0].ok;assert.equal(privateAcl,true);
 });
 await t.test('revoked registry and missing Auth session reject fresh authorization',async()=>{
  await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);assert.equal(await store.review(input),null);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);
  await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=false,version=version+1 WHERE singleton');assert.equal(await store.review(input),null);
 });
});
