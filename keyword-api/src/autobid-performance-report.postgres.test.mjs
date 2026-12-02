import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';
import {createAutobidNodeServer} from './autobid-node-server.mjs';

test('restricted DB role serves a bound partial report and offline HTML; revocation during provider read discards it',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:20000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:4});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),sid=randomUUID(),owner=randomUUID(),connectionId=randomUUID(),login='report_fixture_'+randomUUID().replaceAll('-','');
 const previous=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 let runtimePool,server,created=false;
 t.after(async()=>{try{
  await server?.close();await runtimePool?.end();
  await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.request_limits WHERE actor_id=$1',[admin]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[previous.ready,previous.version]);await pool.query('DELETE FROM auth.users WHERE id=ANY($1::uuid[])',[[admin,owner]]);
  if(created)await pool.query(`DROP ROLE ${login}`);
 }finally{await pool.end();}});
 await pool.query(`CREATE ROLE ${login} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; GRANT kitsnode_autobid_config_server TO ${login}`);created=true;
 const url=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);url.username=login;runtimePool=new pg.Pool({connectionString:url.href,max:3});
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const actor={id:admin,sessionId:sid,expiresAtMs:Date.now()+300000},seed=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
 const saved=await seed.recordConnection({actor,connectionId,ownerId:owner,customerId:'910202',adAccountId:'910303',operationId:randomUUID(),expectedRevision:0,evidence:{reference:'synthetic report delegation',termsVersion:'fixture-v1',scope:'read performance only',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:false}});assert.equal(saved.ok,true);
 const connection=(await pool.query('SELECT connection_generation,delegation_generation FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
 assert.equal((await seed.recordVerifiedTarget({actor,connectionId,productId:'nad-report',campaignId:'cmp-report',groupId:'grp-report',connectionGeneration:connection.connection_generation,delegationGeneration:connection.delegation_generation,verifiedUntil:new Date(Date.now()+300000).toISOString()})).ok,true);
 const expires=Math.floor(Date.now()/1000)+300,token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp:expires})).toString('base64url'),'synthetic'].join('.');
 let providerReads=0,revoke=false,catalogReads=0;
 const dependencies={enabled:true,pool:runtimePool,trustedAdminActorId:admin,origin:'https://desktop.invalid',authClient:{auth:{getUser:async()=>({data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}})}},getOperatorCredentials:async()=>({apiKey:'operator-fixture',secretKey:'DO-NOT-LOG-PROVIDER-SECRET',principalCustomerId:'910101'}),fetcher:async(url,options)=>{
  providerReads++;assert.equal(options.method,'GET');
  if(url.pathname==='/ad-accounts'){assert.equal(options.headers['X-Customer'],'910101');return Response.json({content:[{adAccountNo:910303,roleName:'READ_ONLY',adAccount:{masterCustomerId:910202}}],last:true});}
  if(url.pathname==='/ncc/campaigns'){catalogReads++;return Response.json([{customerId:910202,nccCampaignId:'cmp-report',campaignTp:'SHOPPING'}]);}
  if(url.pathname==='/ncc/adgroups'){catalogReads++;return Response.json([{customerId:910202,nccCampaignId:'cmp-report',nccAdgroupId:'grp-report',adgroupType:'SHOPPING',bidAmt:100}]);}
  if(url.pathname==='/ncc/ads'){catalogReads++;return Response.json([{customerId:910202,nccAdgroupId:'grp-report',nccAdId:'nad-report',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:100,useGroupBidAmt:false}}]);}
  assert.equal(url.pathname,'/stats');assert.equal(options.headers['X-Customer'],'910202');
  if(revoke)await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=false,configure_allowed=false WHERE id=$1',[connectionId]);
  return Response.json({data:[{id:'nad-report',breakdowns:[{name:'10 hour ~ 11 hour',impCnt:10,clkCnt:1,salesAmt:100,purchaseCcnt:1,purchaseConvAmt:300}]}]});
 }};
 const disabled=createAutobidPersistentAdminService(dependencies);assert.equal((await disabled(new Request('https://server.invalid/api/admin/performance-report',{method:'POST'}))).status,404);assert.equal(providerReads,0);
 const handle=createAutobidPersistentAdminService({...dependencies,performanceReportsEnabled:true});server=createAutobidNodeServer({handle,publicOrigin:'https://server.invalid'});const port=await server.listen();
 const today=new Date(Date.now()+32400000).toISOString().slice(0,10),date=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const request=(format='json',productId='nad-report',reportDate=date)=>fetch(`http://127.0.0.1:${port}/api/admin/performance-report`,{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({action:'generate',connectionId,productId,since:reportDate,until:reportDate,format})});
 assert.equal((await request('json','nad-unverified')).status,403);assert.equal(providerReads,0);
 const json=await request();assert.equal(json.status,200);const result=await json.json();assert.equal(result.status,'partial');assert.equal(result.report.metrics.slots[10].roas,300);assert.equal(result.report.metrics.total.cost,null);assert.equal(JSON.stringify(result).includes('DO-NOT-LOG'),false);assert.equal(JSON.stringify(result).includes(owner),false);
 const verify=()=>fetch(`http://127.0.0.1:${port}/api/admin/performance-report-verify`,{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({action:'verify',connectionId,productId:'nad-report',bindingFingerprint:result.report.scope.bindingFingerprint,reportId:result.report.id})});
 const before=providerReads;assert.equal((await verify()).status,200);assert.equal(providerReads,before);
 const html=await request('html');assert.equal(html.status,200);assert.match((await html.json()).html,/수동 전달/);
 assert.equal(catalogReads,0);
 await pool.query("UPDATE kitsnode_autobid_admin.product_targets SET verified_at=clock_timestamp()-interval '10 minutes',verified_until=clock_timestamp()-interval '1 second' WHERE connection_id=$1",[connectionId]);
 const shiftedDate=new Date(Date.parse(date)-86400000).toISOString().slice(0,10);const refreshed=await request("json","nad-report",shiftedDate);assert.equal(refreshed.status,200);assert.equal((await refreshed.json()).report.metrics.since,shiftedDate);assert.equal(catalogReads,3);assert.notEqual(await seed.resolveReportTarget({actor,connectionId,productId:'nad-report'}),null);
 assert.equal((await request()).status,200);assert.equal(catalogReads,3);
 revoke=true;const denied=await request();assert.equal(denied.status,403);assert.equal('report' in await denied.json(),false);
 assert.equal((await verify()).status,403);
 assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled,false);
});
