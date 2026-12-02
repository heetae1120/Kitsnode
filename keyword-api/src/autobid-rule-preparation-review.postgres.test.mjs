import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {createAutobidRulePreparationStore} from './autobid-rule-preparation-store.mjs';
import {createAutobidRulePreparationHttp} from './autobid-rule-preparation-http.mjs';
const {installRulePreparationBridge}=createRequire(import.meta.url)('../../desktop-admin/rule-preparation-bridge.cjs');

test('independent preparation review rejects null proofs and operation reuse and preserves the budget latch',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:1});await assertIsolatedAutobidPool(pool);
 const db=await pool.connect(),actor=randomUUID(),owner=randomUUID(),session=randomUUID(),connection=randomUUID(),cg=randomUUID(),dg=randomUUID(),expiry=Date.now()+3000000;
 t.after(async()=>{try{await db.query('ROLLBACK');}finally{db.release();await pool.end();}});
 await db.query('BEGIN');
 await db.query('INSERT INTO auth.users(id) VALUES($1),($2)',[actor,owner]);
 await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[session,actor]);
 await db.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor]);
 await db.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 await db.query(`INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,configure_allowed,write_allowed,evidence_ref,terms_version,delegation_scope,delegation_expires_at)
 VALUES($1,$2,'954202','954303',1,$3,$4,true,true,true,true,'synthetic review delegation','fixture-v1','synthetic exact preparation scope',to_timestamp($5/1000.0))`,[connection,owner,cg,dg,expiry]);
 await db.query(`INSERT INTO kitsnode_autobid_admin.product_targets(connection_id,product_id,campaign_id,group_id,connection_generation,delegation_generation,active,verified_until) VALUES($1,'nad-independent','cmp-independent','grp-independent',$2,$3,true,clock_timestamp()+interval '5 minutes')`,[connection,cg,dg]);
 await db.query(`INSERT INTO kitsnode_autobid_admin.product_drafts(connection_id,product_id,generation,revision,settings) VALUES($1,'nad-independent',$2,1,$3::jsonb)`,[connection,dg,JSON.stringify({minBid:50,maxBid:1000,maxChange:100,dailyBudget:1000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900})})]);
 const call=async(action,input={},observation=null)=>{
  await db.query('SET LOCAL ROLE kitsnode_autobid_config_server');
  try{return (await db.query('SELECT kitsnode_autobid_admin.rule_preparation($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) AS state',[actor,session,expiry,connection,'nad-independent',action,JSON.stringify(input),observation===null?null:JSON.stringify(observation)])).rows[0].state;}
  finally{await db.query('RESET ROLE');}
 };
 const observation=async()=>{const {settings,ruleId,ruleVersion,controlVersion,...binding}=await call('context');return {binding,bid:300,observedAtMs:Date.now(),useGroupBid:false,source:'naver_searchad'};};
 const prepare=async()=>call('prepare',{},await observation());
 const saveInput=(s,operationId=randomUUID())=>({preparationId:s.preparationId,operationId,settingsFingerprint:s.settingsFingerprint,singleWriterAgreement:true});
 const approveInput=(s,operationId=randomUUID())=>({preparationId:s.preparationId,operationId,ruleId:s.ruleId,ruleVersion:s.ruleVersion,controlVersion:s.controlVersion,settingsFingerprint:s.settingsFingerprint,evidenceRef:'synthetic exact review',termsVersion:'fixture-v1',expiresAtMs:Date.now()+300000,confirmed:true});
 const isolated=async(name,run)=>t.test(name,async()=>{await db.query('SAVEPOINT independent_case');try{await run();}finally{await db.query('ROLLBACK TO SAVEPOINT independent_case');await db.query('RELEASE SAVEPOINT independent_case');}});
 await isolated('a present JSON null source is not a provider observation',async()=>{
  assert.equal(await call('prepare',{}, {...await observation(),source:null}),null);
  assert.equal((await db.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[connection])).rows[0].n,0);
 });
 await isolated('a present JSON null fingerprint cannot create a rule',async()=>{
  const s=await prepare();assert.equal(s.stage,'prepared');
  assert.equal(await call('save',{...saveInput(s),settingsFingerprint:null},await observation()),null);
  assert.equal((await db.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connection])).rows[0].n,0);
 });
 await isolated('save and approve cannot consume the same operation UUID',async()=>{
  const prepared=await prepare(),operationId=randomUUID(),saved=await call('save',saveInput(prepared,operationId),await observation());assert.equal(saved.stage,'saved');
  assert.equal(await call('approve',approveInput(saved,operationId),await observation()),null);
  assert.equal((await db.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=$1',[saved.ruleId])).rows[0].n,0);
 });
 await isolated('preparing and saving new settings preserves same-day budget stop and keeps gate off',async()=>{
  const first=await prepare(),saved=await call('save',saveInput(first),await observation());
  await db.query("UPDATE kitsnode_autobid_execution.rules SET stop_reason='daily_budget_reached',stop_day=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date WHERE id=$1",[saved.ruleId]);
  const next=await prepare(),resaved=await call('save',saveInput(next),await observation());assert.equal(resaved.ruleVersion,saved.ruleVersion+1);assert.equal(resaved.running,false);
  const row=(await db.query('SELECT stop_reason,running FROM kitsnode_autobid_execution.rules WHERE id=$1',[saved.ruleId])).rows[0];assert.deepEqual(row,{stop_reason:'daily_budget_reached',running:false});
  assert.equal((await db.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled,false);
 });
 await isolated('main IPC through HTTP and the actual store accepts all three PostgreSQL result contracts',async()=>{
  // Keep this independent fixture rollback-only. Store transactions use nested
  // savepoints; every application statement still executes as the ordinary
  // configuration role, including its permission and function boundaries.
  const nestedPool={connect:async()=>({
   async query(sql,args){
    if(sql==='BEGIN'){await db.query('SAVEPOINT actual_store_operation');await db.query('SET LOCAL ROLE kitsnode_autobid_config_server');return;}
    if(sql==='COMMIT'){await db.query('RESET ROLE');return db.query('RELEASE SAVEPOINT actual_store_operation');}
    if(sql==='ROLLBACK'){await db.query('ROLLBACK TO SAVEPOINT actual_store_operation');await db.query('RESET ROLE');return db.query('RELEASE SAVEPOINT actual_store_operation');}
    return db.query(sql,args);
   },release(){},
  })};
  const trustedActor={id:actor,sessionId:session,expiresAtMs:expiry,generation:randomUUID()},token='synthetic-preparation-token';
  const store=createAutobidRulePreparationStore({enabled:true,pool:nestedPool,trustedAdminActorId:actor});
  const http=createAutobidRulePreparationHttp({enabled:true,origin:'https://desktop.integration.invalid',verifySession:async value=>value===token?trustedActor:null,allowRequest:async()=>true,store,
   readObservation:async({context})=>{const {settings,ruleId,ruleVersion,controlVersion,...binding}=context;return {binding,bid:300,observedAtMs:Date.now(),useGroupBid:false,source:'naver_searchad'};}});
  const frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false},event={sender:webContents,senderFrame:frame},handlers=new Map();
  const dispose=installRulePreparationBridge({enabled:true,ipcMain:{handle:(name,handler)=>handlers.set(name,handler),removeHandler:name=>handlers.delete(name)},webContents,
   getSession:()=>({actorId:actor,sessionId:session,token,expiresAtMs:expiry}),subscribeSession:()=>()=>{},serverOrigin:'https://server.integration.invalid',requestOrigin:'https://desktop.integration.invalid',transport:(url,options)=>http(new Request(url,options))});
  try{
   const target={connectionId:connection,productId:'nad-independent'};
   const prepared=await handlers.get('rule-preparation:prepare')(event,target);assert.equal(prepared.status,'ready');assert.equal(prepared.state.stage,'prepared');
   const saved=await handlers.get('rule-preparation:save')(event,{...target,...saveInput(prepared.state)});assert.equal(saved.status,'ready');assert.equal(saved.state.stage,'saved');assert.equal(saved.state.running,false);
   const approved=await handlers.get('rule-preparation:approve')(event,{...target,...approveInput(saved.state)});assert.equal(approved.status,'ready');assert.equal(approved.state.stage,'approved');assert.equal(approved.state.running,false);
   assert.equal((await db.query('SELECT running FROM kitsnode_autobid_execution.rules WHERE id=$1',[saved.state.ruleId])).rows[0].running,false);
   assert.equal((await db.query('SELECT active FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=$1',[saved.state.ruleId])).rows[0].active,true);
   assert.equal((await db.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled,false);
  }finally{dispose();assert.equal(handlers.size,0);}
 });
});
