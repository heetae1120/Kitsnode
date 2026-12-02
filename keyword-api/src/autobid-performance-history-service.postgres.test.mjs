import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidPerformanceHistoryStore} from './autobid-performance-history-store.mjs';
import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';
import {inspectPerformanceHistory} from './autobid-performance-history-readiness.mjs';
import {purgePerformanceHistory} from '../../scripts/purge-performance-history.mjs';

test('restricted HTTP service persists fresh stats and reads old history without provider calls; revocation retires history',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),sid=randomUUID(),owner=randomUUID(),connectionId=randomUUID(),login='history_http_'+randomUUID().replaceAll('-','');
 const prior=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 let runtime;const historyIds=[];
 t.after(async()=>{try{
  await runtime?.end();
  await pool.query('DELETE FROM kitsnode_autobid_admin.performance_days WHERE id=ANY($1::uuid[])',[historyIds]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.request_limits WHERE actor_id=$1',[admin]);
  await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);
  await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);
  await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[prior.ready,prior.version]);
  await pool.query('DELETE FROM auth.users WHERE id=ANY($1::uuid[])',[[admin,owner]]);
  await pool.query(`DROP ROLE IF EXISTS ${login}`);
 }finally{await pool.end();}});
 await pool.query(`CREATE ROLE ${login} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; GRANT kitsnode_autobid_config_server TO ${login}`);
 const url=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);url.username=login;runtime=new pg.Pool({connectionString:url.href,max:3});
 assert.deepEqual((await inspectPerformanceHistory({pool:runtime})),{ready:true,checks:{read_only:true,restricted_role:true,table_contract:true,policies:true,helpers:true,indexes:true,lifecycle:true}});
 assert.equal((await inspectPerformanceHistory({pool})).ready,false);
 assert.deepEqual(await purgePerformanceHistory({pool:runtime}),{ok:false,phase:'blocked'});
 await pool.query("INSERT INTO kitsnode_autobid_admin.performance_days(metric_date,observed_at_ms,payload) VALUES((clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date-365,0,'{\"status\":\"no_data\",\"hours\":[],\"sourceTimes\":{\"compTm\":null,\"cycleBaseTm\":null}}'::jsonb)");
 assert.deepEqual(await purgePerformanceHistory({pool}),{ok:true,phase:'preview',due:1,more:false});
 assert.deepEqual(await purgePerformanceHistory({pool,apply:true}),{ok:true,phase:'purged',removed:1,morePossible:false});
 await pool.query('REVOKE INSERT ON kitsnode_autobid_admin.performance_days FROM kitsnode_autobid_config_server');
 assert.equal((await inspectPerformanceHistory({pool:runtime})).ready,false);
 await pool.query('GRANT INSERT ON kitsnode_autobid_admin.performance_days TO kitsnode_autobid_config_server');
 await pool.query('ALTER TABLE kitsnode_autobid_admin.connections DISABLE TRIGGER detach_performance_history_on_update');
 assert.equal((await inspectPerformanceHistory({pool:runtime})).ready,false);
 await pool.query('ALTER TABLE kitsnode_autobid_admin.connections ENABLE TRIGGER detach_performance_history_on_update');
 assert.equal((await inspectPerformanceHistory({pool:runtime})).ready,true);
 await pool.query('ALTER POLICY config_server_select ON kitsnode_autobid_admin.performance_days USING(true)');
 assert.equal((await inspectPerformanceHistory({pool:runtime})).checks.policies,false);
 await pool.query('ALTER POLICY config_server_select ON kitsnode_autobid_admin.performance_days USING(connection_id IS NOT NULL AND expires_at>clock_timestamp())');
 await pool.query('DROP INDEX kitsnode_autobid_admin.performance_days_expiry; CREATE INDEX performance_days_expiry ON kitsnode_autobid_admin.performance_days(metric_date,id)');
 assert.equal((await inspectPerformanceHistory({pool:runtime})).checks.indexes,false);
 await pool.query('DROP INDEX kitsnode_autobid_admin.performance_days_expiry; CREATE INDEX performance_days_expiry ON kitsnode_autobid_admin.performance_days(expires_at,id)');
 const original=(await pool.query("SELECT pg_get_functiondef('kitsnode_autobid_admin.valid_performance_payload(jsonb)'::regprocedure) AS body")).rows[0].body;
 await pool.query("CREATE OR REPLACE FUNCTION kitsnode_autobid_admin.valid_performance_payload(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$BEGIN RETURN true; END$$");
 assert.equal((await inspectPerformanceHistory({pool:runtime})).checks.helpers,false);
 await pool.query(original);
 await pool.query("ALTER TABLE kitsnode_autobid_admin.performance_days ALTER COLUMN expires_at SET EXPRESSION AS ((metric_date+366)::timestamp AT TIME ZONE 'Asia/Seoul')");
 assert.equal((await inspectPerformanceHistory({pool:runtime})).checks.table_contract,false);
 await pool.query("ALTER TABLE kitsnode_autobid_admin.performance_days ALTER COLUMN expires_at SET EXPRESSION AS ((metric_date+365)::timestamp AT TIME ZONE 'Asia/Seoul')");
 assert.equal((await inspectPerformanceHistory({pool:runtime})).ready,true);
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);
 await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);
 await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);
 await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const actor={id:admin,sessionId:sid,expiresAtMs:Date.now()+300000},seed=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
 assert.equal((await seed.recordConnection({actor,connectionId,ownerId:owner,customerId:'910202',adAccountId:'910303',operationId:randomUUID(),expectedRevision:0,
  evidence:{reference:'synthetic history delegation',termsVersion:'fixture-v1',scope:'read performance only',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:false}})).ok,true);
 const c=(await pool.query('SELECT connection_generation,delegation_generation FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
 assert.equal((await seed.recordVerifiedTarget({actor,connectionId,productId:'nad-history',campaignId:'cmp-history',groupId:'grp-history',connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,verifiedUntil:new Date(Date.now()+300000).toISOString()})).ok,true);
 const binding=await seed.resolveReportTarget({actor,connectionId,productId:'nad-history'});
 const history=createAutobidPerformanceHistoryStore({enabled:true,pool:runtime,trustedAdminActorId:admin});
 const today=new Date(Date.now()+32400000).toISOString().slice(0,10),day=offset=>new Date(Date.parse(today+'T00:00:00Z')-offset*86400000).toISOString().slice(0,10);
 const old=day(10),recent=day(1);
 const historical={status:'observed',source:'naver_searchad_stats',kind:'hourly',binding:{customerId:'910202',targetId:'nad-history',date:old},observedAtMs:Date.now()-8*86400000,
  currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,sourceTimes:{compTm:null,cycleBaseTm:null},
  hours:[{hour:10,impressions:10,clicks:1,spendWon:100,purchases:1,purchaseRevenue:300,conversionType:'purchase'}]};
 assert.equal((await history.saveDay({actor,binding,result:historical}))?.ok,true);
 const token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp:Math.floor(actor.expiresAtMs/1000)})).toString('base64url'),'synthetic'].join('.');
 let providerReads=0,hourlyReads=0;
 const dependencies={enabled:true,pool:runtime,trustedAdminActorId:admin,origin:'https://desktop.invalid',performanceReportsEnabled:true,
  authClient:{auth:{getUser:async()=>({data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}})}},getOperatorCredentials:async()=>({apiKey:'fixture-api',secretKey:'DO-NOT-LOG',principalCustomerId:'910101'}),
  fetcher:async(url)=>{providerReads++;if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:910303,roleName:'READ_ONLY',adAccount:{masterCustomerId:910202}}],last:true});
   assert.equal(url.pathname,'/stats');
   if(!url.searchParams.has('breakdown')){assert.deepEqual(JSON.parse(url.searchParams.get('fields')),['impCnt','clkCnt','salesAmt','ccnt','convAmt']);return Response.json({data:[{id:'nad-history',impCnt:100,clkCnt:5,salesAmt:500,ccnt:1,convAmt:2000}]});}
   hourlyReads++;return Response.json({data:[{id:'nad-history',breakdowns:[{name:'10 hour ~ 11 hour',impCnt:10,clkCnt:1,salesAmt:100,purchaseCcnt:1,purchaseConvAmt:300}]}]});}};
 const handle=createAutobidPersistentAdminService({...dependencies,performanceHistoryEnabled:true});
 const request=(date,service=handle)=>service(new Request('https://server.invalid/api/admin/performance-report',{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({action:'generate',connectionId,productId:'nad-history',since:date,until:date,format:'html'})}));
 const oldResponse=await request(old);assert.equal(oldResponse.status,200);const saved=await oldResponse.json();
 assert.equal(saved.report.sources[0].storage,'history');assert.equal(saved.report.sources[0].observedAtMs,historical.observedAtMs);assert.equal(saved.report.metrics.slots[10].roas,300);assert.equal(saved.report.metrics.total.cost,null);assert.equal(hourlyReads,0);assert.equal(saved.report.daily.rows[0].cost,500);assert.equal(saved.report.daily.total.roas,400);
 assert.doesNotMatch(JSON.stringify(saved),/DO-NOT-LOG|910202/);
 const absent=await (await request(day(11))).json();assert.equal(absent.report.sources[0].reason,'history_not_collected');assert.equal(hourlyReads,0);assert.equal(absent.report.daily.rows[0].status,'observed');
 const fresh=await request(recent);assert.equal(fresh.status,200);assert.equal((await fresh.json()).report.sources[0].storage,'live');assert.ok(providerReads>0);
 const persisted=await history.readDays({actor,binding,since:recent,until:recent});assert.equal(persisted.days.length,1);
 const withoutHistory=createAutobidPersistentAdminService(dependencies);const dailyOnly=await request(old,withoutHistory);assert.equal(dailyOnly.status,200);assert.equal((await dailyOnly.json()).report.daily.total.cost,500);
 const calls=providerReads;assert.equal((await request(day(365))).status,409);assert.equal(providerReads,calls);
 historyIds.push(...(await pool.query('SELECT id FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows.map(row=>row.id));
 await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=false,configure_allowed=false WHERE id=$1',[connectionId]);
 assert.equal((await request(old)).status,403);assert.equal(await history.readDays({actor,binding,since:old,until:old}),null);assert.equal(providerReads,calls);
 assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled,false);
});
