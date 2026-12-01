import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidDailyBudgetStore} from './autobid-daily-budget-store.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

test('reported daily spend stops matching rules through a restricted stop-only boundary without inventing coverage',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:5});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),owner=randomUUID(),sid=randomUUID(),connectionId=randomUUID(),ruleId=randomUUID(),role='budget_fixture_'+randomUUID().replaceAll('-','');
 let runtime;const previous=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 t.after(async()=>{try{await runtime?.end();
  await pool.query('DELETE FROM kitsnode_autobid_execution.warnings WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.control_operations WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.spend WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[previous.ready,previous.version]);await pool.query('DELETE FROM auth.users WHERE id=ANY($1::uuid[])',[[admin,owner]]);await pool.query(`DROP ROLE IF EXISTS ${role}`);
 }finally{await pool.end();}});
 await pool.query(`CREATE ROLE ${role} LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; GRANT kitsnode_autobid_config_server TO ${role}`);
 const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;runtime=new pg.Pool({connectionString:uri.href,max:3});
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const actor={id:admin,sessionId:sid,expiresAtMs:Date.now()+3600000},seed=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
 assert.equal((await seed.recordConnection({actor,connectionId,ownerId:owner,customerId:'930202',adAccountId:'930303',operationId:randomUUID(),expectedRevision:0,evidence:{reference:'synthetic reviewed delegation',termsVersion:'fixture-v1',scope:'configuration budget read only',expiresAt:new Date(Date.now()+3500000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}})).ok,true);
 const c=(await pool.query('SELECT connection_generation,delegation_generation FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
 assert.equal((await seed.recordVerifiedTarget({actor,connectionId,productId:'nad-budget',campaignId:'cmp-budget',groupId:'grp-budget',connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,verifiedUntil:new Date(Date.now()+300000).toISOString()})).ok,true);
 const binding=await seed.resolveReportTarget({actor,connectionId,productId:'nad-budget'}),store=createAutobidDailyBudgetStore({enabled:true,pool:runtime,trustedAdminActorId:admin});
 const exec=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:admin,resolveActor:async()=>actor});
 assert.equal((await exec.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-budget',campaignId:'cmp-budget',groupId:'grp-budget',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:1000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true})).ruleVersion,0);
 const day=()=>new Date(Date.now()+32400000).toISOString().slice(0,10);
 const observation=(spendWon=500,observedAtMs=Date.now())=>({status:'observed',source:'naver_searchad_daily_reported',basis:'reported_cumulative',coverage:'unverified',dataThroughMs:null,budgetEligible:false,binding:{customerId:'930202',targetId:'nad-budget',date:day()},spendWon,observedAtMs,currency:'KRW',vatIncluded:true,mayBeDelayed:true,sourceTimes:{compTm:null,cycleBaseTm:null}});
 const run=async()=>pool.query('UPDATE kitsnode_autobid_execution.rules SET running=true,stop_reason=NULL,stop_day=NULL WHERE id=$1',[ruleId]);
 const reported=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:admin,resolveActor:async()=>actor,reportedBudgetEnabled:true,maxLatenessMs:599999});let reportedClaim;
 await t.test('ordinary role cannot mutate rules, direct cache or gate; no observation remains unknown',async()=>{
  for(const sql of ["UPDATE kitsnode_autobid_execution.rules SET running=true",'SELECT * FROM kitsnode_autobid_execution.reported_daily_spend','UPDATE kitsnode_autobid_execution.gate SET enabled=true'])await assert.rejects(runtime.query(sql),e=>e.code==='42501');
  const empty=await store.readState({actor,binding});assert.equal(empty.status,'unavailable');assert.equal(empty.spendWon,null);assert.equal(empty.configuredRules,1);assert.equal(empty.coverage,'unverified');assert.equal(empty.dataThroughMs,null);
 });
 await t.test('fresh reported amount below budget is cached without complete coverage or starting execution',async()=>{
  const fresh=await store.recordObservation({actor,binding,result:observation()});assert.equal(fresh.status,'under_budget');assert.equal(fresh.source,'fresh');assert.equal(fresh.spendWon,500);assert.equal(fresh.runningRules,0);
  const cached=await store.enforceCached({actor,binding});assert.equal(cached.source,'cached');assert.equal(cached.spendWon,500);assert.equal(cached.stoppedRules,0);
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.spend WHERE rule_id=$1',[ruleId])).rows[0].n,0);
 });
 await t.test('reported execution is an explicit policy and manual start reviews the exact observed value without a fake data-through time',async()=>{
  const review=await exec.readRuleForApproval({actor,ruleId});assert.equal((await exec.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:review.settings,evidenceRef:'synthetic-reviewed-settings',termsVersion:'fixture-v1',expiresAt:new Date(Date.now()+300000).toISOString()})).approved,true);
  const cached=await store.readState({actor,binding});const reviewedSpend={date:cached.date,spendWon:cached.spendWon,observedAtMs:cached.observedAtMs,basis:'reported_cumulative'};
  await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true WHERE singleton');
  assert.equal(await exec.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend}),null);
  assert.equal(await reported.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{...reviewedSpend,observedAtMs:reviewedSpend.observedAtMs+1}}),null);
  assert.equal((await reported.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend})).started,true);
  const slot=Math.floor(Date.now()/600000)*600000;
  assert.equal(await exec.claim({ruleId,ruleVersion:0,slotId:randomUUID(),expectedSlotMs:slot}),null);
  reportedClaim=await reported.claim({ruleId,ruleVersion:0,slotId:randomUUID(),expectedSlotMs:slot});assert.ok(reportedClaim);
  await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=false WHERE singleton');
 });
 await t.test('threshold equality atomically stops and warns once, newer correction cannot auto-resume',async()=>{
  await run();await new Promise(r=>setTimeout(r,3));const fresh=await store.recordObservation({actor,binding,result:observation(1000)});assert.equal(fresh.status,'reached');assert.equal(fresh.stoppedRules,1);assert.equal(fresh.runningRules,0);
  assert.equal((await store.enforceCached({actor,binding})).stoppedRules,1);
  await new Promise(r=>setTimeout(r,3));const corrected=await store.recordObservation({actor,binding,result:observation(400)});assert.equal(corrected.status,'reached');assert.equal(corrected.spendWon,400);assert.equal(corrected.runningRules,0);
  const rule=(await pool.query('SELECT running,stop_reason,confirmed_bid FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId])).rows[0];assert.deepEqual(rule,{running:false,stop_reason:'daily_budget_reached',confirmed_bid:600});
  assert.equal(await reported.verifyBudget({claim:reportedClaim}),false);
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.warnings WHERE rule_id=$1',[ruleId])).rows[0].n,1);
 });
 await t.test('cached same-day spend survives expired target proof for stop, while fresh writes require a current proof',async()=>{
  await pool.query("UPDATE kitsnode_autobid_admin.product_targets SET verified_at=clock_timestamp()-interval '2 seconds',verified_until=clock_timestamp()-interval '1 second' WHERE connection_id=$1",[connectionId]);
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=true,daily_budget_won=300 WHERE id=$1',[ruleId]);
  assert.equal((await store.enforceCached({actor,binding})).stoppedRules,1);assert.equal(await store.recordObservation({actor,binding,result:observation(600)}),null);
  await pool.query("UPDATE kitsnode_autobid_admin.product_targets SET verified_until=clock_timestamp()+interval '5 minutes' WHERE connection_id=$1",[connectionId]);
 });
 await t.test('zero budget stops without inventing zero spend; previous-day cache never permits continuation',async()=>{
  await pool.query("UPDATE kitsnode_autobid_execution.reported_daily_spend SET day_kst=day_kst-1 WHERE connection_id=$1",[connectionId]);
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=true,daily_budget_won=0,stop_reason=NULL,stop_day=NULL WHERE id=$1',[ruleId]);
  const result=await store.enforceCached({actor,binding});assert.equal(result.status,'reached');assert.equal(result.spendWon,null);assert.equal(result.stoppedRules,1);
  await assert.rejects(runtime.query('SELECT kitsnode_autobid_admin.purge_reported_daily_spend(1000)'),e=>e.code==='42501');
  assert.equal((await pool.query('SELECT kitsnode_autobid_admin.purge_reported_daily_spend(1000) AS n')).rows[0].n,1);
 });
 await t.test('delegation expiry while waiting for a rule lock rolls back the observation and stop together',async()=>{
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=true,daily_budget_won=1000,stop_reason=NULL,stop_day=NULL WHERE id=$1',[ruleId]);
  await pool.query("UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()+interval '200 milliseconds' WHERE id=$1",[connectionId]);
  const held=await pool.connect();await held.query('BEGIN');await held.query('SELECT id FROM kitsnode_autobid_execution.rules WHERE id=$1 FOR UPDATE',[ruleId]);
  try{
   const waiting=store.recordObservation({actor,binding,result:observation(2000)});await new Promise(r=>setTimeout(r,300));await held.query('COMMIT');
   assert.equal(await waiting,null);
   assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=$1',[connectionId])).rows[0].n,0);
   assert.equal((await pool.query('SELECT running FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId])).rows[0].running,true);
  }finally{await held.query('ROLLBACK');held.release();await pool.query("UPDATE kitsnode_autobid_admin.connections SET delegation_expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[connectionId]);}
 });
 await t.test('a committed administrator ban wins a waiting Auth lock before any stopping mutation',async()=>{
  const held=await pool.connect();await held.query('BEGIN');await held.query("UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 hour' WHERE id=$1",[admin]);
  try{
   const waiting=store.enforceCached({actor,binding});await new Promise(r=>setTimeout(r,40));await held.query('COMMIT');assert.equal(await waiting,null);
   assert.equal((await pool.query('SELECT running FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId])).rows[0].running,true);
  }finally{await held.query('ROLLBACK');held.release();await pool.query('UPDATE auth.users SET banned_until=NULL WHERE id=$1',[admin]);}
 });
 await t.test('foreign binding, wrong actor, old observations, cancellation and permission revocation do not write',async()=>{
  assert.equal(await store.readState({actor,binding:{...binding,customerId:'999'}}),null);assert.equal(await store.readState({actor:{...actor,id:owner},binding}),null);
  const aborted=new AbortController();aborted.abort();assert.equal(await store.recordObservation({actor,binding,result:observation(),signal:aborted.signal}),null);
  const fresh=observation();assert.equal((await store.recordObservation({actor,binding,result:fresh})).spendWon,500);
  assert.equal((await store.recordObservation({actor,binding,result:observation(999,fresh.observedAtMs-1)})).spendWon,500);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=false,configure_allowed=false,write_allowed=false WHERE id=$1',[connectionId]);
  assert.equal(await store.readState({actor,binding}),null);assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=$1',[connectionId])).rows[0].n,0);
 });
 assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled,false);
});
