import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';
import hostModule from '../../desktop-admin/performance-collection-host.cjs';

test('foreground heartbeat discovers managed drafts, refreshes real-shaped catalog and stores seven days under restricted role',
 {skip:!process.env.KITS_AUTOBID_TEST_DB_URL,timeout:30000},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:5});await assertIsolatedAutobidPool(pool);
 const admin=randomUUID(),sid=randomUUID(),owner=randomUUID(),connectionId=randomUUID(),login='periodic_fixture_'+randomUUID().replaceAll('-','');
 const prior=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 let runtime,handle,restarted;const ids=[];
 t.after(async()=>{try{
  await handle?.close();await restarted?.close();await runtime?.end();
  ids.push(...(await pool.query('SELECT id FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows.map(row=>row.id));
  await pool.query('DELETE FROM kitsnode_autobid_admin.performance_days WHERE id=ANY($1::uuid[])',[ids]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.product_drafts WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.operations WHERE connection_id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);
  await pool.query('DELETE FROM kitsnode_autobid_admin.request_limits WHERE actor_id=$1',[admin]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);
  await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[prior.ready,prior.version]);await pool.query('DELETE FROM auth.users WHERE id=ANY($1::uuid[])',[[admin,owner]]);await pool.query(`DROP ROLE IF EXISTS ${login}`);
 }finally{await pool.end();}});
 await pool.query(`CREATE ROLE ${login} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; GRANT kitsnode_autobid_config_server TO ${login}`);
 const dburl=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);dburl.username=login;runtime=new pg.Pool({connectionString:dburl.href,max:3});
 await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[admin,owner]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 const actor={id:admin,sessionId:sid,expiresAtMs:Date.now()+300000},seed=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:admin});
 assert.equal((await seed.recordConnection({actor,connectionId,ownerId:owner,customerId:'930202',adAccountId:'930303',operationId:randomUUID(),expectedRevision:0,evidence:{reference:'synthetic periodic delegation',termsVersion:'fixture-v1',scope:'read performance only',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:false}})).ok,true);
 const c=(await pool.query('SELECT connection_generation,delegation_generation FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
 for(const productId of ['nad-managed','nad-unmanaged'])assert.equal((await seed.recordVerifiedTarget({actor,connectionId,productId,campaignId:'cmp-periodic',groupId:'grp-periodic',connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,verifiedUntil:new Date(Date.now()+300000).toISOString()})).ok,true);
 const settings={minBid:50,maxBid:1000,maxChange:100,dailyBudget:10000,windows:[{day:1,startMinute:540,endMinute:1080,pcRank:1,mobileRank:2,maxBid:800}]};
 assert.equal((await seed.productDrafts.save({actor,connectionId,productId:'nad-managed',generation:c.delegation_generation,operationId:randomUUID(),expectedRevision:0,settings})).ok,true);
 await pool.query("UPDATE kitsnode_autobid_admin.product_targets SET verified_at=clock_timestamp()-interval '2 minutes',verified_until=clock_timestamp()-interval '1 second' WHERE connection_id=$1",[connectionId]);
 const token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp:Math.floor(actor.expiresAtMs/1000)})).toString('base64url'),'synthetic'].join('.');
 let reads=0,stats=0,revoke=false,rateLimit=false;
 const dependencies={enabled:true,pool:runtime,trustedAdminActorId:admin,origin:'https://desktop.invalid',performanceReportsEnabled:true,performanceHistoryEnabled:true,
  authClient:{auth:{getUser:async()=>({data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}})}},getOperatorCredentials:async()=>({apiKey:'operator-fixture',secretKey:'PRIVATE-OPERATOR',principalCustomerId:'930101'}),fetcher:async(url,init)=>{
   reads++;assert.equal(init.method,'GET');assert.equal(url.origin,'https://api.searchad.naver.com');
   if(url.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:930303,roleName:'READ_ONLY',adAccount:{masterCustomerId:930202}}],last:true});
   if(rateLimit)return new Response('PRIVATE', {status:429});
   if(url.pathname==='/ncc/campaigns')return Response.json([{nccCampaignId:'cmp-periodic',customerId:930202,campaignTp:'SHOPPING'}]);
   if(url.pathname==='/ncc/adgroups')return Response.json([{nccAdgroupId:'grp-periodic',nccCampaignId:'cmp-periodic',customerId:930202,adgroupType:'SHOPPING'}]);
   if(url.pathname==='/ncc/ads'){
    if(revoke)await pool.query('UPDATE kitsnode_autobid_admin.connections SET read_allowed=false,configure_allowed=false WHERE id=$1',[connectionId]);
    return Response.json(['nad-managed','nad-unmanaged'].map(nccAdId=>({nccAdId,nccAdgroupId:'grp-periodic',customerId:930202,type:'SHOPPING_PRODUCT_AD'})));
   }
   assert.equal(url.pathname,'/stats');stats++;assert.equal(url.searchParams.get('ids'),'nad-managed');return Response.json({data:[{id:'nad-managed',breakdowns:[{name:'10 hour ~ 11 hour',impCnt:10,clkCnt:1,salesAmt:100,purchaseCcnt:1,purchaseConvAmt:300}]}]});
  }};
 const request=service=>service(new Request('https://server.invalid/api/admin/performance-collection',{method:'POST',headers:{origin:'https://desktop.invalid',authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({action:'tick'})}));
 assert.equal((await request(createAutobidPersistentAdminService(dependencies))).status,404);assert.equal(reads,0);
 handle=createAutobidPersistentAdminService({...dependencies,performanceCollectionEnabled:true});
 const first=await request(handle);assert.equal(first.status,200);assert.deepEqual(await first.json(),{ok:true,status:'completed',attemptedTargets:1,completedTargets:1,failedTargets:0,storedDays:7});assert.equal(stats,7);
 assert.equal((await pool.query('SELECT count(*)::integer AS count FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows[0].count,7);
 let before=reads;assert.equal((await (await request(handle)).json()).status,'idle');assert.equal(reads,before);
 restarted=createAutobidPersistentAdminService({...dependencies,performanceCollectionEnabled:true});assert.equal((await (await request(restarted)).json()).status,'idle');assert.equal(reads,before);
 // Actual main-process heartbeat -> strict HTTP service -> fake provider ->
 // restricted database role. Only scheduling and credentials are synthetic.
 await pool.query('UPDATE kitsnode_autobid_admin.performance_days SET observed_at_ms=observed_at_ms-7200000 WHERE connection_id=$1',[connectionId]);
 let foreground={actorId:admin,sessionId:sid,expiresAtMs:actor.expiresAtMs,token},notify,nextTimer=0;const timers=new Map();
 const host=hostModule.createPerformanceCollectionHost({enabled:true,getSession:async()=>foreground,subscribeSession:listener=>{notify=listener;return()=>{};},serverOrigin:'https://server.invalid',requestOrigin:'https://desktop.invalid',
  transport:(url,init)=>handle(new Request(url,init)),setTimer:(callback,delay)=>{const id=++nextTimer;timers.set(id,{callback,delay});return id;},clearTimer:id=>timers.delete(id)});
 const fire=delay=>{const entry=[...timers].find(([,value])=>value.delay===delay);assert.ok(entry);timers.delete(entry[0]);entry[1].callback();};
 const drain=async()=>{for(let i=0;i<300&&host.status().busy;i++)await new Promise(resolve=>setTimeout(resolve,10));assert.equal(host.status().busy,false);};
 assert.equal(host.start(),true);fire(0);await drain();assert.equal(host.status().state,'waiting');assert.equal(stats,14);assert.equal((await pool.query('SELECT count(*)::integer AS count FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows[0].count,7);
 before=reads;foreground=null;notify();fire(60000);await drain();assert.equal(reads,before);host.stop();assert.equal(timers.size,0);
 // An independent application holding the same database lease wins; no provider
 // request is made and the pooled connection is released normally afterward.
 const holder=await pool.connect();await holder.query("SELECT pg_advisory_lock(hashtextextended('kitsnode-performance-collection-v1',0))");
 assert.equal((await request(handle)).status,409);assert.equal(reads,before);await holder.query("SELECT pg_advisory_unlock(hashtextextended('kitsnode-performance-collection-v1',0))");holder.release();
 await pool.query('UPDATE kitsnode_autobid_admin.performance_days SET observed_at_ms=observed_at_ms-7200000 WHERE connection_id=$1',[connectionId]);
 rateLimit=true;const limited=await request(handle);assert.equal(limited.status,200);assert.equal((await limited.json()).status,'partial');const limitedReads=reads;assert.equal((await request(handle)).status,429);assert.equal(reads,limitedReads);rateLimit=false;
 // A new process has no in-memory cooldown, but every refresh still checks
 // authority and cannot proceed to stats when the advertiser revokes access.
 await restarted.close();restarted=createAutobidPersistentAdminService({...dependencies,performanceCollectionEnabled:true});
 ids.push(...(await pool.query('SELECT id FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows.map(row=>row.id));
 revoke=true;const previousStats=stats,revoked=await request(restarted);assert.equal(revoked.status,200);assert.equal((await revoked.json()).status,'partial');assert.equal(stats,previousStats);
 assert.equal((await pool.query('SELECT count(*)::integer AS count FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1',[connectionId])).rows[0].count,0);
 assert.equal((await pool.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0].enabled,false);
});
