import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
const connectionString=process.env.KITS_AUTOBID_TEST_DB_URL;
test('member lifecycle and one-year pseudonymous retention',{skip:!connectionString,timeout:60000},async t=>{
 const url=new URL(connectionString);assert.equal(url.hostname,'127.0.0.1');const pool=new pg.Pool({connectionString,max:5});
 await assertIsolatedAutobidPool(pool);
 async function fixture(state=null,currentSlot=false){
  const actor={id:randomUUID(),sessionId:randomUUID()},owner=randomUUID(),connectionId=randomUUID(),ruleId=randomUUID(),customerId=String(Math.floor(Math.random()*1e12)+1e12);
  await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[actor.id,owner]);
  await pool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[actor.sessionId,actor.id]);
  await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor.id]);
  await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1');
  const store=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id});
  const record={actor,connectionId,ownerId:owner,customerId,adAccountId:customerId,operationId:randomUUID(),expectedRevision:0,evidence:{reference:'PRIVATE-EVIDENCE-PERSON',termsVersion:'PRIVATE-TERMS',scope:'PRIVATE-SCOPE-PERSON',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}};
  const c=await store.recordConnection(record);assert.equal(c.ok,true);
  await store.preferences.save({actor,scopeId:connectionId,generation:c.delegationGeneration,operationId:randomUUID(),expectedRevision:0,preferences:{days:[0],startMinute:0,endMinute:1440,minBid:50,maxBid:1000,dailyBudget:10000,notes:'PRIVATE-NOTES-PERSON'}});
  await store.recordVerifiedTarget({actor,connectionId,productId:'nad-retention-private',campaignId:'cmp-private',groupId:'grp-private',connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration,verifiedUntil:new Date(Date.now()+300000).toISOString()});
  const exec=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:actor.id,resolveActor:async()=>actor});
  assert.equal((await exec.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-retention-private',campaignId:'cmp-private',groupId:'grp-private',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:10000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true})).ruleVersion,0);
  const review=await exec.readRuleForApproval({actor,ruleId});
  await exec.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:review.settings,evidenceRef:'PRIVATE-APPROVAL-PERSON',termsVersion:'PRIVATE-APPROVAL-TERMS',expiresAt:new Date(Date.now()+300000).toISOString()});
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=true WHERE id=$1',[ruleId]);
  if(state){const slot=Math.floor((Date.now()-(currentSlot?0:1200000))/600000)*600000;
   await pool.query("INSERT INTO kitsnode_autobid_execution.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,proposed_bid,state) VALUES($1,$2,$3,$4,0,0,$5,'nad-retention-private',$6,$7,$4,$8,900,600,700,$9)",[randomUUID(),ruleId,randomUUID(),slot,customerId,c.connectionGeneration,c.delegationGeneration,slot+600000,state]);
  }
  const withdraw=async()=> (await pool.query('SELECT public.kits_customer_withdraw_direct($1,$2::uuid[]) AS status',[owner,[actor.id]])).rows[0].status;
  return {actor,owner,connectionId,ruleId,customerId,store,record,withdraw};
 }
 try{
  await t.test('disconnect archives sanitized settled records and deidentifies the live skeleton',async()=>{
   const f=await fixture('applied');const result=await f.store.disconnectConnection({actor:f.actor,connectionId:f.connectionId,operationId:randomUUID(),expectedRevision:1});assert.equal(result.lifecycle,'retained');
   const c=(await pool.query('SELECT * FROM kitsnode_autobid_admin.connections WHERE id=$1',[f.connectionId])).rows[0];
   assert.equal(c.owner_id,null);assert.equal(c.customer_id,null);assert.equal(c.ad_account_id,null);assert.equal(c.active,false);assert.ok(c.retained_archive);
   const entries=(await pool.query('SELECT kind,target_ref,payload FROM kitsnode_autobid_admin.retained_entries WHERE archive_id=$1',[c.retained_archive])).rows;
   assert.ok(entries.some(x=>x.kind==='attempt'));assert.ok(entries.some(x=>x.kind==='preferences'));
   const serialized=JSON.stringify(entries);for(const privateValue of ['PRIVATE-',f.owner,f.actor.id,f.customerId,'nad-retention-private','cmp-private','grp-private'])assert.equal(serialized.includes(privateValue),false);
   assert.equal((await pool.query('SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[f.connectionId])).rows.length,0);
   assert.equal((await pool.query('SELECT 1 FROM kitsnode_autobid_admin.retained_archives WHERE id=$1 AND retain_until>clock_timestamp()+interval \'364 days\'',[c.retained_archive])).rows.length,1);
  });
  await t.test('actual existing withdrawal RPC passes its FK scan after atomic archival',async()=>{
   const f=await fixture('blocked');assert.equal(await f.withdraw(),'complete');
   assert.equal((await pool.query('SELECT id FROM auth.users WHERE id=$1',[f.owner])).rows.length,0);
   assert.equal((await pool.query('SELECT subject_id FROM kitsnode_autobid_admin.member_lifecycle_blocks WHERE subject_id=$1',[f.owner])).rows.length,0);
   const c=(await pool.query('SELECT owner_id,active,retained_archive FROM kitsnode_autobid_admin.connections WHERE id=$1',[f.connectionId])).rows[0];assert.equal(c.owner_id,null);assert.equal(c.active,false);assert.ok(c.retained_archive);
  });
  await t.test('unrelated existing protected references roll archival back without changing legacy return semantics',async()=>{
   const f=await fixture();await pool.query('CREATE TABLE IF NOT EXISTS public.autobid_retention_protected(id uuid PRIMARY KEY,owner_id uuid REFERENCES auth.users(id))');
   await pool.query('INSERT INTO public.autobid_retention_protected VALUES($1,$2)',[randomUUID(),f.owner]);
   assert.equal(await f.withdraw(),'protected_reference');
   const c=(await pool.query('SELECT active,owner_id,retained_archive FROM kitsnode_autobid_admin.connections WHERE id=$1',[f.connectionId])).rows[0];assert.equal(c.active,true);assert.equal(c.owner_id,f.owner);assert.equal(c.retained_archive,null);
  });
  await t.test('unresolved sends preserve duplicate fences after durable revoke and stop',async()=>{
   const f=await fixture('consumed');assert.equal(await f.withdraw(),'protected_reference');
   assert.equal((await pool.query('SELECT id FROM auth.users WHERE id=$1',[f.owner])).rows.length,1);
   const c=(await pool.query('SELECT active,owner_id,write_allowed,retained_archive FROM kitsnode_autobid_admin.connections WHERE id=$1',[f.connectionId])).rows[0];assert.equal(c.active,false);assert.equal(c.write_allowed,false);assert.equal(c.owner_id,f.owner);assert.equal(c.retained_archive,null);
   assert.equal((await pool.query('SELECT running FROM kitsnode_autobid_execution.rules WHERE id=$1',[f.ruleId])).rows[0].running,false);
   assert.equal((await pool.query('SELECT state FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[f.ruleId])).rows[0].state,'consumed');
   assert.equal(await f.store.recordConnection({...f.record,operationId:randomUUID(),expectedRevision:2}),null);
   await pool.query("UPDATE kitsnode_autobid_execution.attempts SET state='blocked' WHERE rule_id=$1",[f.ruleId]);
   assert.equal(await f.withdraw(),'complete');
  });
  await t.test('committed existing withdrawal reservation denies waiting reads and new connection authority',async()=>{
   const f=await fixture(),blocker=await pool.connect();
   try{
    await blocker.query('BEGIN');
    await blocker.query("SELECT public.kits_member_deletion_step('reserve',$1,$1)",[f.owner]);
    const pending=f.store.preferences.read({actor:f.actor,scopeId:f.connectionId});
    await new Promise(resolve=>setTimeout(resolve,100));await blocker.query('COMMIT');
    assert.equal(await pending,null);
    assert.equal(await f.store.recordConnection({...f.record,operationId:randomUUID(),expectedRevision:1}),null);
    const stopped=await f.store.disconnectConnection({actor:f.actor,connectionId:f.connectionId,operationId:randomUUID(),expectedRevision:1});assert.equal(stopped.lifecycle,'retained');
   }finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
  });
  await t.test('current-slot settled attempts remain fenced until the slot ends',async()=>{
   const f=await fixture('applied',true);const result=await f.store.disconnectConnection({actor:f.actor,connectionId:f.connectionId,operationId:randomUUID(),expectedRevision:1});assert.equal(result.lifecycle,'pending');
   assert.equal((await pool.query('SELECT state FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[f.ruleId])).rows[0].state,'applied');
   await pool.query('UPDATE kitsnode_autobid_execution.attempts SET slot_ms=slot_ms-1200000 WHERE rule_id=$1',[f.ruleId]);
   assert.equal((await pool.query("SELECT kitsnode_autobid_admin.retain_connection($1,'disconnect') AS status",[f.connectionId])).rows[0].status,'retained');
  });
  await t.test('protected administrators and raw Auth deletion routes retain their guards',async()=>{
   const f=await fixture();assert.equal((await pool.query('SELECT public.kits_customer_withdraw_direct($1,$2::uuid[]) AS status',[f.actor.id,[f.actor.id]])).rows[0].status,'admin_protected');
   await assert.rejects(pool.query('DELETE FROM auth.users WHERE id=$1',[f.actor.id]),/autobid_lifecycle_blocked/);
   await pool.query("UPDATE auth.users SET raw_app_meta_data='{"+'"role":"admin"'+"}'::jsonb WHERE id=$1",[f.owner]);
   await assert.rejects(pool.query('DELETE FROM auth.users WHERE id=$1',[f.owner]),/admin_protected/);
  });
  await t.test('one-year purge removes only expired anonymized archives and keeps unresolved live fences',async()=>{
   const pending=await fixture('unconfirmed');assert.equal(await pending.withdraw(),'protected_reference');
   const due=await fixture();assert.equal(await due.withdraw(),'complete');
   const archive=(await pool.query('SELECT retained_archive FROM kitsnode_autobid_admin.connections WHERE id=$1',[due.connectionId])).rows[0].retained_archive;
   await pool.query("UPDATE kitsnode_autobid_admin.retained_archives SET retain_until=clock_timestamp()-interval '1 second' WHERE id=$1",[archive]);
   assert.equal((await pool.query('SELECT kitsnode_autobid_admin.purge_expired_retention() AS count')).rows[0].count,1);
   assert.equal((await pool.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1',[due.connectionId])).rows.length,0);
   assert.equal((await pool.query('SELECT id FROM kitsnode_autobid_admin.retained_entries WHERE archive_id=$1',[archive])).rows.length,0);
   assert.equal((await pool.query('SELECT state FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[pending.ruleId])).rows[0].state,'unconfirmed');
  });
  await t.test('purge batches are bounded to one thousand expired archives',async()=>{
   await pool.query("INSERT INTO kitsnode_autobid_admin.retained_archives(id,reason,retain_until) SELECT gen_random_uuid(),'disconnect',clock_timestamp()-interval '1 second' FROM generate_series(1,1001)");
   assert.equal((await pool.query('SELECT kitsnode_autobid_admin.purge_expired_retention() AS count')).rows[0].count,1000);
   assert.equal((await pool.query('SELECT kitsnode_autobid_admin.purge_expired_retention() AS count')).rows[0].count,1);
  });
  await t.test('manual reconciliation observations are anonymized before their live audit cascades away',async()=>{
   const f=await fixture('reconciled');
   const attempt=(await pool.query('SELECT id FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[f.ruleId])).rows[0].id;
   await pool.query("INSERT INTO kitsnode_autobid_execution.reconciliations(operation_id,attempt_id,rule_id,actor_id,session_id,prior_state,context_fingerprint,binding,observed_bid,observed_at_ms,source_evidence_ref,access_basis,authority_ref,settlement_evidence_ref,baseline_updated,control_version_after) VALUES($1,$2,$3,$4,$5,'unconfirmed',$6,$7::jsonb,700,$8,'PRIVATE-SOURCE','independent_reconciliation','PRIVATE-AUTHORITY','PRIVATE-SETTLEMENT',false,1)",[randomUUID(),attempt,f.ruleId,f.actor.id,f.actor.sessionId,'a'.repeat(64),JSON.stringify({customerId:f.customerId,owner:f.owner,productId:'nad-retention-private'}),Date.now()]);
   assert.equal(await f.withdraw(),'complete');
   assert.equal((await pool.query('SELECT operation_id FROM kitsnode_autobid_execution.reconciliations WHERE attempt_id=$1',[attempt])).rows.length,0);
   const archive=(await pool.query('SELECT retained_archive FROM kitsnode_autobid_admin.connections WHERE id=$1',[f.connectionId])).rows[0].retained_archive;
   const archived=(await pool.query("SELECT payload FROM kitsnode_autobid_admin.retained_entries WHERE archive_id=$1 AND kind='reconciliation'",[archive])).rows[0].payload;
   assert.equal(archived.observedBid,700);assert.equal(archived.originalOutcome,'unknown');assert.equal(archived.baselineUpdated,false);
   for(const value of ['PRIVATE-',f.customerId,f.owner,'nad-retention-private'])assert.equal(JSON.stringify(archived).includes(value),false);
  });
  await t.test('retention data and renamed withdrawal bypass are inaccessible to API roles',async()=>{
   for(const role of ['anon','authenticated','service_role']){
    assert.equal((await pool.query("SELECT has_table_privilege($1,'kitsnode_autobid_admin.retained_entries','SELECT') AS allowed",[role])).rows[0].allowed,false);
    assert.equal((await pool.query("SELECT has_function_privilege($1,'public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[])','EXECUTE') AS allowed",[role])).rows[0].allowed,false);
   }
  });
 }finally{await pool.end();}
});
