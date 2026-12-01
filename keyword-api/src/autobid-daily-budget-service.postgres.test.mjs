import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';
import {inspectDailyBudgetReadiness} from './autobid-daily-budget-readiness.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import budgetBridge from '../../desktop-admin/daily-budget-bridge.cjs';

test('foreground daily cost reaches a rule budget, stops without a provider write and exposes DB-only status',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:5});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),sid=randomUUID(),owner=randomUUID(),connectionId=randomUUID(),ruleId=randomUUID(),login='daily_service_'+randomUUID().replaceAll('-','');
 const prior=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 let runtime,handle;const historyIds=[];
 t.after(async()=>{try{
  await handle?.close();await runtime?.end();
  historyIds.push(...(await pool.query('SELECT id FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows.map(row=>row.id));
  await pool.query('DELETE FROM kitsnode_autobid_admin.performance_days WHERE id=ANY($1::uuid[])',[historyIds]);
  for(const table of ['warnings','rule_approvals','control_operations','attempts','spend'])await pool.query(`DELETE FROM kitsnode_autobid_execution.${table} WHERE rule_id=$1`,[ruleId]);
  await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.product_drafts WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.request_limits WHERE actor_id=$1',[admin]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);
  await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[prior.ready,prior.version]);await pool.query('DELETE FROM auth.users WHERE id=ANY($1::uuid[])',[[admin,owner]]);await pool.query(`DROP ROLE IF EXISTS ${login}`);
 }finally{await pool.end();}});
 await pool.query(`CREATE ROLE ${login} LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; GRANT kitsnode_autobid_config_server TO ${login}`);
 const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=login;runtime=new pg.Pool({connectionString:uri.href,max:3});
 assert.equal((await inspectDailyBudgetReadiness({pool:runtime})).ready,true);assert.equal((await inspectDailyBudgetReadiness({pool})).ready,false);
 await pool.query('GRANT SELECT ON kitsnode_autobid_execution.reported_daily_spend TO kitsnode_autobid_config_server');assert.equal((await inspectDailyBudgetReadiness({pool:runtime})).ready,false);await pool.query('REVOKE SELECT ON kitsnode_autobid_execution.reported_daily_spend FROM kitsnode_autobid_config_server');
 await pool.query('GRANT EXECUTE ON FUNCTION kitsnode_autobid_admin.run_reported_budget_cleanup() TO kitsnode_autobid_config_server');assert.equal((await inspectDailyBudgetReadiness({pool:runtime})).ready,false);await pool.query('REVOKE EXECUTE ON FUNCTION kitsnode_autobid_admin.run_reported_budget_cleanup() FROM kitsnode_autobid_config_server');
 await pool.query('ALTER TABLE kitsnode_autobid_admin.connections DISABLE TRIGGER clear_reported_daily_spend_on_change');assert.equal((await inspectDailyBudgetReadiness({pool:runtime})).ready,false);await pool.query('ALTER TABLE kitsnode_autobid_admin.connections ENABLE TRIGGER clear_reported_daily_spend_on_change');assert.equal((await inspectDailyBudgetReadiness({pool:runtime})).ready,true);
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const actor={id:admin,sessionId:sid,expiresAtMs:Date.now()+300000},seed=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
 assert.equal((await seed.recordConnection({actor,connectionId,ownerId:owner,customerId:'940202',adAccountId:'940303',operationId:randomUUID(),expectedRevision:0,evidence:{reference:'synthetic daily budget delegation',termsVersion:'fixture-v1',scope:'budget stop and configuration',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}})).ok,true);
 const c=(await pool.query('SELECT connection_generation,delegation_generation FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
 assert.equal((await seed.recordVerifiedTarget({actor,connectionId,productId:'nad-daily',campaignId:'cmp-daily',groupId:'grp-daily',connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,verifiedUntil:new Date(Date.now()+300000).toISOString()})).ok,true);
 const windows=fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),settings={minBid:50,maxBid:1000,maxChange:100,dailyBudget:1000,windows};
 assert.equal((await seed.productDrafts.save({actor,connectionId,productId:'nad-daily',generation:c.delegation_generation,operationId:randomUUID(),expectedRevision:0,settings})).ok,true);
 const execution=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:admin,resolveActor:async()=>actor});
 assert.equal((await execution.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-daily',campaignId:'cmp-daily',groupId:'grp-daily',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:1000,windows,confirmedBid:600,singleWriterAgreement:true})).running,false);
 await pool.query('UPDATE kitsnode_autobid_execution.rules SET running=true WHERE id=$1',[ruleId]);
 await assert.rejects(runtime.query('UPDATE kitsnode_autobid_execution.rules SET running=true'),e=>e.code==='42501');
 const token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp:Math.floor(actor.expiresAtMs/1000)})).toString('base64url'),'synthetic'].join('.');
 let reads=0,dailyReads=0,hourlyReads=0,cost=500,failDaily=false,revokeDaily=false;
 const dependencies={enabled:true,pool:runtime,trustedAdminActorId:admin,origin:'https://desktop.invalid',performanceReportsEnabled:true,performanceHistoryEnabled:true,performanceCollectionEnabled:true,
  authClient:{auth:{getUser:async()=>({data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}})}},getOperatorCredentials:async()=>({apiKey:'operator-fixture',secretKey:'PRIVATE-DAILY-KEY',principalCustomerId:'940101'}),fetcher:async(url,init)=>{
   reads++;assert.equal(init.method,'GET');assert.equal(url.origin,'https://api.searchad.naver.com');
   if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:940303,roleName:'READ_ONLY',adAccount:{masterCustomerId:940202}}],last:true});
   if(url.pathname==='/ncc/campaigns')return Response.json([{nccCampaignId:'cmp-daily',customerId:940202,campaignTp:'SHOPPING'}]);
   if(url.pathname==='/ncc/adgroups')return Response.json([{nccAdgroupId:'grp-daily',nccCampaignId:'cmp-daily',customerId:940202,adgroupType:'SHOPPING'}]);
   if(url.pathname==='/ncc/ads')return Response.json([{nccAdId:'nad-daily',nccAdgroupId:'grp-daily',customerId:940202,type:'SHOPPING_PRODUCT_AD'}]);
   assert.equal(url.pathname,'/stats');assert.equal(init.headers['X-Customer'],'940202');assert.equal(url.searchParams.get('ids'),'nad-daily');
   if(url.searchParams.get('breakdown')==='hh24'){hourlyReads++;return Response.json({data:[{id:'nad-daily',breakdowns:[{name:'10 hour ~ 11 hour',impCnt:10,clkCnt:1,salesAmt:100,purchaseCcnt:1,purchaseConvAmt:300}]}]});}
   dailyReads++;if(failDaily)throw Error('PRIVATE-DAILY-KEY');if(revokeDaily)await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=false,configure_allowed=false,write_allowed=false WHERE id=$1',[connectionId]);return Response.json({data:[{id:'nad-daily',salesAmt:cost}]});
  }};
 const tick=service=>service(new Request('https://server.invalid/api/admin/performance-collection',{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({action:'tick'})}));
 const status=(service=handle)=>service(new Request('https://server.invalid/api/admin/daily-budget',{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({action:'status',connectionId,productId:'nad-daily'})}));
 const disabled=createAutobidPersistentAdminService(dependencies);assert.equal((await status(disabled)).status,404);await disabled.close();assert.equal(reads,0);
 handle=createAutobidPersistentAdminService({...dependencies,dailyBudgetEnabled:true});
 let result=await tick(handle);assert.equal(result.status,200);assert.equal((await result.json()).status,'completed');assert.equal(dailyReads,1);assert.equal(hourlyReads,7);
 let before=reads;const firstStatus=await status();assert.equal(firstStatus.status,200);let state=(await firstStatus.json()).state;assert.equal(state.status,'under_budget');assert.equal(state.spendWon,500);assert.equal(state.runningRules,1);assert.equal(state.source,'cached');assert.equal(Object.keys(state).length,13);assert.equal(budgetBridge.validDailyBudgetState(state,Date.now()),true);assert.equal(reads,before);
 assert.equal((await (await tick(handle)).json()).status,'idle');assert.equal(reads,before);
 const age=()=>pool.query('UPDATE kitsnode_autobid_execution.reported_daily_spend SET observed_at_ms=observed_at_ms-600001 WHERE connection_id=$1',[connectionId]);
 await age();cost=1000;result=await tick(handle);assert.equal(result.status,200);assert.equal((await result.json()).status,'completed');assert.equal(dailyReads,2);assert.equal(hourlyReads,7);
 const stopped=(await pool.query('SELECT running,stop_reason,control_version FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId])).rows[0];assert.equal(stopped.running,false);assert.equal(stopped.stop_reason,'daily_budget_reached');
 assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.warnings WHERE rule_id=$1',[ruleId])).rows[0].n,1);
 before=reads;state=(await (await status()).json()).state;assert.equal(state.status,'reached');assert.equal(state.spendWon,1000);assert.equal(state.runningRules,0);assert.equal(state.stoppedRules,1);assert.equal(budgetBridge.validDailyBudgetState(state,Date.now()),true);assert.equal(reads,before);
 assert.equal((await (await tick(handle)).json()).status,'idle');assert.equal((await pool.query('SELECT control_version FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId])).rows[0].control_version,stopped.control_version);
 await age();failDaily=true;result=await tick(handle);assert.equal(result.status,200);assert.equal((await result.json()).status,'partial');assert.equal(dailyReads,3);assert.equal((await pool.query('SELECT running FROM kitsnode_autobid_execution.rules WHERE id=$1',[ruleId])).rows[0].running,false);
 const cached=(await pool.query('SELECT spend_won FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=$1',[connectionId])).rows[0];assert.equal(Number(cached.spend_won),1000);assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.warnings WHERE rule_id=$1',[ruleId])).rows[0].n,1);
 await handle.close();failDaily=false;handle=createAutobidPersistentAdminService({...dependencies,dailyBudgetEnabled:true});
 historyIds.push(...(await pool.query('SELECT id FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows.map(row=>row.id));revokeDaily=true;result=await tick(handle);assert.equal(result.status,401);assert.equal((await status()).status,403);assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.reported_daily_spend WHERE connection_id=$1',[connectionId])).rows[0].n,0);
 assert.equal((await pool.query('SELECT count(*)::integer AS n FROM kitsnode_autobid_execution.spend WHERE rule_id=$1',[ruleId])).rows[0].n,0);assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled,false);
});
