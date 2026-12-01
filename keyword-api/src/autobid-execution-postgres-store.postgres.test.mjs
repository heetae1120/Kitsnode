import test,{after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidCoreAssembly} from './autobid-execution-core-integration.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

const url=process.env.KITS_AUTOBID_TEST_DB_URL;
const enabled=Boolean(url);
if(url&&!/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):\d+\/postgres$/.test(url))throw Error('isolated_local_database_required');
const pool=enabled?new pg.Pool({connectionString:url,max:8}):null;
if(pool)await assertIsolatedAutobidPool(pool);
const S='kitsnode_autobid_execution';
const actor={id:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222'};
const owner='33333333-3333-4333-8333-333333333333';
const connectionId='44444444-4444-4444-8444-444444444444';
const ruleId='55555555-5555-4555-8555-555555555555';
const makeStore=()=>createAutobidExecutionPostgresStore({pool,trustedAdminActorId:actor.id,resolveActor:async()=>({...actor}),maxLatenessMs:599999});
const check=(name,fn)=>test(name,{skip:!enabled},fn);
after(async()=>{await pool?.end();});
beforeEach(async()=>{
  if(!enabled)return;
  await pool.query('TRUNCATE kitsnode_member_private.deletion_access_blocks,kitsnode_autobid_admin.member_lifecycle_blocks');
  await pool.query(`TRUNCATE ${S}.control_operations,${S}.observations,${S}.warnings,${S}.attempts,${S}.spend,${S}.rules,kitsnode_autobid_admin.operations,kitsnode_autobid_admin.product_drafts,kitsnode_autobid_admin.preferences,kitsnode_autobid_admin.product_targets,kitsnode_autobid_admin.connections,auth.sessions,kitsnode_member_private.protected_admin_subjects,auth.users CASCADE;
    UPDATE ${S}.gate SET enabled=true;
    UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=1;`);
  await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[actor.id,owner]);
  await pool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[actor.sessionId,actor.id]);
  await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor.id]);
});

async function time() {
  const {rows:[n]}=await pool.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms,(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date::text AS day");
  return {ms:Number(n.ms),date:n.day,slot:Math.floor(Number(n.ms)/600000)*600000};
}
async function fixture({start=true,budget=10000,approve=true}={}) {
  const admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id});
  const c=await admin.recordConnection({actor,connectionId,ownerId:owner,customerId:'123',adAccountId:'123',expectedRevision:0,operationId:randomUUID(),evidence:{reference:'synthetic-reviewed-contract',termsVersion:'test-v1',scope:'synthetic product time and bid limits',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}});
  assert.equal(c.ok,true);
  const target=await admin.recordVerifiedTarget({actor,connectionId,productId:'nad-1',campaignId:'cmp-1',groupId:'grp-1',connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration,verifiedUntil:new Date(Date.now()+3500000).toISOString()});
  assert.equal(target?.ok,true);
  const store=makeStore();
  const saved=await store.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-1',campaignId:'cmp-1',groupId:'grp-1',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:budget,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true});
  assert.equal(saved?.ruleVersion,0);
  if(approve){
    const review=await store.readRuleForApproval({actor,ruleId});assert.equal(review.ruleVersion,0);
    assert.equal((await store.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:review.settings,evidenceRef:'synthetic-exact-settings-advertiser-agreement',termsVersion:'test-exact-v1',expiresAt:new Date(Date.now()+3400000).toISOString()}))?.approved,true);
  }
  const n=await time();
  const evidence={ruleId,customerId:'123',productId:'nad-1',connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration,date:n.date,spendWon:100,observedAtMs:n.ms,dataThroughMs:n.ms,currency:'KRW',coverage:'day_start_to_data_through'};
  assert.equal(await store.recordSpend(evidence),true);
  if(start)assert.equal((await store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{date:evidence.date,spendWon:100,dataThroughMs:evidence.dataThroughMs}}))?.started,true);
  const claimInput={ruleId,slotId:randomUUID(),ruleVersion:0,expectedSlotMs:(await time()).slot};
  const claim=()=>store.claim(claimInput);
  const intention=c=>({attemptId:c.attemptId,ruleId,slotId:c.slotId,ruleVersion:c.ruleVersion,beforeBid:600,proposedBid:700,windowStartsAtMs:c.windowStartsAtMs,windowEndsAtMs:c.windowEndsAtMs,windowMaxBid:c.windowMaxBid});
  const consume=c=>({intentId:c.attemptId,customerId:c.customerId,targetId:c.productId,groupId:c.groupId,expectedBid:600,desiredBid:700});
  const spend=async amount=>{const next=await time();return store.recordSpend({...evidence,spendWon:amount,observedAtMs:next.ms,dataThroughMs:Math.max(evidence.dataThroughMs+1,next.ms)});};
  return {store,admin,c,evidence,claimInput,claim,intention,consume,spend};
}

check('real PostgreSQL source persists full synthetic execution and confirms its final bid',async()=>{
  const f=await fixture();let bid=600,sends=0;
  const snapshot=async()=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid,observedAt:Date.now()});
  const quote=(device,position,value)=>({ok:true,kind:'product',targetId:'nad-1',device,deviceEchoed:true,execution:'disabled',position,bid:value,fetchedAt:Date.now()});
  const core=createAutobidCoreAssembly({enabled:true,store:{...f.store,markSending:f.store.markSendingWithBudget},read:snapshot,estimate:async()=>({pc:quote('PC',1,800),mobile:quote('MOBILE',2,700)}),verifyAuthority:f.store.verifyAuthority,verifyEstimateBasis:async()=>true,verifyFinalBidLimit:f.store.verifyBudget,adapterFor:async()=>({changeAndVerify:async x=>{
    if(!await f.store.consumeIntent({intentId:x.intentId,customerId:'123',targetId:x.targetId,groupId:x.groupId,expectedBid:x.expectedBid,desiredBid:x.desiredBid}))return {status:'unconfirmed'};
    sends++;bid=x.desiredBid;return {status:'observed_applied',previousBid:x.expectedBid,appliedBid:bid,retry:'disabled'};
  }})});
  const out=await core.execute(f.claimInput);
  assert.equal(out.status,'applied');assert.equal(sends,1);
  const {rows:[r]}=await pool.query(`SELECT confirmed_bid FROM ${S}.rules WHERE id=$1`,[ruleId]);assert.equal(r.confirmed_bid,700);
  assert.equal((await pool.query(`SELECT state FROM ${S}.attempts`)).rows[0].state,'applied');
});

check('concurrent process stores share the durable same-target duplicate fence',async()=>{
  const f=await fixture(),second=makeStore();
  const claims=await Promise.all([f.claim(),second.claim({...f.claimInput,slotId:randomUUID()})]);
  assert.equal(claims.filter(Boolean).length,1);
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.attempts`)).rows[0].count),1);
});

check('budget arrival atomically stops and warns before an existing claim can mark sending',async()=>{
  const f=await fixture(),c=await f.claim();assert.ok(c);
  assert.equal(await f.spend(10000),true);
  assert.equal(await f.store.markSendingWithBudget(f.intention(c)),false);
  const {rows:[r]}=await pool.query(`SELECT running,stop_reason FROM ${S}.rules WHERE id=$1`,[ruleId]);
  assert.equal(r.running,false);assert.equal(r.stop_reason,'daily_budget_reached');
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.warnings`)).rows[0].count),1);
  assert.equal(await f.spend(10000),true);
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.warnings`)).rows[0].count),1);
});

check('concurrent budget commit is serialized before the final sending transition',async()=>{
  const f=await fixture(),c=await f.claim(),blocker=await pool.connect();
  let settled=false;
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 FOR UPDATE',[connectionId]);
    await blocker.query(`SELECT id FROM ${S}.rules WHERE id=$1 FOR UPDATE`,[ruleId]);
    await blocker.query(`UPDATE ${S}.spend SET spend_won=10000 WHERE rule_id=$1`,[ruleId]);
    const marking=f.store.markSendingWithBudget(f.intention(c)).then(out=>{settled=true;return out;});
    await new Promise(resolve=>setTimeout(resolve,50));assert.equal(settled,false);
    await blocker.query('COMMIT');
    assert.equal(await marking,false);
    assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE id=$1`,[c.attemptId])).rows[0].state,'claimed');
    assert.equal((await pool.query(`SELECT stop_reason FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0].stop_reason,'daily_budget_reached');
  } finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
});

check('budget changes after mark are rechecked at single-use consumption',async()=>{
  const f=await fixture(),c=await f.claim();assert.equal(await f.store.markSendingWithBudget(f.intention(c)),true);
  assert.equal(await f.spend(10000),true);
  assert.equal(await f.store.consumeIntent(f.consume(c)),false);
  const out=await f.store.finish({attemptId:c.attemptId,ruleId,slotId:c.slotId,ruleVersion:0,status:'unconfirmed',reason:'write_unconfirmed'});
  assert.equal(out.recorded,true);assert.equal(out.controlState,'stopped');
  const restarted=makeStore();assert.equal(await restarted.claim({...f.claimInput,slotId:randomUUID()}),null);
});

check('consume checks immutable account/target binding and permits only one consumer',async()=>{
  const f=await fixture(),c=await f.claim();assert.equal(await f.store.markSendingWithBudget(f.intention(c)),true);
  assert.equal(await f.store.consumeIntent({...f.consume(c),customerId:'999'}),false);
  assert.equal(await f.store.consumeIntent({...f.consume(c),targetId:'nad-other'}),false);
  const results=await Promise.all([f.store.consumeIntent(f.consume(c)),makeStore().consumeIntent(f.consume(c))]);
  assert.deepEqual(results.sort(),[false,true]);
});

check('authority generation change between mark and consume prevents transmission',async()=>{
  const f=await fixture(),c=await f.claim();assert.equal(await f.store.markSendingWithBudget(f.intention(c)),true);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET delegation_generation=$2 WHERE id=$1',[connectionId,randomUUID()]);
  assert.equal(await f.store.consumeIntent(f.consume(c)),false);
  assert.equal(await f.store.verifyAuthority({claim:c}),false);
});

check('existing owner deletion reservation blocks consume while audit completion remains possible',async()=>{
  const f=await fixture(),c=await f.claim();await f.store.markSendingWithBudget(f.intention(c));
  await pool.query('INSERT INTO kitsnode_member_private.deletion_access_blocks(subject_id,request_id) VALUES($1,$2)',[owner,randomUUID()]);
  assert.equal(await f.store.consumeIntent(f.consume(c)),false);
  const out=await f.store.finish({attemptId:c.attemptId,ruleId,slotId:c.slotId,ruleVersion:0,status:'unconfirmed',reason:'write_unconfirmed'});
  assert.equal(out.recorded,true);assert.equal(out.controlState,'stopped');
});

check('concurrent owner reservation commits before a blocked consume inspects lifecycle state',async()=>{
  const f=await fixture(),c=await f.claim();await f.store.markSendingWithBudget(f.intention(c));
  const blocker=await pool.connect();let settled=false;
  try {
    await blocker.query('BEGIN');await blocker.query('SELECT id FROM auth.users WHERE id=$1 FOR UPDATE',[owner]);
    await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[owner]);
    await blocker.query('INSERT INTO kitsnode_member_private.deletion_access_blocks(subject_id,request_id) VALUES($1,$2)',[owner,randomUUID()]);
    const consuming=f.store.consumeIntent(f.consume(c)).then(out=>{settled=true;return out;});
    await new Promise(resolve=>setTimeout(resolve,50));assert.equal(settled,false);
    await blocker.query('COMMIT');assert.equal(await consuming,false);
  } finally {await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
});

check('concurrent delegation revocation wins before a blocked consume can proceed',async()=>{
  const f=await fixture(),c=await f.claim();await f.store.markSendingWithBudget(f.intention(c));
  const blocker=await pool.connect();let settled=false;
  try {
    await blocker.query('BEGIN');
    await blocker.query('UPDATE kitsnode_autobid_admin.connections SET active=false WHERE id=$1',[connectionId]);
    const consuming=f.store.consumeIntent(f.consume(c)).then(out=>{settled=true;return out;});
    await new Promise(resolve=>setTimeout(resolve,50));assert.equal(settled,false);
    await blocker.query('COMMIT');assert.equal(await consuming,false);
    assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE id=$1`,[c.attemptId])).rows[0].state,'sending');
  } finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
});

check('an observed response after stop is downgraded and cannot advance confirmed bid',async()=>{
  const f=await fixture(),c=await f.claim();await f.store.markSendingWithBudget(f.intention(c));await f.store.consumeIntent(f.consume(c));
  await f.store.stop({ruleId,actorId:actor.id,operationId:randomUUID()});
  const out=await f.store.finish({attemptId:c.attemptId,ruleId,slotId:c.slotId,ruleVersion:0,status:'applied',reason:'verified_observation'});
  assert.equal(out.status,'unconfirmed');assert.equal(out.reason,'target_or_rule_changed_after_send');assert.equal(out.controlState,'stopped');
  assert.equal((await pool.query(`SELECT confirmed_bid FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0].confirmed_bid,600);
});

check('stop is persistent, authorized and remains available after connection removal',async()=>{
  const f=await fixture(),c=await f.claim();assert.equal(await f.store.markSendingWithBudget(f.intention(c)),true);
  await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=false WHERE id=$1',[connectionId]);
  const operationId=randomUUID(),input={ruleId,actorId:actor.id,operationId};
  const stopped=await f.store.stop(input);
  assert.equal(stopped.stopped,true);assert.equal(stopped.inFlight,true);
  assert.deepEqual(await makeStore().stop(input),stopped);
  assert.equal(await f.store.consumeIntent(f.consume(c)),false);
  assert.equal(await f.store.stop({...input,actorId:owner,operationId:randomUUID()}),null);
});

check('current-day last spend survives read failure but no evidence never becomes zero',async()=>{
  const f=await fixture();const c=await f.claim();assert.ok(c);
  assert.equal(await f.store.verifyBudget({claim:c}),true);
  await pool.query(`DELETE FROM ${S}.spend WHERE rule_id=$1`,[ruleId]);
  assert.equal(await f.store.verifyBudget({claim:c}),false);
  assert.equal(await f.store.markSendingWithBudget(f.intention(c)),false);
});

check('unconfirmed outcome remains quarantined across store recreation and admin restart',async()=>{
  const f=await fixture(),c=await f.claim();await f.store.markSendingWithBudget(f.intention(c));await f.store.consumeIntent(f.consume(c));
  await f.store.finish({attemptId:c.attemptId,ruleId,slotId:c.slotId,ruleVersion:0,status:'unconfirmed',reason:'verification_unavailable'});
  const {rows:[r]}=await pool.query(`SELECT control_version FROM ${S}.rules WHERE id=$1`,[ruleId]);
  const result=await makeStore().startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:Number(r.control_version),reviewedSpend:{date:f.evidence.date,spendWon:100,dataThroughMs:f.evidence.dataThroughMs}});
  assert.equal(result,null);
  // A new tick must not bypass an unresolved attempt persisted in an older slot.
  await pool.query(`UPDATE ${S}.attempts SET slot_ms=slot_ms-600000 WHERE id=$1`,[c.attemptId]);
  await pool.query(`UPDATE ${S}.rules SET running=true WHERE id=$1`,[ruleId]);
  assert.equal(await makeStore().claim({...f.claimInput,slotId:randomUUID()}),null);
});

check('budget stop persists past day rollover and requires reviewed current-day restart',async()=>{
  const f=await fixture();await f.spend(10000);
  await pool.query(`UPDATE ${S}.rules SET stop_day=stop_day-1 WHERE id=$1`,[ruleId]);
  assert.equal(await f.store.claim(f.claimInput),null);
  const next=await time();await pool.query(`UPDATE ${S}.spend SET day_kst=$2,spend_won=100,data_through_ms=$3,observed_at_ms=$3 WHERE rule_id=$1`,[ruleId,next.date,next.ms]);
  const {rows:[r]}=await pool.query(`SELECT control_version FROM ${S}.rules WHERE id=$1`,[ruleId]);
  const args={actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:Number(r.control_version),reviewedSpend:{date:next.date,spendWon:100,dataThroughMs:next.ms}};
  assert.equal(await f.store.startRule({...args,reviewedSpend:{...args.reviewedSpend,spendWon:0}}),null);
  assert.equal((await f.store.startRule(args))?.started,true);
  assert.ok(await f.claim());
});

check('admin registry removal and expired target proof block scheduler execution',async()=>{
  const f=await fixture();await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[actor.id]);
  assert.equal(await f.claim(),null);
  await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor.id]);
  await pool.query("UPDATE kitsnode_autobid_admin.product_targets SET verified_at=clock_timestamp()-interval '2 hour',verified_until=clock_timestamp()-interval '1 hour'");
  assert.equal(await f.claim(),null);
});

check('write permission alone never authorizes an unapproved rule',async()=>{
  const f=await fixture({start:false,approve:false});
  const args={actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{date:f.evidence.date,spendWon:100,dataThroughMs:f.evidence.dataThroughMs}};
  assert.equal(await f.store.startRule(args),null);
  await pool.query(`UPDATE ${S}.rules SET running=true WHERE id=$1`,[ruleId]);
  assert.equal(await f.claim(),null);
});

check('approval is bound to exact reviewed settings, version and expiry',async()=>{
  const f=await fixture({start:false}),review=await f.store.readRuleForApproval({actor,ruleId});
  assert.equal(await f.store.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:{...review.settings,maxBid:5000},evidenceRef:'synthetic-mismatch',termsVersion:'v1',expiresAt:new Date(Date.now()+3000000).toISOString()}),null);
  await pool.query(`UPDATE ${S}.rule_approvals SET approved_at=clock_timestamp()-interval '2 hour',expires_at=clock_timestamp()-interval '1 hour'`);
  const args={actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{date:f.evidence.date,spendWon:100,dataThroughMs:f.evidence.dataThroughMs}};
  assert.equal(await f.store.startRule(args),null);
  assert.equal((await f.store.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:review.settings,evidenceRef:'synthetic-renewal',termsVersion:'v1',expiresAt:new Date(Date.now()+3000000).toISOString()}))?.approved,true);
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.rule_approvals`)).rows[0].count),2);
  assert.equal((await f.store.startRule(args))?.started,true);
  await pool.query(`UPDATE ${S}.rules SET daily_budget_won=daily_budget_won+1 WHERE id=$1`,[ruleId]);
  assert.equal(await f.claim(),null);
});

check('saving a changed rule preserves historical approval and requires new approval',async()=>{
  const f=await fixture();
  const saved=await f.store.saveRule({actor,ruleId,connectionId,expectedRuleVersion:0,productId:'nad-1',campaignId:'cmp-1',groupId:'grp-1',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:12000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true});
  assert.equal(saved.ruleVersion,1);
  assert.equal((await pool.query(`SELECT active FROM ${S}.rule_approvals`)).rows[0].active,false);
  const {rows:[r]}=await pool.query(`SELECT control_version FROM ${S}.rules WHERE id=$1`,[ruleId]);
  assert.equal(await f.store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:1,expectedControlVersion:Number(r.control_version),reviewedSpend:{date:f.evidence.date,spendWon:100,dataThroughMs:f.evidence.dataThroughMs}}),null);
});

check('historical control receipts cannot report a stale start or stop as current state',async()=>{
  const f=await fixture({start:false});
  const startArgs={actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{date:f.evidence.date,spendWon:100,dataThroughMs:f.evidence.dataThroughMs}};
  const started=await f.store.startRule(startArgs);assert.equal(started.started,true);
  assert.deepEqual(await f.store.startRule(startArgs),started);
  assert.equal(await f.store.startRule({...startArgs,operationId:randomUUID(),expectedControlVersion:started.controlVersion}),null);
  assert.equal(Number((await pool.query(`SELECT control_version FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0].control_version),started.controlVersion);
  const stopArgs={ruleId,actorId:actor.id,operationId:randomUUID()};
  const stopped=await f.store.stop(stopArgs);assert.equal(stopped.stopped,true);
  assert.equal(await f.store.startRule(startArgs),null);
  assert.equal((await f.store.startRule({...startArgs,operationId:randomUUID(),expectedControlVersion:stopped.controlVersion}))?.started,true);
  assert.equal(await f.store.stop(stopArgs),null);
  assert.equal((await pool.query(`SELECT running FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0].running,true);
});

check('observations reject unknown or oversized events before opening a transaction',async()=>{
  const f=await fixture();
  await assert.rejects(f.store.observe({event:'arbitrary',data:'fixture'}),/invalid_observation/);
  await assert.rejects(f.store.observe({event:'host_tick',data:'x'.repeat(131073)}),/invalid_observation/);
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.observations`)).rows[0].count),0);
  assert.deepEqual(await f.store.observe({event:'host_tick',status:'completed',reason:'complete'}),{ok:true});
});

check('public roles cannot read persistent rules or invoke transport through the schema',async()=>{
  const f=await fixture();assert.ok(f);
  const db=await pool.connect();try {
    await db.query('BEGIN');await db.query('SET LOCAL ROLE authenticated');
    await assert.rejects(db.query(`SELECT * FROM ${S}.rules`),/permission denied/);
    await db.query('ROLLBACK');
  } finally{db.release();}
});
