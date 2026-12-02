import test,{beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidDailyBudgetStore} from './autobid-daily-budget-store.mjs';
import {createAutobidExecutionControlStore} from './autobid-execution-control-store.mjs';
import {createAutobidReconciliationService} from './autobid-reconciliation-service.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
const url=process.env.KITS_AUTOBID_TEST_DB_URL,pool=url?new pg.Pool({connectionString:url,max:6}):null;
if(pool)await assertIsolatedAutobidPool(pool);
const S='kitsnode_autobid_execution',actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:Date.now()+3600000},owner=randomUUID(),connectionId=randomUUID(),ruleId=randomUUID();
const check=(name,fn)=>test(name,{skip:!pool},fn);
after(async()=>pool?.end());
beforeEach(async()=>{
 if(!pool)return;
 await pool.query(`TRUNCATE kitsnode_member_private.deletion_access_blocks,kitsnode_autobid_admin.member_lifecycle_blocks; TRUNCATE ${S}.rules,kitsnode_autobid_admin.connections,auth.sessions,kitsnode_member_private.protected_admin_subjects,auth.users CASCADE; UPDATE ${S}.gate SET enabled=true; UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=1;`);
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[actor.id,owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[actor.sessionId,actor.id]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor.id]);
});
async function fixture({consumed=true}={}){
 const admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id});
 const connection=await admin.recordConnection({actor,connectionId,ownerId:owner,customerId:'87001',adAccountId:'87002',expectedRevision:0,operationId:randomUUID(),evidence:{reference:'synthetic agreement',termsVersion:'fixture-v1',scope:'exact synthetic bid settings',expiresAt:new Date(Date.now()+3500000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}});assert.equal(connection.ok,true);
 await admin.recordVerifiedTarget({actor,connectionId,productId:'nad-day-latch',campaignId:'cmp-day-latch',groupId:'grp-day-latch',connectionGeneration:connection.connectionGeneration,delegationGeneration:connection.delegationGeneration,verifiedUntil:new Date(Date.now()+300000).toISOString()});
 const store=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:actor.id,resolveActor:async()=>actor,maxLatenessMs:599999,reportedBudgetEnabled:true});
 assert.equal((await store.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-day-latch',campaignId:'cmp-day-latch',groupId:'grp-day-latch',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:1000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true})).ruleVersion,0);
 const reviewed=await store.readRuleForApproval({actor,ruleId});
 const approve=()=>store.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:reviewed.settings,evidenceRef:'synthetic exact approval',termsVersion:'fixture-v1',expiresAt:new Date(Date.now()+240000).toISOString()});await approve();
 const binding=await admin.resolveReportTarget({actor,connectionId,productId:'nad-day-latch'}),budget=createAutobidDailyBudgetStore({enabled:true,pool,trustedAdminActorId:actor.id});
 const observe=async amount=>{
  const observedAtMs=Date.now(),date=new Date(observedAtMs+32400000).toISOString().slice(0,10);
  const state=await budget.recordObservation({actor,binding,result:{status:'observed',source:'naver_searchad_daily_reported',basis:'reported_cumulative',coverage:'unverified',dataThroughMs:null,budgetEligible:false,binding:{customerId:'87001',targetId:'nad-day-latch',date},spendWon:amount,observedAtMs,currency:'KRW',vatIncluded:true,mayBeDelayed:true}});assert.ok(state);
  return {date,spendWon:amount,observedAtMs,basis:'reported_cumulative'};
 };
 const first=await observe(100);assert.equal((await store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:first})).started,true);
 const claim=await store.claim({ruleId,slotId:randomUUID(),ruleVersion:0,expectedSlotMs:Math.floor(Date.now()/600000)*600000});assert.ok(claim);
 if(consumed){assert.equal(await store.markSendingWithBudget({attemptId:claim.attemptId,ruleId,slotId:claim.slotId,ruleVersion:0,beforeBid:600,proposedBid:700,windowStartsAtMs:claim.windowStartsAtMs,windowEndsAtMs:claim.windowEndsAtMs,windowMaxBid:900}),true);assert.equal(await store.consumeIntent({intentId:claim.attemptId,customerId:'87001',targetId:'nad-day-latch',groupId:'grp-day-latch',expectedBid:600,desiredBid:700}),true);}
 const control=createAutobidExecutionControlStore({enabled:true,pool,trustedAdminActorId:actor.id}),state=()=>control.control({actor,connectionId,productId:'nad-day-latch',action:'status'});
 const restart=async spend=>{const r=(await pool.query(`SELECT control_version FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0];return store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:Number(r.control_version),reviewedSpend:spend});};
 const finish=(status,reason)=>store.finish({attemptId:claim.attemptId,ruleId,slotId:claim.slotId,ruleVersion:0,status,reason});
 const reconcile=createAutobidReconciliationService({enabled:true,store,resolveActor:async()=>actor,readTrustedSnapshot:async binding=>({status:'observed',source:'naver_searchad',productType:'SHOPPING_PRODUCT_AD',useGroupBid:false,binding,bid:700,observedAtMs:Date.now(),evidenceRef:'synthetic observed current bid',accessBasis:'current_delegation',authorityRef:'synthetic read authorization'}),verifyAttemptSettled:async({contextFingerprint})=>({settled:true,contextFingerprint,evidenceRef:'synthetic independent finality and worker fence',checkedAtMs:Date.now()})});
 return {store,control,claim,observe,approve,state,restart,finish,reconcile};
}
check('a budget reached during an uncertain write remains latched after reconciliation and downward correction',async()=>{
 const f=await fixture();await f.observe(1000);assert.equal((await f.finish('unconfirmed','write_unconfirmed')).recorded,true);
 const out=await f.reconcile({attemptId:f.claim.attemptId,operationId:randomUUID()});assert.equal(out.status,'reconciled');assert.equal(out.originalOutcome,'unknown');await f.approve();
 const corrected=await f.observe(100),rule=(await pool.query(`SELECT running,stop_reason,stop_day::text AS day FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0];
 assert.equal(rule.running,false);assert.equal(rule.stop_reason,'manual_reconciliation_review_required');assert.equal(rule.day,corrected.date);
 assert.equal((await f.state()).blockReason,'budget_reached');assert.equal(await f.restart(corrected),null);
 const view=await f.state(),review=Object.fromEntries(['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs'].map(k=>[k,view[k]]));
 assert.equal(await f.control.control({actor,connectionId,productId:'nad-day-latch',action:'start',operationId:randomUUID(),review}),null);
 await pool.query(`UPDATE ${S}.rules SET stop_day=stop_day-1 WHERE id=$1`,[ruleId]);assert.equal((await f.restart(corrected)).started,true);
});
check('a paused attempt cannot clear a budget day through independent review and reapproval',async()=>{
 const f=await fixture({consumed:false});await f.observe(1000);assert.equal((await f.finish('paused','external_change_detected')).recorded,true);
 assert.equal((await f.reconcile({attemptId:f.claim.attemptId,operationId:randomUUID()})).status,'reconciled');await f.approve();const corrected=await f.observe(100);
 assert.equal((await f.state()).blockReason,'budget_reached');assert.equal(await f.restart(corrected),null);
});
check('clock reversal and a nonbudget reason leave the independent day latch enforced at the final budget guard',async()=>{
 const f=await fixture({consumed:false});const corrected=await f.observe(1000);await f.observe(100);
 await pool.query(`UPDATE ${S}.rules SET running=true,stop_reason='manual_reconciliation_review_required',last_clock_ms=$2 WHERE id=$1`,[ruleId,Date.now()+3600000]);
 assert.equal(await f.store.verifyBudget({claim:f.claim}),false);
 assert.equal((await pool.query(`SELECT stop_reason FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0].stop_reason,'clock_reversed');
 assert.equal(await f.restart({...corrected,spendWon:100}),null);
 await pool.query(`UPDATE ${S}.rules SET running=true,last_clock_ms=NULL WHERE id=$1`,[ruleId]);assert.equal(await f.store.verifyBudget({claim:f.claim}),false);
 const row=(await pool.query(`SELECT running,stop_reason FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0];assert.deepEqual(row,{running:false,stop_reason:'daily_budget_reached'});
});
