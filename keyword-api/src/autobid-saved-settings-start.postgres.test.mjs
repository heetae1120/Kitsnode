import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidRulePreparationStore} from './autobid-rule-preparation-store.mjs';
import {createAutobidRulePreparationReader} from './autobid-rule-preparation-reader.mjs';
import {createAutobidIndividualBidSetup} from './autobid-individual-bid-setup.mjs';
import {preparationBindingKeys} from './autobid-rule-preparation-reader.mjs';
import {createAutobidExecutionControlStore} from './autobid-execution-control-store.mjs';
import {createAutobidDailyBudgetStore} from './autobid-daily-budget-store.mjs';
import {createAutobidSavedSettingsStart} from './autobid-saved-settings-start.mjs';
import {createManagedAutobidStandingEvidence} from './autobid-managed-connection-policy.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
test('one Start applies the exact saved settings under standing authorization through the restricted role; budget, session and account fences still hold',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),sid=randomUUID(),connectionId=randomUUID(),generation=randomUUID(),role='simple_start_'+randomUUID().replaceAll('-','');let runtime;
 const registry=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0],gate=(await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled;
 t.after(async()=>{try{await runtime?.end();const ids=(await pool.query('SELECT id FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connectionId])).rows.map(x=>x.id);
 for(const table of ['warnings','rule_approvals','control_operations','attempts','spend'])await pool.query('DELETE FROM kitsnode_autobid_execution.'+table+' WHERE rule_id=ANY($1::uuid[])',[ids]);
 await pool.query('DELETE FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rule_preparations WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connectionId]);
 for(const table of ['operations','product_drafts','product_targets'])await pool.query('DELETE FROM kitsnode_autobid_admin.'+table+' WHERE connection_id=$1',[connectionId]);
 await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[registry.ready,registry.version]);await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=$1 WHERE singleton',[gate]);await pool.query('DELETE FROM auth.users WHERE id=$1',[admin]);await pool.query('DROP ROLE IF EXISTS '+role);
 }finally{await pool.end();}});
 await pool.query('CREATE ROLE '+role+' LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;GRANT kitsnode_autobid_config_server TO '+role);const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;runtime=new pg.Pool({connectionString:uri.href,max:2});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[admin]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');await pool.query('UPDATE kitsnode_autobid_execution.gate SET enabled=true WHERE singleton');
 const e=createManagedAutobidStandingEvidence(),actor={id:admin,sessionId:sid,expiresAtMs:Date.now()+3600000};
 await pool.query("INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,configure_allowed,write_allowed,evidence_ref,terms_version,delegation_scope,delegation_expires_at) VALUES($1,$2,'111','7636',1,$3,$3,true,true,true,true,$4,$5,$6,$7)",[connectionId,admin,generation,e.reference,e.termsVersion,e.scope,e.expiresAt]);
 await pool.query("INSERT INTO kitsnode_autobid_admin.product_targets(connection_id,product_id,campaign_id,group_id,connection_generation,delegation_generation,active,verified_until) VALUES($1,'nad-simple','cmp-simple','grp-simple',$2,$2,true,clock_timestamp()+interval '5 minutes')",[connectionId,generation]);
 const settings={minBid:100,maxBid:1000,maxChange:50,dailyBudget:10000,windows:fullWeekWindows({pcRank:2,mobileRank:3,maxBid:1000})};await pool.query("INSERT INTO kitsnode_autobid_admin.product_drafts(connection_id,product_id,generation,revision,settings) VALUES($1,'nad-simple',$2,1,$3::jsonb)",[connectionId,generation,JSON.stringify(settings)]);
 const adminStore=createAutobidAdminPostgresStore({enabled:true,pool:runtime,trustedAdminActorId:admin}),control=createAutobidExecutionControlStore({enabled:true,pool:runtime,trustedAdminActorId:admin}),budget=createAutobidDailyBudgetStore({enabled:true,pool:runtime,trustedAdminActorId:admin});let budgetRefreshes=0,spend=100,held=false,resume,entered;
 let usesGroup=true,adBid=9000,puts=0,statsReads=0;
 const getOperatorCredentials=async()=>({apiKey:'SYNTHETIC',secretKey:'SYNTHETIC-SECRET',principalCustomerId:'222'});
 const fetcher=async(url,init)=>{
  const path=new URL(url).pathname;
  if(path==='/stats'){statsReads++;const minute=new Date(Date.now()+32400000-60000).toISOString().slice(0,16).replace(/[-T:]/g,'');return Response.json({data:[],compTm:minute,cycleBaseTm:minute});}
  if(init.method==='PUT'){
   puts++;assert.equal(path,'/ncc/ads/nad-simple');assert.equal(new URL(url).search,'?fields=adAttr');
   assert.equal((await pool.query("SELECT count(*)::int AS n FROM kitsnode_autobid_admin.operations WHERE connection_id=$1 AND payload->>'action'='individual_bid_begin'",[connectionId])).rows[0].n,1,'intent committed before remote write');
   assert.deepEqual(JSON.parse(init.body),{nccAdId:'nad-simple',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:300,useGroupBidAmt:false}});usesGroup=false;adBid=300;
  }else assert.equal(init.method,'GET');
  return Response.json(path==='/ad-accounts'?{content:[{adAccountNo:'7636',roleName:'MASTER',adAccount:{masterCustomerId:'111'}}],last:true}:path==='/ncc/adgroups/grp-simple'?{customerId:'111',nccAdgroupId:'grp-simple',nccCampaignId:'cmp-simple',bidAmt:300,adgroupType:'SHOPPING',status:'ELIGIBLE',userLock:false,autobidStrategy:{isAutobidActive:false}}:{customerId:'111',nccAdId:'nad-simple',nccAdgroupId:'grp-simple',type:'SHOPPING_PRODUCT_AD',status:'ELIGIBLE',userLock:false,adAttr:{bidAmt:adBid,useGroupBidAmt:usesGroup}});
 };
 const observe=createAutobidRulePreparationReader({enabled:true,getOperatorCredentials,fetcher}),setup=createAutobidIndividualBidSetup({readObservation:createAutobidRulePreparationReader({enabled:true,getOperatorCredentials,fetcher,allowGroupBid:true}),journal:q=>adminStore.groupBidSetup(q),getOperatorCredentials,fetcher});
 const start=createAutobidSavedSettingsStart({drafts:adminStore.productDrafts,authorize:q=>adminStore.executionAuthorization(q),preparation:createAutobidRulePreparationStore({enabled:true,pool:runtime,trustedAdminActorId:admin}),control,
 prepareTarget:async()=>true,ensureIndividual:setup,readObservation:async({context})=>{if(held){entered();await new Promise(r=>resume=r);}return observe({context});},
 refreshBudget:async q=>{budgetRefreshes++;const binding=await adminStore.resolveReportTarget(q);return budget.recordObservation({actor:q.actor,binding,result:{status:'observed',source:'naver_searchad_daily_reported',basis:'reported_cumulative',coverage:'unverified',dataThroughMs:null,budgetEligible:false,binding:{customerId:'111',targetId:'nad-simple',date:new Date(Date.now()+32400000).toISOString().slice(0,10)},spendWon:spend,observedAtMs:Date.now(),currency:'KRW',vatIncluded:true,mayBeDelayed:true}});}});
 const base={actor,connectionId,productId:'nad-simple',expectedRevision:1,settings,token:'synthetic'},run=extra=>start({...base,operationId:randomUUID(),...extra});
 assert.equal(await run({expectedRevision:2}),null);assert.equal(await run({settings:{...settings,maxChange:100}}),null);assert.equal(await run({connectionId:randomUUID()}),null);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connectionId])).rows[0].n,0);
 assert.ok(await adminStore.executionAuthorization(base),'standing authorization');
 assert.equal((await adminStore.productDrafts.read(base))?.revision,1,'draft read');
 assert.ok(await createAutobidRulePreparationStore({enabled:true,pool:runtime,trustedAdminActorId:admin}).call({...base,action:'context'}),'preparation context');
 const expires=Math.floor(Date.now()/1000)+3600,token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp:expires})).toString('base64url'),'synthetic'].join('.');
 const handle=createAutobidPersistentAdminService({enabled:true,pool:runtime,trustedAdminActorId:admin,origin:'https://desktop.invalid',performanceReportsEnabled:true,performanceHistoryEnabled:true,performanceCollectionEnabled:true,dailyBudgetEnabled:true,executionControlEnabled:true,rulePreparationEnabled:true,getOperatorCredentials,fetcher,authClient:{auth:{getUser:async supplied=>supplied===token?{data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}}:{error:true}}}});t.after(()=>handle.close());
 const response=await handle(new Request('https://desktop.invalid/api/admin/execution-control',{method:'POST',headers:{origin:'https://desktop.invalid',authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({action:'start_saved',connectionId,productId:'nad-simple',expectedRevision:1,settings,operationId:randomUUID()})}));assert.equal(response.status,200);const body=await response.json();
 const started=body.state;assert.equal(statsReads,1);
assert.equal(started?.running,true);assert.equal(started.spendWon,0);assert.equal(puts,1);assert.equal(adBid,300);assert.equal(usesGroup,false);assert.equal(started.settings.minBid,100);
 const approval=(await pool.query('SELECT evidence_ref,terms_version FROM kitsnode_autobid_execution.rule_approvals WHERE rule_id=$1 AND active',[started.ruleId])).rows[0];assert.deepEqual(approval,{evidence_ref:e.reference,terms_version:e.termsVersion});
 await assert.rejects(runtime.query('UPDATE kitsnode_autobid_execution.rules SET running=true'),/permission denied/);
 const stop=()=>control.control({...base,action:'stop',ruleId:started.ruleId,operationId:randomUUID()});assert.equal((await stop()).running,false);
 await pool.query("UPDATE kitsnode_autobid_execution.rules SET stop_reason='daily_budget_reached',stop_day=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date WHERE id=$1",[started.ruleId]);
 assert.equal((await run()).blockReason,'budget_reached');spend=100;assert.equal((await run()).blockReason,'budget_reached');
 await pool.query("UPDATE kitsnode_autobid_execution.rules SET stop_reason=NULL,stop_day=NULL WHERE id=$1",[started.ruleId]);
 const priorRefreshes=budgetRefreshes;const reserved=await run({registerOnly:true});assert.equal(reserved?.running,false);assert.equal(budgetRefreshes,priorRefreshes,'registration must not refresh daily spend');assert.equal((await control.control({...base,action:'status'})).running,false);

 held=true;const waiting=new Promise(r=>entered=r),abort=new AbortController(),pending=run({signal:abort.signal});await waiting;assert.equal(await run(),null);abort.abort();resume();assert.equal(await pending,null);held=false;
 await pool.query('UPDATE kitsnode_autobid_admin.connections SET write_allowed=false WHERE id=$1',[connectionId]);assert.equal(await run(),null);await pool.query('UPDATE kitsnode_autobid_admin.connections SET write_allowed=true WHERE id=$1',[connectionId]);
 await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);assert.equal(await run(),null);assert.equal((await pool.query('SELECT running FROM kitsnode_autobid_execution.rules WHERE id=$1',[started.ruleId])).rows[0].running,false);
});
