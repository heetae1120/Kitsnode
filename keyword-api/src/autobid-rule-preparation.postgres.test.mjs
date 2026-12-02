import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createRequire} from 'node:module';
const {validRulePreparationState:validDesktopState}=createRequire(import.meta.url)('../../desktop-admin/rule-preparation-bridge.cjs');
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {createAutobidRulePreparationStore} from './autobid-rule-preparation-store.mjs';
import {createAutobidRulePreparationReader,preparationBindingKeys} from './autobid-rule-preparation-reader.mjs';
import {createAutobidRulePreparationHttp} from './autobid-rule-preparation-http.mjs';

test('draft preparation and independent approval run through ordinary role, GET-only provider and exact HTTP review',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:5});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),owner=randomUUID(),sid=randomUUID(),connectionId=randomUUID(),cg=randomUUID(),dg=randomUUID(),role='preparation_'+randomUUID().replaceAll('-','');let runtime;
 const previous=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 t.after(async()=>{try{await runtime?.end();
  const ids=(await pool.query('SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connectionId])).rows.map(r=>r.id);
  for(const table of ['warnings','rule_approvals','control_operations','attempts','spend'])await pool.query('DELETE FROM kitsnode_autobid_execution.'+table+' WHERE rule_id=ANY($1::uuid[])',[ids]);
  await pool.query('DELETE FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connectionId]);
  for(const table of ['operations','product_drafts','product_targets'])await pool.query('DELETE FROM kitsnode_autobid_admin.'+table+' WHERE connection_id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[previous.ready,previous.version]);await pool.query('DELETE FROM auth.users WHERE id=ANY($1::uuid[])',[[admin,owner]]);await pool.query('DROP ROLE IF EXISTS '+role);
 }finally{await pool.end();}});
 await pool.query('CREATE ROLE '+role+' LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; GRANT kitsnode_autobid_config_server TO '+role);
 const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;runtime=new pg.Pool({connectionString:uri.href,max:3});
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const expiry=Date.now()+3000000,actor={id:admin,sessionId:sid,expiresAtMs:expiry};
 await pool.query(`INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,configure_allowed,write_allowed,evidence_ref,terms_version,delegation_scope,delegation_expires_at) VALUES($1,$2,'957202','957303',1,$3,$4,true,true,true,true,'synthetic reviewed delegation','fixture-v1','synthetic preparation scope',to_timestamp($5/1000.0))`,[connectionId,owner,cg,dg,expiry]);
 await pool.query(`INSERT INTO kitsnode_autobid_admin.product_targets(connection_id,product_id,campaign_id,group_id,connection_generation,delegation_generation,active,verified_until) VALUES($1,'nad-preparation','cmp-preparation','grp-preparation',$2,$3,true,clock_timestamp()+interval '5 minutes')`,[connectionId,cg,dg]);
 const windows=fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),draft={minBid:50,maxBid:1000,maxChange:100,dailyBudget:1000,windows};
 await pool.query('INSERT INTO kitsnode_autobid_admin.product_drafts(connection_id,product_id,generation,revision,settings) VALUES($1,$2,$3,1,$4::jsonb)',[connectionId,'nad-preparation',dg,JSON.stringify(draft)]);
 const store=createAutobidRulePreparationStore({enabled:true,pool:runtime,trustedAdminActorId:admin}),base={actor,connectionId,productId:'nad-preparation'};
 let currentBid=300,mode=false,providerCalls=0;const readObservation=createAutobidRulePreparationReader({enabled:true,getOperatorCredentials:async()=>({apiKey:'SYNTHETIC-KEY',secretKey:'SYNTHETIC-SECRET',principalCustomerId:'957101'}),fetcher:async(url,options)=>{
  providerCalls++;assert.equal(options.method,'GET');assert.equal(options.redirect,'error');const path=new URL(url).pathname;
  return Response.json(path==='/ad-accounts'?{content:[{adAccountNo:'957303',roleName:'MASTER',adAccount:{masterCustomerId:'957202'}}],last:true}:path==='/ncc/adgroups/grp-preparation'?{customerId:'957202',nccAdgroupId:'grp-preparation',nccCampaignId:'cmp-preparation'}:{customerId:'957202',nccAdId:'nad-preparation',nccAdgroupId:'grp-preparation',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:currentBid,useGroupBidAmt:mode}});
 }});
 const origin='https://desktop.invalid',http=createAutobidRulePreparationHttp({enabled:true,origin,verifySession:async token=>token==='synthetic-token'?actor:null,allowRequest:async()=>true,store,readObservation});
 const post=async body=>http(new Request(origin+'/api/admin/rule-preparation',{method:'POST',headers:{origin,authorization:'Bearer synthetic-token','content-type':'application/json'},body:JSON.stringify({connectionId,productId:'nad-preparation',...body})}));
 const prepare=async()=>{const response=await post({action:'prepare'});assert.equal(response.status,200);return (await response.json()).state;};
 const save=async(s,extra={})=>post({action:'save',preparationId:s.preparationId,operationId:randomUUID(),settingsFingerprint:s.settingsFingerprint,singleWriterAgreement:true,...extra});
 const approve=async(s,extra={})=>post({action:'approve',preparationId:s.preparationId,operationId:randomUUID(),ruleId:s.ruleId,ruleVersion:s.ruleVersion,controlVersion:s.controlVersion,settingsFingerprint:s.settingsFingerprint,evidenceRef:'synthetic exact advertiser agreement',termsVersion:'fixture-v1',expiresAtMs:Date.now()+300000,confirmed:true,...extra});
 let prepared,saved,approved;
 await t.test('ordinary role cannot read snapshots or directly create rules or approvals',async()=>{
  const checks=(await runtime.query("SELECT has_table_privilege(current_user,'kitsnode_autobid_execution.rule_preparations','SELECT,INSERT,UPDATE,DELETE') AS snapshots,has_table_privilege(current_user,'kitsnode_autobid_execution.rules','INSERT,UPDATE,DELETE') AS rules,has_table_privilege(current_user,'kitsnode_autobid_execution.rule_approvals','INSERT,UPDATE,DELETE') AS approvals")).rows[0];assert.deepEqual(checks,{snapshots:false,rules:false,approvals:false});
  prepared=await prepare();assert.equal(validDesktopState(prepared,Date.now()),true);assert.equal(prepared.ruleVersion,-1);assert.equal(prepared.stage,'prepared');assert.equal(prepared.currentBid,300);assert.equal(Object.keys(prepared).length,15);assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connectionId])).rows[0].n,0);
 });
 await t.test('save rereads current individual bid and refuses client-supplied baseline or missing agreement',async()=>{
  currentBid=310;assert.equal((await save(prepared)).status,409);currentBid=300;mode=true;assert.equal((await save(prepared)).status,409);mode=false;
  assert.equal((await save(prepared,{currentBid:300})).status,400);assert.equal((await save(prepared,{singleWriterAgreement:false})).status,400);
  const response=await save(prepared);assert.equal(response.status,200);saved=(await response.json()).state;assert.equal(validDesktopState(saved,Date.now()),true);assert.equal(saved.stage,'saved');assert.equal(saved.running,false);assert.equal(saved.ruleVersion,0);assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=$1',[saved.ruleId])).rows[0].n,0);
 });
 await t.test('approval is a separate exact review, bounded to delegation and stopped rule',async()=>{
  assert.equal((await approve(saved,{settingsFingerprint:'f'.repeat(64)})).status,409);assert.equal((await approve(saved,{expiresAtMs:expiry+1000})).status,409);assert.equal((await approve(saved,{evidenceRef:'unsafe\nreference'})).status,400);
  currentBid=320;assert.equal((await approve(saved)).status,409);currentBid=300;
  const response=await approve(saved);assert.equal(response.status,200);approved=(await response.json()).state;assert.equal(validDesktopState(approved,Date.now()),true);assert.equal(approved.stage,'approved');assert.equal(approved.running,false);
  const row=(await pool.query('SELECT r.running,g.enabled,a.settings_fingerprint FROM kitsnode_autobid_execution.rules r CROSS JOIN kitsnode_autobid_execution.gate g JOIN kitsnode_autobid_execution.rule_approvals a ON a.rule_id=r.id WHERE r.id=$1',[saved.ruleId])).rows[0];assert.equal(row.running,false);assert.equal(row.enabled,false);assert.equal(row.settings_fingerprint,approved.settingsFingerprint);
 });
 await t.test('stale draft, session and superseded nonce cannot be consumed',async()=>{
  const first=await prepare(),second=await prepare();assert.equal((await save(first)).status,409);
  await pool.query('UPDATE kitsnode_autobid_admin.product_drafts SET revision=revision+1 WHERE connection_id=$1',[connectionId]);assert.equal((await save(second)).status,409);
  const next=await prepare();assert.equal(await store.call({...base,actor:{...actor,sessionId:randomUUID()},action:'save',input:{preparationId:next.preparationId,operationId:randomUUID(),settingsFingerprint:next.settingsFingerprint,singleWriterAgreement:true},observation:{}}),null);
 });
 await t.test('unknown target requests and running rules cannot replace the confirmed baseline',async()=>{
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=true WHERE id=$1',[saved.ruleId]);assert.equal((await post({action:'prepare'})).status,409);await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=false WHERE id=$1',[saved.ruleId]);
  await pool.query("INSERT INTO kitsnode_autobid_execution.attempts(id,rule_id,slot_id,slot_ms,rule_version,control_version,customer_id,product_id,connection_generation,delegation_generation,window_start_ms,window_end_ms,window_max_bid,before_bid,state) VALUES($1,$2,$3,0,0,0,'957202','nad-preparation',$4,$5,0,600000,900,300,'unconfirmed')",[randomUUID(),saved.ruleId,randomUUID(),cg,dg]);
  assert.equal((await post({action:'prepare'})).status,409);await pool.query('DELETE FROM kitsnode_autobid_execution.attempts WHERE rule_id=$1',[saved.ruleId]);
 });
 await t.test('same save operation is idempotent, later control changes and expired snapshots cannot replay',async()=>{
  const next=await prepare(),operationId=randomUUID(),first=await save(next,{operationId});assert.equal(first.status,200);const savedAgain=(await first.json()).state;
  const replay=await save(next,{operationId});assert.equal(replay.status,200);assert.equal((await replay.json()).state.ruleVersion,savedAgain.ruleVersion);
  await pool.query('UPDATE kitsnode_autobid_execution.rules SET control_version=control_version+1 WHERE id=$1',[savedAgain.ruleId]);assert.equal((await save(next,{operationId})).status,409);
  const fresh=await prepare();await pool.query('UPDATE kitsnode_autobid_execution.rule_preparations SET observed_at_ms=observed_at_ms-150000,expires_at_ms=expires_at_ms-150000 WHERE id=$1',[fresh.preparationId]);assert.equal((await save(fresh)).status,409);
 });
 await t.test('null draft budget and expiry while waiting on the connection lock cannot create snapshots',async()=>{
  await pool.query("UPDATE kitsnode_autobid_admin.product_drafts SET settings=jsonb_set(settings,'{dailyBudget}','null'::jsonb) WHERE connection_id=$1",[connectionId]);assert.equal((await post({action:'prepare'})).status,409);
  await pool.query("UPDATE kitsnode_autobid_admin.product_drafts SET settings=jsonb_set(settings,'{dailyBudget}','1000'::jsonb) WHERE connection_id=$1",[connectionId]);
  const context=await store.call({...base,action:'context'}),observation=await readObservation({context}),before=(await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[connectionId])).rows[0].n;
  const blocker=await pool.connect();let pending;
  try{await blocker.query('BEGIN');await blocker.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 FOR UPDATE',[connectionId]);pending=store.call({...base,actor:{...actor,expiresAtMs:Date.now()+200},action:'prepare',observation});await new Promise(resolve=>setTimeout(resolve,350));await blocker.query('COMMIT');assert.equal(await pending,null);}
  finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[connectionId])).rows[0].n,before);
 });
 await t.test('disconnect deletes ephemeral snapshots and owner-only expiry cleanup rejects app callers',async()=>{
  const next=await prepare();assert.ok(providerCalls>=3);await pool.query('UPDATE kitsnode_autobid_admin.connections SET active=false WHERE id=$1',[connectionId]);assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[connectionId])).rows[0].n,0);assert.equal((await save(next)).status,409);
  assert.equal((await runtime.query("SELECT has_function_privilege(current_user,'kitsnode_autobid_admin.purge_rule_preparations(integer)','EXECUTE') AS ok")).rows[0].ok,false);
 });
});
