import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const {validExecutionControlState:validDesktopState}=createRequire(import.meta.url)('../../desktop-admin/execution-control-bridge.cjs');
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidDailyBudgetStore} from './autobid-daily-budget-store.mjs';
import {createAutobidExecutionControlStore} from './autobid-execution-control-store.mjs';
import {createAutobidExecutionControlHttp} from './autobid-execution-control-http.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

test('execution control uses reviewed approved settings and reported budget through a restricted ordinary role',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:5});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),owner=randomUUID(),sid=randomUUID(),connectionId=randomUUID(),ruleId=randomUUID(),role='budget_fixture_'+randomUUID().replaceAll('-','');
 let runtime;const previousGate=(await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled;const previous=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 t.after(async()=>{try{await runtime?.end();
  await pool.query('DELETE FROM kitsnode_autobid_execution.warnings WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.control_operations WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.spend WHERE rule_id=$1',[ruleId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=$1 WHERE singleton',[previousGate]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[previous.ready,previous.version]);await pool.query('DELETE FROM auth.users WHERE id=ANY($1::uuid[])',[[admin,owner]]);await pool.query(`DROP ROLE IF EXISTS ${role}`);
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

 const control=createAutobidExecutionControlStore({enabled:true,pool:runtime,trustedAdminActorId:admin});
 const query={actor,connectionId,productId:'nad-budget'};
 const state=()=>control.control({...query,action:'status'});
 const review=s=>Object.fromEntries(['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs'].map(k=>[k,s[k]]));
 const day=()=>new Date(Date.now()+32400000).toISOString().slice(0,10);
 await store.recordObservation({actor,binding,result:{status:'observed',source:'naver_searchad_daily_reported',basis:'reported_cumulative',coverage:'unverified',dataThroughMs:null,budgetEligible:false,binding:{customerId:'930202',targetId:'nad-budget',date:day()},spendWon:100,observedAtMs:Date.now(),currency:'KRW',vatIncluded:true,mayBeDelayed:true}});
 await t.test('ordinary role status works with gate off and cannot start or mutate directly',async()=>{
  const s=await state();assert.equal(s.blockReason,'execution_disabled');assert.equal(s.startAllowed,false);assert.equal(s.running,false);assert.equal(s.spendWon,100);assert.equal(validDesktopState(s,Date.now()),true);
  assert.equal(await control.control({...query,action:'start',operationId:randomUUID(),review:review(s)}),null);
  for(const sql of ['SELECT * FROM kitsnode_autobid_execution.rules','UPDATE kitsnode_autobid_execution.gate SET enabled=true','SELECT kitsnode_autobid_admin.canonical_control_json(\'{}\'::jsonb)'])await assert.rejects(runtime.query(sql),e=>e.code==='42501');
 });
 await t.test('gate on still requires exact independently recorded approval',async()=>{
  await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true WHERE singleton');
  assert.equal((await state()).blockReason,'approval_required');
  const saved=await exec.readRuleForApproval({actor,ruleId});
  const approved=await exec.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:saved.settings,evidenceRef:'synthetic-control-agreement',termsVersion:'fixture-v1',expiresAt:new Date(Date.now()+240000).toISOString()});
  assert.equal(approved.approved,true);assert.equal((await state()).settingsFingerprint,approved.settingsFingerprint);assert.equal((await state()).startAllowed,true);
 });
 let started,operationId;
 await t.test('stale review is rejected, exact review starts once and repeat is idempotent',async()=>{
  const s=await state();operationId=randomUUID();
  assert.equal(await control.control({...query,action:'start',operationId,review:{...review(s),spendWon:99}}),null);
  started=await control.control({...query,action:'start',operationId,review:review(s)});assert.equal(started.running,true);assert.equal(started.controlVersion,1);assert.equal(validDesktopState(started,Date.now()),true);
  assert.deepEqual(await control.control({...query,action:'start',operationId,review:review(s)}),started);
  assert.equal(await control.control({...query,action:'start',operationId:randomUUID(),review:review(s)}),null);
 });
 await t.test('stop works with gate off, leaves in-flight outcome separate and is idempotent',async()=>{
  await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=false WHERE singleton');
  const operationId=randomUUID(),stopped=await control.control({...query,action:'stop',operationId,ruleId});assert.equal(stopped.running,false);assert.equal(stopped.controlVersion,2);assert.equal(stopped.stopReason,'admin_stopped');assert.equal(stopped.blockReason,'execution_disabled');
  assert.deepEqual(await control.control({...query,action:'stop',operationId,ruleId}),stopped);
  assert.equal(await control.control({...query,action:'stop',operationId,ruleId:randomUUID()}),null);
 });
 await t.test('manual stop preserves a same-day budget latch after a downward cost correction',async()=>{
  await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true WHERE singleton');
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=true WHERE id=$1',[ruleId]);
  const observe=async spendWon=>{await new Promise(resolve=>setTimeout(resolve,3));return store.recordObservation({actor,binding,result:{status:'observed',source:'naver_searchad_daily_reported',basis:'reported_cumulative',coverage:'unverified',dataThroughMs:null,budgetEligible:false,binding:{customerId:'930202',targetId:'nad-budget',date:day()},spendWon,observedAtMs:Date.now(),currency:'KRW',vatIncluded:true,mayBeDelayed:true}});};
  assert.equal((await observe(1000)).status,'reached');assert.equal((await observe(100)).status,'reached');
  assert.equal((await state()).blockReason,'budget_reached');
  const stopped=await control.control({...query,action:'stop',operationId:randomUUID(),ruleId});assert.equal(stopped.stopReason,'daily_budget_reached');assert.equal(validDesktopState(stopped,Date.now()),true);
  const after=await state();assert.equal(after.startAllowed,false);assert.equal(after.blockReason,'budget_reached');
  assert.equal(await control.control({...query,action:'start',operationId:randomUUID(),review:review(after)}),null);
  assert.equal((await exec.stop({ruleId,actorId:actor.id,operationId:randomUUID()})).stopped,true);
  assert.equal((await pool.query('SELECT stop_reason FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId])).rows[0].stop_reason,'daily_budget_reached');assert.equal((await state()).blockReason,'budget_reached');
  // An earlier day's budget stop permits a new explicit start review.
  await pool.query("UPDATE kitsnode_autobid_execution.rules SET stop_day=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date-1 WHERE id=$1",[ruleId]);
  const oldDay=await control.control({...query,action:'stop',operationId:randomUUID(),ruleId});assert.equal(oldDay.stopReason,'admin_stopped');assert.equal((await state()).startAllowed,true);
 });
 await t.test('fresh proof, review amount, same-day budget latch and unresolved targets block restart',async()=>{
  await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true WHERE singleton');
  await pool.query("UPDATE kitsnode_autobid_admin.product_targets SET verified_at=clock_timestamp()-interval '2 seconds',verified_until=clock_timestamp()-interval '1 second' WHERE connection_id=$1",[connectionId]);
  assert.equal((await state()).blockReason,'target_unverified');
  await pool.query("UPDATE kitsnode_autobid_admin.product_targets SET verified_until=clock_timestamp()+interval '3 minutes' WHERE connection_id=$1",[connectionId]);
  await pool.query("UPDATE kitsnode_autobid_execution.rules SET stop_reason='daily_budget_reached',stop_day=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date WHERE id=$1",[ruleId]);
  assert.equal((await state()).blockReason,'budget_reached');
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET stop_reason=NULL,stop_day=NULL WHERE id=$1',[ruleId]);
  await pool.query(`INSERT INTO kitsnode_autobid_execution.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,state)
   SELECT $2,id,$3,floor(extract(epoch FROM clock_timestamp())/600)*600000,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,0,8640000000000000,900,confirmed_bid,'paused' FROM kitsnode_autobid_execution.rules WHERE id=$1`,[ruleId,randomUUID(),randomUUID()]);
  assert.equal((await state()).blockReason,'unresolved_attempt');
  await pool.query("UPDATE kitsnode_autobid_execution.attempts SET state='blocked',reason='synthetic-finished' WHERE rule_id=$1",[ruleId]);
  await pool.query("UPDATE kitsnode_autobid_execution.rules SET max_change=110 WHERE id=$1",[ruleId]);assert.equal((await state()).blockReason,'approval_required');
  await pool.query("UPDATE kitsnode_autobid_execution.rules SET max_change=100 WHERE id=$1",[ruleId]);
  await pool.query("UPDATE kitsnode_autobid_execution.reported_daily_spend SET day_kst=day_kst-1 WHERE connection_id=$1",[connectionId]);assert.equal((await state()).blockReason,'budget_unavailable');
 });
 await t.test('SQL action validates session, rule scope and exact review shape',async()=>{
  assert.equal(await control.control({...query,actor:{...actor,sessionId:randomUUID()},action:'status'}),null);
  assert.equal(await control.control({...query,productId:'nad-missing',action:'stop',operationId:randomUUID(),ruleId}),null);
  assert.equal((await control.control({...query,productId:'nad-missing',action:'status'})).blockReason,'not_configured');
  const s=await state();assert.equal(await control.control({...query,action:'start',operationId:randomUUID(),review:{...review(s),extra:true}}),null);
 });
 await t.test('real restricted HTTP action exposes only contract state without provider access',async()=>{
  const token='synthetic-token',origin='https://desktop.invalid';const http=createAutobidExecutionControlHttp({enabled:true,origin,verifySession:async supplied=>supplied===token?actor:null,allowRequest:async()=>true,store:control});
  const request=body=>new Request(origin+'/api/admin/execution-control',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
  const response=await http(request({action:'status',connectionId,productId:'nad-budget'}));assert.equal(response.status,200);assert.equal((await response.json()).state.ruleId,ruleId);
  assert.equal((await http(request({action:'stop',connectionId,productId:'nad-budget',operationId:randomUUID(),ruleId}))).status,200);
 });
 await t.test('stop reports an uncertain in-flight request without cancelling or settling it',async()=>{
  await pool.query("UPDATE kitsnode_autobid_execution.attempts SET state='unconfirmed',reason='synthetic-response-lost' WHERE rule_id=$1",[ruleId]);
  const stopped=await control.control({...query,action:'stop',operationId:randomUUID(),ruleId});assert.equal(stopped.running,false);assert.equal(stopped.inFlight,true);
  assert.equal((await pool.query('SELECT state FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[ruleId])).rows[0].state,'unconfirmed');
  assert.equal(validDesktopState(stopped,Date.now()),true);
  await pool.query("UPDATE kitsnode_autobid_execution.attempts SET state='blocked',reason='synthetic-cleared' WHERE rule_id=$1",[ruleId]);
 });
 await t.test('session expiry while waiting on a rule lock rolls back stop and its operation receipt',async()=>{
  const blocker=await pool.connect(),operationId=randomUUID();const before=await state();let pending;
  try{
   await blocker.query('BEGIN');await blocker.query('SELECT id FROM kitsnode_autobid_execution.rules WHERE id=$1 FOR UPDATE',[ruleId]);
   pending=control.control({...query,actor:{...actor,expiresAtMs:Date.now()+250},action:'stop',operationId,ruleId});
   await new Promise(resolve=>setTimeout(resolve,500));await blocker.query('COMMIT');
   assert.equal(await pending,null);assert.equal((await state()).controlVersion,before.controlVersion);
   assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.control_operations WHERE operation_id=$1',[operationId])).rows[0].n,0);
  }finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
 });
 await t.test('disconnect blocks start but still permits authenticated stop',async()=>{
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=false WHERE id=$1',[connectionId]);assert.equal((await state()).blockReason,'authority_changed');
  assert.equal((await control.control({...query,action:'stop',operationId:randomUUID(),ruleId})).running,false);
 });
});
