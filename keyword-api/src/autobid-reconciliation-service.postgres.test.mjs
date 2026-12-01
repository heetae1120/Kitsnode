import test,{beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidReconciliationService} from './autobid-reconciliation-service.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
const url=process.env.KITS_AUTOBID_TEST_DB_URL;
if(url&&!/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):\d+\/postgres$/.test(url))throw Error('isolated_local_database_required');
const pool=url?new pg.Pool({connectionString:url,max:10}):null;
if(pool)await assertIsolatedAutobidPool(pool);
const S='kitsnode_autobid_execution';
const actor={id:'b1111111-1111-4111-8111-111111111111',sessionId:'b2222222-2222-4222-8222-222222222222'};
const owner='b3333333-3333-4333-8333-333333333333',connectionId='b4444444-4444-4444-8444-444444444444',ruleId='b5555555-5555-4555-8555-555555555555';
const check=(name,fn)=>test(name,{skip:!pool},fn);
after(async()=>{await pool?.end();});
beforeEach(async()=>{
  if(!pool)return;
  await pool.query('TRUNCATE kitsnode_member_private.deletion_access_blocks,kitsnode_autobid_admin.member_lifecycle_blocks');
  await pool.query(`TRUNCATE ${S}.rules,kitsnode_autobid_admin.connections,auth.sessions,kitsnode_member_private.protected_admin_subjects,auth.users CASCADE;
    UPDATE ${S}.gate SET enabled=true;UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=1;`);
  await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[actor.id,owner]);
  await pool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[actor.sessionId,actor.id]);
  await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor.id]);
});
async function fixture() {
  const admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id});
  const c=await admin.recordConnection({actor,connectionId,ownerId:owner,customerId:'123',adAccountId:'456',expectedRevision:0,operationId:randomUUID(),evidence:{reference:'synthetic-contract',termsVersion:'v1',scope:'synthetic exact product settings',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}});
  await admin.recordVerifiedTarget({actor,connectionId,productId:'nad-1',campaignId:'cmp-1',groupId:'grp-1',connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration,verifiedUntil:new Date(Date.now()+300000).toISOString()});
  const store=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:actor.id,resolveActor:async()=>actor,maxLatenessMs:599999});
  await store.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-1',campaignId:'cmp-1',groupId:'grp-1',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:10000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true});
  const review=await store.readRuleForApproval({actor,ruleId});
  const approve=()=>store.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:review.settings,evidenceRef:'synthetic-exact-settings-agreement',termsVersion:'v1',expiresAt:new Date(Date.now()+3400000).toISOString()});
  await approve();
  const {rows:[n]}=await pool.query("WITH n AS MATERIALIZED(SELECT clock_timestamp() AS t) SELECT floor(extract(epoch FROM t)*1000)::bigint AS ms,(t AT TIME ZONE 'Asia/Seoul')::date::text AS date FROM n");
  await store.recordSpend({ruleId,customerId:'123',productId:'nad-1',connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration,date:n.date,spendWon:100,observedAtMs:Number(n.ms),dataThroughMs:Number(n.ms),currency:'KRW',coverage:'day_start_to_data_through'});
  const reviewedSpend={date:n.date,spendWon:100,dataThroughMs:Number(n.ms)};
  await store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend});
  const claimInput={ruleId,slotId:randomUUID(),ruleVersion:0,expectedSlotMs:Math.floor(Date.now()/600000)*600000};
  const claim=await store.claim(claimInput);assert.ok(claim);
  await store.markSendingWithBudget({attemptId:claim.attemptId,ruleId,slotId:claim.slotId,ruleVersion:0,beforeBid:600,proposedBid:700,windowStartsAtMs:claim.windowStartsAtMs,windowEndsAtMs:claim.windowEndsAtMs,windowMaxBid:900});
  await store.consumeIntent({intentId:claim.attemptId,customerId:'123',targetId:'nad-1',groupId:'grp-1',expectedBid:600,desiredBid:700});
  await store.finish({attemptId:claim.attemptId,ruleId,slotId:claim.slotId,ruleVersion:0,status:'unconfirmed',reason:'write_unconfirmed'});
  const observation=binding=>({status:'observed',source:'naver_searchad',productType:'SHOPPING_PRODUCT_AD',useGroupBid:false,binding,bid:700,observedAtMs:Date.now()-1,evidenceRef:'synthetic-independent-observation',accessBasis:'current_delegation',authorityRef:'synthetic-provider-read-authority'});
  const settle=async({contextFingerprint})=>({settled:true,contextFingerprint,evidenceRef:'synthetic-final-request-settlement-and-worker-fence',checkedAtMs:Date.now()-1});
  const service=(overrides={})=>createAutobidReconciliationService({enabled:true,store,resolveActor:async()=>actor,readTrustedSnapshot:async binding=>observation(binding),verifyAttemptSettled:settle,...overrides});
  const input=()=>({attemptId:claim.attemptId,operationId:randomUUID()});
  return {store,admin,c,claim,claimInput,observation,settle,service,input,approve,reviewedSpend};
}
async function state(attemptId){return (await pool.query(`SELECT state FROM ${S}.attempts WHERE id=$1`,[attemptId])).rows[0].state;}

test('manual reconciliation is disabled without explicit trusted dependencies',async()=>{
  assert.equal((await createAutobidReconciliationService()({})).reason,'disabled');
});

check('attested observation retires quarantine without claiming the original PUT applied',async()=>{
  const f=await fixture(),out=await f.service()(f.input());
  assert.equal(out.status,'reconciled');assert.equal(out.originalOutcome,'unknown');assert.equal(out.observedBid,700);assert.equal(out.baselineUpdated,true);
  assert.equal(await state(f.claim.attemptId),'reconciled');
  const {rows:[r]}=await pool.query(`SELECT running,confirmed_bid,control_version FROM ${S}.rules WHERE id=$1`,[ruleId]);
  assert.equal(r.running,false);assert.equal(r.confirmed_bid,700);
  assert.equal((await pool.query(`SELECT active FROM ${S}.rule_approvals`)).rows[0].active,false);
  const {rows:[audit]}=await pool.query(`SELECT original_outcome,prior_state,observed_bid FROM ${S}.reconciliations`);
  assert.equal(audit.original_outcome,'unknown');assert.equal(audit.prior_state,'unconfirmed');assert.equal(audit.observed_bid,700);
  assert.equal(await f.store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:Number(r.control_version),reviewedSpend:f.reviewedSpend}),null);
  await f.approve();assert.equal((await f.store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:Number(r.control_version),reviewedSpend:f.reviewedSpend}))?.started,true);
  assert.equal(await f.store.claim({...f.claimInput,slotId:randomUUID()}),null);
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.attempts`)).rows[0].count),1);
});

check('duplicate simultaneous reconciliation creates a single durable audit and baseline update',async()=>{
  const f=await fixture(),service=f.service(),results=await Promise.all([service(f.input()),service(f.input())]);
  assert.equal(results.filter(x=>x.status==='reconciled').length,1);
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.reconciliations`)).rows[0].count),1);
  assert.equal((await service(f.input())).reason,'context_unavailable');
});

check('wrong target observation cannot release quarantine',async()=>{
  const f=await fixture();
  const out=await f.service({readTrustedSnapshot:async binding=>f.observation({...binding,productId:'nad-other'})})(f.input());
  assert.equal(out.status,'blocked');assert.equal(await state(f.claim.attemptId),'unconfirmed');
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.reconciliations`)).rows[0].count),0);
});

check('matching bid alone and failed request-settlement evidence cannot release quarantine',async()=>{
  const f=await fixture();
  assert.equal((await f.service({verifyAttemptSettled:async()=>({settled:false})})(f.input())).reason,'settlement_unverified');
  assert.equal((await f.service({verifyAttemptSettled:async()=>{throw Error('synthetic finality unavailable');}})(f.input())).status,'attention');
  assert.equal(await state(f.claim.attemptId),'unconfirmed');
});

check('provider snapshot exception and expired observation keep the durable unresolved fence',async()=>{
  const f=await fixture();
  assert.equal((await f.service({readTrustedSnapshot:async()=>{throw Error('synthetic read denied');}})(f.input())).status,'attention');
  assert.equal((await f.service({readTrustedSnapshot:async binding=>({...f.observation(binding),observedAtMs:Date.now()-60000})})(f.input())).status,'blocked');
  assert.equal(await state(f.claim.attemptId),'unconfirmed');
});

check('late connection revocation changes the context and rejects an in-progress review',async()=>{
  const f=await fixture();
  const out=await f.service({readTrustedSnapshot:async binding=>{
    await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=false,revision=revision+1 WHERE id=$1',[connectionId]);
    return {...f.observation(binding),accessBasis:'independent_reconciliation'};
  }})(f.input());
  assert.equal(out.status,'blocked');assert.equal(await state(f.claim.attemptId),'unconfirmed');
});

check('late delegation generation change rejects even independent old-target evidence',async()=>{
  const f=await fixture();
  const out=await f.service({readTrustedSnapshot:async binding=>{
    await pool.query('UPDATE kitsnode_autobid_admin.connections SET delegation_generation=$2,revision=revision+1 WHERE id=$1',[connectionId,randomUUID()]);
    return {...f.observation(binding),accessBasis:'independent_reconciliation'};
  }})(f.input());
  assert.equal(out.status,'blocked');assert.equal(await state(f.claim.attemptId),'unconfirmed');
});

check('rebound disconnected account requires independent evidence and never updates a new-generation baseline',async()=>{
  const f=await fixture();
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=false,revision=revision+1,connection_generation=$2,delegation_generation=$3 WHERE id=$1',[connectionId,randomUUID(),randomUUID()]);
  assert.equal((await f.service()(f.input())).status,'blocked');
  const out=await f.service({readTrustedSnapshot:async binding=>({...f.observation(binding),accessBasis:'independent_reconciliation',authorityRef:'synthetic-independent-old-account-read-approval'})})(f.input());
  assert.equal(out.status,'reconciled');assert.equal(out.baselineUpdated,false);
  assert.equal((await pool.query(`SELECT confirmed_bid,running FROM ${S}.rules`)).rows[0].confirmed_bid,600);
});

check('withdrawal reservation permits only independently authorized old-target observation',async()=>{
  const f=await fixture();
  await pool.query('INSERT INTO kitsnode_member_private.deletion_access_blocks(subject_id,request_id) VALUES($1,$2)',[owner,randomUUID()]);
  assert.equal((await f.service()(f.input())).status,'blocked');
  const out=await f.service({readTrustedSnapshot:async binding=>({...f.observation(binding),accessBasis:'independent_reconciliation'})})(f.input());
  assert.equal(out.status,'reconciled');assert.equal(out.baselineUpdated,false);
  assert.equal(await f.store.claim({...f.claimInput,slotId:randomUUID()}),null);
});

check('revoked administrator session cannot commit a trusted observation',async()=>{
  const f=await fixture();
  const out=await f.service({readTrustedSnapshot:async binding=>{await pool.query('DELETE FROM auth.sessions WHERE id=$1',[actor.sessionId]);return f.observation(binding);}})(f.input());
  assert.equal(out.status,'blocked');assert.equal(await state(f.claim.attemptId),'unconfirmed');
});

check('historical rows without immutable target snapshots remain quarantined',async()=>{
  const f=await fixture();
  await pool.query(`UPDATE ${S}.attempts SET connection_id=NULL,campaign_id=NULL,group_id=NULL WHERE id=$1`,[f.claim.attemptId]);
  assert.equal((await f.service()(f.input())).reason,'context_unavailable');assert.equal(await state(f.claim.attemptId),'unconfirmed');
});

check('crashed sending or consumed work cannot be released while worker fencing is unproven',async()=>{
  const f=await fixture();
  for(const pending of ['sending','consumed']){
    await pool.query(`UPDATE ${S}.attempts SET state=$2 WHERE id=$1`,[f.claim.attemptId,pending]);
    assert.equal((await f.service()(f.input())).reason,'context_unavailable');assert.equal(await state(f.claim.attemptId),pending);
  }
});
