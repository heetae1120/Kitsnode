import test,{beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidDailyBudgetStore} from './autobid-daily-budget-store.mjs';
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
async function call(action,payload,{role='kitsnode_autobid_execution_worker',admin=actor.id,onDispatch}={}){
 assert.ok(['kitsnode_autobid_execution_worker','kitsnode_autobid_config_server','anon','authenticated','service_role'].includes(role));
 const db=await pool.connect();try{await db.query('BEGIN');await db.query(`SET LOCAL ROLE ${role}`);onDispatch?.(db.processID);const value=(await db.query('SELECT kitsnode_autobid_admin.worker_action($1,$2,$3::jsonb) AS result',[admin,action,JSON.stringify(payload)])).rows[0].result;await db.query('COMMIT');return value;}catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
async function fixture(){
 const admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id});
 const connection=await admin.recordConnection({actor,connectionId,ownerId:owner,customerId:'88001',adAccountId:'88002',expectedRevision:0,operationId:randomUUID(),evidence:{reference:'synthetic delegated writer',termsVersion:'fixture-v1',scope:'exact synthetic worker product settings',expiresAt:new Date(Date.now()+3500000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}});assert.equal(connection.ok,true);
 await admin.recordVerifiedTarget({actor,connectionId,productId:'nad-worker-review',campaignId:'cmp-worker-review',groupId:'grp-worker-review',connectionGeneration:connection.connectionGeneration,delegationGeneration:connection.delegationGeneration,verifiedUntil:new Date(Date.now()+300000).toISOString()});
 const store=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:actor.id,resolveActor:async()=>actor,maxLatenessMs:599999,reportedBudgetEnabled:true});
 assert.equal((await store.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-worker-review',campaignId:'cmp-worker-review',groupId:'grp-worker-review',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:1000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true})).ruleVersion,0);
 const review=await store.readRuleForApproval({actor,ruleId});await store.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:review.settings,evidenceRef:'synthetic exact worker agreement',termsVersion:'fixture-v1',expiresAt:new Date(Date.now()+240000).toISOString()});
 const binding=await admin.resolveReportTarget({actor,connectionId,productId:'nad-worker-review'}),budget=createAutobidDailyBudgetStore({enabled:true,pool,trustedAdminActorId:actor.id});
 const observedAtMs=Date.now(),date=new Date(observedAtMs+32400000).toISOString().slice(0,10);
 assert.ok(await budget.recordObservation({actor,binding,result:{status:'observed',source:'naver_searchad_daily_reported',basis:'reported_cumulative',coverage:'unverified',dataThroughMs:null,budgetEligible:false,binding:{customerId:'88001',targetId:'nad-worker-review',date},spendWon:100,observedAtMs,currency:'KRW',vatIncluded:true,mayBeDelayed:true}}));
 assert.equal((await store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{date,spendWon:100,observedAtMs,basis:'reported_cumulative'}})).started,true);
 const request={ruleId,slotId:randomUUID(),ruleVersion:0,expectedSlotMs:Math.floor(Date.now()/600000)*600000,maxLatenessMs:599999};
 const claim=()=>call('claim',request);
 const mark=c=>({ruleId,attemptId:c.attemptId,slotId:c.slotId,ruleVersion:c.ruleVersion,beforeBid:c.confirmedBid,proposedBid:700,windowStartsAtMs:c.windowStartsAtMs,windowEndsAtMs:c.windowEndsAtMs,windowMaxBid:c.windowMaxBid,maxLatenessMs:599999});
 const consume=c=>({attemptId:c.attemptId,customerId:c.customerId,targetId:c.productId,groupId:c.groupId,expectedBid:c.confirmedBid,desiredBid:700,maxLatenessMs:599999});
 return {store,request,claim,mark,consume};
}
check('worker RPC cannot be called by configuration/API roles and the worker cannot access tables or owner helpers directly',async()=>{
 await fixture();for(const role of ['kitsnode_autobid_config_server','anon','authenticated','service_role'])await assert.rejects(call('observe',{event:{event:'tick_started'}},{role}),error=>error.code==='42501');
 const db=await pool.connect();try{await db.query('BEGIN');await db.query('SET LOCAL ROLE kitsnode_autobid_execution_worker');await assert.rejects(db.query(`SELECT * FROM ${S}.rules`),error=>error.code==='42501');await db.query('ROLLBACK');await db.query('BEGIN');await db.query('SET LOCAL ROLE kitsnode_autobid_execution_worker');await assert.rejects(db.query('SELECT kitsnode_autobid_admin.worker_rule($1,$2,true,NULL)',[actor.id,ruleId]),error=>error.code==='42501');}finally{await db.query('ROLLBACK');db.release();}
});
check('JSON null cannot remove claim version, slot, or lateness fences at the SQL RPC boundary',async()=>{
 const f=await fixture();for(const key of ['ruleVersion','expectedSlotMs','maxLatenessMs','slotId'])assert.equal(await call('claim',{...f.request,[key]:null}),null,key);
 assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${S}.attempts`)).rows[0].n,0);
});
check('JSON null cannot advance a claimed attempt or erase bid/window bounds',async()=>{
 const f=await fixture(),claim=await f.claim();assert.ok(claim);
 for(const key of ['beforeBid','proposedBid','windowStartsAtMs','windowEndsAtMs','windowMaxBid','maxLatenessMs'])assert.equal(await call('mark',{...f.mark(claim),[key]:null}),null,key);
 const row=(await pool.query(`SELECT state,proposed_bid FROM ${S}.attempts WHERE id=$1`,[claim.attemptId])).rows[0];assert.deepEqual(row,{state:'claimed',proposed_bid:null});
});
check('a target proof preserves its genuine observation timestamp instead of stamping an older observation as newly verified',async()=>{
 await fixture();const binding=await call('context',{ruleId});assert.ok(binding);const now=Date.now(),observedAtMs=Math.max(Math.floor(now/600000)*600000,now-1000);
 assert.deepEqual(await call('record_target',{ruleId,binding,observedAtMs}),{ok:true});
 const row=(await pool.query('SELECT floor(extract(epoch FROM verified_at)*1000)::bigint AS observed FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId])).rows[0];assert.equal(Number(row.observed),observedAtMs);
});
check('lateness is checked again before mark and consume, not only when claiming the slot',async()=>{
 const f=await fixture(),claim=await f.claim();assert.ok(claim);await new Promise(resolve=>setTimeout(resolve,3));
 assert.equal(await call('mark',{...f.mark(claim),maxLatenessMs:1}),null);assert.equal(await call('mark',f.mark(claim)),true);
 assert.equal(await call('consume',{...f.consume(claim),maxLatenessMs:1}),null);assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE id=$1`,[claim.attemptId])).rows[0].state,'sending');
});
check('a manual stop wins before single consumption and cannot be undone by an already prepared intention',async()=>{
 const f=await fixture(),claim=await f.claim();assert.equal(await call('mark',f.mark(claim)),true);assert.equal((await f.store.stop({ruleId,actorId:actor.id,operationId:randomUUID()})).stopped,true);
 assert.equal(await call('consume',f.consume(claim)),null);assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE id=$1`,[claim.attemptId])).rows[0].state,'sending');
});
check('approval expiry while waiting for the attempt lock cannot cross the sending boundary',async()=>{
 const f=await fixture(),claim=await f.claim(),blocker=await pool.connect();let pending;
 try{
  await pool.query(`UPDATE ${S}.rule_approvals SET expires_at=clock_timestamp()+interval '800 milliseconds' WHERE rule_id=$1 AND active`,[ruleId]);
  await blocker.query('BEGIN');await blocker.query(`SELECT id FROM ${S}.attempts WHERE id=$1 FOR UPDATE`,[claim.attemptId]);
  let pid;pending=call('mark',f.mark(claim),{onDispatch:value=>{pid=value;}}).then(value=>({value}),error=>({error}));
  const deadline=Date.now()+600;let waiting=false;
  while(Date.now()<deadline){if(pid&&(await pool.query("SELECT wait_event_type='Lock' AS waiting FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0]?.waiting===true){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}
  assert.equal(waiting,true,'worker must be waiting on the attempt before expiry');
  await new Promise(resolve=>setTimeout(resolve,900));await blocker.query('COMMIT');const completed=await pending;assert.equal(completed.error,undefined);assert.equal(completed.value,null);
  assert.deepEqual((await pool.query(`SELECT state,proposed_bid FROM ${S}.attempts WHERE id=$1`,[claim.attemptId])).rows[0],{state:'claimed',proposed_bid:null});
 }finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();await pending?.catch(()=>{});}
});
check('a matching provider result after revocation is recorded as uncertain without changing the confirmed baseline',async()=>{
 const f=await fixture(),claim=await f.claim();assert.equal(await call('mark',f.mark(claim)),true);assert.equal(await call('consume',f.consume(claim)),true);
 await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=false WHERE id=$1',[connectionId]);
 const result=await call('finish',{ruleId,attemptId:claim.attemptId,slotId:claim.slotId,ruleVersion:claim.ruleVersion,status:'applied',reason:'verified_observation'});assert.equal(result.status,'unconfirmed');assert.equal(result.reason,'target_or_rule_changed_after_send');
 assert.deepEqual((await pool.query(`SELECT running,confirmed_bid FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0],{running:false,confirmed_bid:600});
 assert.equal(await call('consume',f.consume(claim)),null);
});
