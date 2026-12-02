import test,{beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {reviewUncertainAttempts,uncertainAttemptStates} from '../../scripts/review-uncertain-attempts.mjs';
import {readStandaloneSourceManifest} from '../../scripts/provision-admin-standalone.mjs';
const url=process.env.KITS_AUTOBID_TEST_DB_URL;
if(url&&!/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):\d+\/postgres$/.test(url))throw Error('isolated_local_database_required');
const pool=url?new pg.Pool({connectionString:url,max:5}):null;if(pool)await assertIsolatedAutobidPool(pool);
const actor={id:'a1111111-1111-4111-8111-111111111111',sessionId:'a2222222-2222-4222-8222-222222222222'},owner='a3333333-3333-4333-8333-333333333333',connectionId='a4444444-4444-4444-8444-444444444444';
const check=(name,fn)=>test(name,{skip:!pool},fn);
after(async()=>{await pool?.end();});
beforeEach(async()=>{if(!pool)return;await pool.query('TRUNCATE kitsnode_member_private.deletion_access_blocks,kitsnode_autobid_admin.member_lifecycle_blocks');await pool.query('TRUNCATE kitsnode_autobid_execution.rules,kitsnode_autobid_admin.connections,auth.sessions,kitsnode_member_private.protected_admin_subjects,auth.users CASCADE; UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=1;UPDATE kitsnode_autobid_execution.gate SET enabled=false;');await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[actor.id,owner]);await pool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[actor.sessionId,actor.id]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor.id]);});
async function fixture(){
 await pool.query('UPDATE kitsnode_member_private.deployment_profile SET source_manifest=$1::jsonb',[JSON.stringify(Object.fromEntries((await readStandaloneSourceManifest()).map(item=>[item.source,item.sha256])))]);
 const admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id}),store=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:actor.id,resolveActor:async()=>actor});
 const c=await admin.recordConnection({actor,connectionId,ownerId:owner,customerId:'1234567',adAccountId:'7654321',expectedRevision:0,operationId:randomUUID(),evidence:{reference:'synthetic',termsVersion:'v1',scope:'synthetic product',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}});
 const attempts=[];
 for(const [index,state] of uncertainAttemptStates.entries()){
  const ruleId=randomUUID(),attemptId=randomUUID(),productId=`nad-private-${index}`;
  await admin.recordVerifiedTarget({actor,connectionId,productId,campaignId:'cmp-private',groupId:'grp-private',connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration,verifiedUntil:new Date(Date.now()+300000).toISOString()});
  const saved=await store.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId,campaignId:'cmp-private',groupId:'grp-private',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:10000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true});assert.ok(saved);
  const slot=Math.floor(Date.now()/600000)*600000;
  await pool.query(`INSERT INTO kitsnode_autobid_execution.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,proposed_bid,state,reason,connection_id,campaign_id,group_id,attempt_version) VALUES($1,$2,$3,$4,0,0,'1234567',$5,$6,$7,$4,$8,900,600,700,$9,'PRIVATE-RAW-REASON',$10,'cmp-private','grp-private',2)`,[attemptId,ruleId,randomUUID(),slot,productId,c.connectionGeneration,c.delegationGeneration,slot+600000,state,connectionId]);attempts.push(attemptId);
 }
 return attempts;
}
const state=async()=>JSON.stringify((await pool.query("SELECT (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM kitsnode_autobid_execution.attempts a) AS attempts,(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM kitsnode_autobid_execution.rules r) AS rules,(SELECT count(*) FROM kitsnode_autobid_execution.rule_approvals)::text AS approvals,(SELECT count(*) FROM kitsnode_autobid_execution.reconciliations)::text AS reconciliations,(SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton) AS gate")).rows);

check('real PostgreSQL quarantine inspection preserves attempts, rules, approvals and gate exactly',async()=>{
 await fixture();const before=await state(),report=await reviewUncertainAttempts({pool,trustedAdminActorId:actor.id});assert.equal(report.ok,true,JSON.stringify(report));assert.equal(report.counts.total,5);assert.equal(report.cases.length,5);assert.equal(await state(),before);assert.doesNotMatch(JSON.stringify(report),/1234567|7654321|nad-private|PRIVATE-RAW|cmp-private|grp-private/);assert.ok(report.cases.every(item=>item.action==='keep_quarantined'&&item.retry==='disabled'));
});
check('real paging is bounded and incomplete historical or changed generation fields never become verified proof',async()=>{
 const attempts=await fixture();await pool.query('UPDATE kitsnode_autobid_execution.attempts SET connection_id=NULL,campaign_id=NULL,group_id=NULL WHERE id=$1',[attempts[0]]);await pool.query('UPDATE kitsnode_autobid_admin.connections SET delegation_generation=$1',[randomUUID()]);
 const first=await reviewUncertainAttempts({pool,trustedAdminActorId:actor.id,limit:2});assert.equal(first.hasMore,true);assert.equal(first.counts.total,5);const second=await reviewUncertainAttempts({pool,trustedAdminActorId:actor.id,limit:2,afterAttemptId:first.nextCursor});assert.equal(second.cases.length,2);assert.equal(second.counts.total,5);
 const all=await reviewUncertainAttempts({pool,trustedAdminActorId:actor.id});assert.ok(all.cases.find(item=>item.attemptId===attempts[0]).evidenceRequiresReview.includes('historical_scope_missing'));assert.ok(all.cases.every(item=>item.scopeFields.currentConnectionMatchesHistoricalFields===false));assert.ok(all.cases.every(item=>item.originalOutcome==='unknown'));
});
check('counts and page use the same read-only repeatable snapshot despite a concurrent committed change',async()=>{
 const attempts=await fixture();let changed=false;
 const wrapped={connect:async()=>{const db=await pool.connect();return {query:async(text,values)=>{const result=await db.query(text,values);if(text.startsWith('SELECT state,count')&&!changed){changed=true;await pool.query("UPDATE kitsnode_autobid_execution.attempts SET state='blocked' WHERE id=$1",[attempts[0]]);}return result;},release:db.release.bind(db)};}};
 const report=await reviewUncertainAttempts({pool:wrapped,trustedAdminActorId:actor.id});assert.equal(report.ok,true,JSON.stringify(report));assert.equal(report.counts.total,5);assert.equal(report.cases.length,5);assert.equal(Number((await pool.query("SELECT count(*) FROM kitsnode_autobid_execution.attempts WHERE state<>'blocked'")).rows[0].count),4);
});
check('configuration role cannot use the owner report and database errors do not reveal rows',async()=>{
 await fixture();const before=await state();
 const wrapped={connect:async()=>{const db=await pool.connect();return {query:async(text,values)=>{const result=await db.query(text,values);if(text.startsWith('BEGIN '))await db.query('SET LOCAL ROLE kitsnode_autobid_config_server');return result;},release:db.release.bind(db)};}};
 const report=await reviewUncertainAttempts({pool:wrapped,trustedAdminActorId:actor.id});assert.equal(report.ok,false);assert.equal(report.cases,undefined);assert.doesNotMatch(JSON.stringify(report),/permission denied|postgresql|PRIVATE|1234567/);assert.equal(await state(),before);
});
