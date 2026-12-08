import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidPersistentAdminService} from './autobid-persistent-admin-service.mjs';
import {createAutobidNodeServer} from './autobid-node-server.mjs';
import {createRankCollectorSigner} from './autobid-rank-collector-auth.mjs';

test('operations HTTP composition wires profiles, budget, cross exclusions and signed exact-ad rank',{skip:!process.env.KITS_AUTOBID_TEST_DB_URL},async t=>{
 const pool=new pg.Pool({connectionString:process.env.KITS_AUTOBID_TEST_DB_URL,max:6});await assertIsolatedAutobidPool(pool);
 for(const [functionName,file] of [
  ['advertising_profiles(uuid,uuid,bigint,jsonb)','20261204021355_autobid_advertising_profiles.sql'],
  ['campaign_budget_intent(uuid,uuid,bigint,text,jsonb)','20261204021657_autobid_campaign_budget_intents.sql'],
  ['cross_exclusion_data(uuid,uuid,bigint,uuid,text,text,jsonb)','20261204023528_autobid_cross_exclusion_plans.sql'],
  ['rank_observation_source(uuid,uuid,bigint,text,jsonb)','20261204023703_autobid_rank_observation_source.sql']
 ])if(!(await pool.query('SELECT to_regprocedure($1) AS f',['kitsnode_autobid_admin.'+functionName])).rows[0].f)await pool.query(await readFile(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8'));
 const admin=randomUUID(),sid=randomUUID(),connectionId=randomUUID(),generation=randomUUID(),role='kitsnode_autobid_runtime',profileIds=[randomUUID(),randomUUID()],ruleId=randomUUID();let runtime,server;
 const registry=(await pool.query('SELECT ready,version FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton')).rows[0];
 t.after(async()=>{try{await server?.close();await runtime?.end();for(const table of ['rank_collector_observations','rank_collector_challenges','cross_exclusion_start_attestations','cross_exclusion_steps','cross_exclusion_intents','cross_exclusion_ownership','cross_exclusion_plans','campaign_budget_intents','advertising_profile_history','advertising_profiles','product_drafts','product_targets'])await pool.query(`DELETE FROM kitsnode_autobid_admin.${table} WHERE ${table==='cross_exclusion_steps'?'operation_id IN(SELECT operation_id FROM kitsnode_autobid_admin.cross_exclusion_intents WHERE connection_id=$1)':'connection_id=$1'}`,[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_execution.rules WHERE connection_id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId]);await pool.query('DELETE FROM kitsnode_autobid_admin.request_limits WHERE actor_id=$1',[admin]);await pool.query('DELETE FROM auth.sessions WHERE id=$1',[sid]);await pool.query('DELETE FROM kitsnode_member_private.protected_admin_subjects WHERE subject_id=$1',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=$1,version=$2 WHERE singleton',[registry.ready,registry.version]);await pool.query('DELETE FROM auth.users WHERE id=$1',[admin]);await pool.query('DROP ROLE '+role);}finally{await pool.end();}});
 await pool.query('CREATE ROLE '+role+' LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION; GRANT kitsnode_autobid_config_server TO '+role);const uri=new URL(process.env.KITS_AUTOBID_TEST_DB_URL);uri.username=role;runtime=new pg.Pool({connectionString:uri.href,max:4});
 await pool.query('INSERT INTO auth.users(id) VALUES($1)',[admin]);await pool.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)',[sid,admin]);await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[admin]);await pool.query('UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=version+1 WHERE singleton');
 await pool.query("INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,configure_allowed,write_allowed,evidence_ref,terms_version,delegation_scope,delegation_expires_at) VALUES($1,$2,'111','1111',1,$3,$3,true,true,true,true,'fixture','fixture','CONFIGURE_AND_EXECUTE','9999-12-31T23:59:59.999Z')",[connectionId,admin,generation]);
 const groups=[{groupId:'grp-one',productId:'nad-one'},{groupId:'grp-two',productId:'nad-two'}];
 for(const g of groups)await pool.query("INSERT INTO kitsnode_autobid_admin.product_targets(connection_id,product_id,campaign_id,group_id,connection_generation,delegation_generation,active,verified_until) VALUES($1,$2,'cmp-one',$3,$4,$4,true,clock_timestamp()+interval '1 hour')",[connectionId,g.productId,g.groupId,generation]);
 const expires=Math.floor(Date.now()/1000)+3600,token=['e30',Buffer.from(JSON.stringify({sub:admin,session_id:sid,aud:'authenticated',exp:expires})).toString('base64url'),'synthetic'].join('.');
 const calls=[],targets=new Map(groups.map((g,i)=>[g.groupId,{nccTargetId:i?'tgt-two':'tgt-one',ownerId:g.groupId,targetTp:'RESTRICT_KEYWORD_TARGET',editTm:'v1',target:[{keyword:'수동제외',type:2,date:123}]}]));let budget={useDailyBudget:true,dailyBudget:10000},edit=1;
 const fetcher=async(url,options)=>{
  const u=new URL(url);calls.push({path:u.pathname,method:options.method});
  if(u.pathname==='/ad-accounts')return Response.json({content:[{adAccountNo:'1111',roleName:'MASTER',adAccount:{masterCustomerId:'111'}}],last:true});
  if(u.pathname==='/ncc/campaigns/cmp-one'){if(options.method==='PUT'){assert.equal(u.searchParams.get('fields'),'budget');const b=JSON.parse(options.body);budget={useDailyBudget:b.useDailyBudget,dailyBudget:b.dailyBudget};}return Response.json({customerId:'111',nccCampaignId:'cmp-one',campaignTp:'SHOPPING',...budget});}
  if(u.pathname.startsWith('/ncc/adgroups/'))return Response.json({customerId:'111',nccCampaignId:'cmp-one',nccAdgroupId:u.pathname.split('/').at(-1),adgroupType:'SHOPPING',userLock:true});
  if(u.pathname.startsWith('/ncc/ads/')){assert.equal(options.method,'GET');const productId=u.pathname.split('/').at(-1),g=groups.find(g=>g.productId===productId);return Response.json({customerId:'111',nccAdId:productId,nccAdgroupId:g.groupId,type:'SHOPPING_PRODUCT_AD',referenceKey:'91403238429',referenceData:{id:'91403238429',mallProductId:'13858727051',adCustomerId:'111'}});}
  if(u.pathname==='/ncc/targets')return Response.json([targets.get(u.searchParams.get('ownerId'))]);
  if(u.pathname.startsWith('/ncc/targets/')&&options.method==='PUT'){const body=JSON.parse(options.body);assert.ok(body.target.some(r=>r.keyword==='수동제외'&&r.type===2));targets.set(body.ownerId,{...body,editTm:'v'+(++edit)});return Response.json(targets.get(body.ownerId));}
  throw Error('unexpected synthetic provider request');
 };
 const key=randomBytes(32).toString('base64url'),collectorId='desktop-main-integration';
 const options={enabled:true,pool:runtime,trustedAdminActorId:admin,origin:'https://desktop.invalid',authClient:{auth:{getUser:async access=>access===token?{data:{user:{id:admin,aud:'authenticated',is_anonymous:false}}}:{error:true}}},getOperatorCredentials:async()=>({apiKey:'fixture-key',secretKey:'fixture-secret',principalCustomerId:'999'}),fetcher,getRankCollectorSecret:async id=>id===collectorId?key:null};
 const req=(path,body,bearer=token)=>new Request('https://server.invalid'+path,{method:'POST',headers:{origin:'https://desktop.invalid',authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify(body)});
 const disabled=createAutobidPersistentAdminService(options);
 for(const path of ['/api/autobid-campaign-budget','/api/autobid-cross-exclusions','/api/autobid-rank-observations','/api/autobid-advertising-profiles'])assert.equal((await disabled(req(path,{}))).status,404);
 assert.equal(calls.length,0,'disabled capabilities do not call provider');
 const handle=createAutobidPersistentAdminService({...options,advertisingProfilesEnabled:true,campaignBudgetEnabled:true,campaignBudgetWriteEnabled:true,crossExclusionsEnabled:true,crossExclusionsWriteEnabled:true,rankObservationsEnabled:true});
 server=createAutobidNodeServer({handle,publicOrigin:'https://server.invalid'});const port=await server.listen();
 const request=(path,body,bearer=token)=>fetch(`http://127.0.0.1:${port}${path}`,{method:'POST',headers:{origin:'https://desktop.invalid',authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify(body)});
 for(const [path,body] of [['/api/autobid-campaign-budget',{action:'read',connectionId,campaignId:'cmp-one'}],['/api/autobid-cross-exclusions',{action:'prepare',connectionId,campaignId:'cmp-one',operationId:randomUUID(),groups}],['/api/autobid-rank-observations',{action:'issue',connectionId,campaignId:'cmp-one',...groups[0],profileId:profileIds[0],profileRevision:2,collectorId}]]){assert.equal((await request(path,body,'forged-token')).status,401);assert.equal((await request(path,{...body,unexpected:'injection'})).status,400);}
 assert.equal(calls.length,0,'malformed and unauthenticated paths do not fetch provider');
 const settings={minBid:100,maxBid:500,maxChange:50,dailyBudget:10000,windows:[{day:4,startMinute:540,endMinute:1080,pcRank:2,mobileRank:3,maxBid:500}]};
 for(const [i,g] of groups.entries()){
  const scope={connectionId,campaignId:'cmp-one',...g},list=await (await request('/api/autobid-advertising-profiles',{action:'list',...scope})).json();assert.equal(list.ok,true);
  const data={name:i?'둘째 설정':'첫째 설정',settings,representativeKeyword:i?'미니보조배터리':'리큐엠',searchSurface:'shopping',device:'pc',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}};
  const saved=await (await request('/api/autobid-advertising-profiles',{action:'save',...scope,generation:list.generation,operationId:randomUUID(),expectedRevision:0,profileId:profileIds[i],data})).json();assert.equal(saved.ok,true);
  const selected=await (await request('/api/autobid-advertising-profiles',{action:'select',...scope,generation:list.generation,operationId:randomUUID(),expectedRevision:1,profileId:profileIds[i]})).json();assert.equal(selected.ok,true);assert.equal(selected.revision,2);
 }
 assert.equal(calls.length,0,'saving/selecting profiles never changes provider state');
 const readBudget=await (await request('/api/autobid-campaign-budget',{action:'read',connectionId,campaignId:'cmp-one'})).json();assert.equal(readBudget.ok,true);assert.equal(readBudget.budget.dailyBudget,10000);
 const changed=await (await request('/api/autobid-campaign-budget',{action:'update',connectionId,campaignId:'cmp-one',operationId:randomUUID(),expectedBudget:readBudget.budget,expectedFingerprint:readBudget.fingerprint,useDailyBudget:true,dailyBudget:20000})).json();assert.equal(changed.status,'observed_applied',JSON.stringify(changed));assert.equal(changed.writeEnabled,true);
 const review=await (await request('/api/autobid-cross-exclusions',{action:'prepare',connectionId,campaignId:'cmp-one',operationId:randomUUID(),groups})).json();assert.equal(review.status,'review_required',JSON.stringify(review));
 const confirmed=await (await request('/api/autobid-cross-exclusions',{action:'confirm',connectionId,campaignId:'cmp-one',planId:review.planId,planVersion:review.planVersion,planHash:review.planHash,operationId:randomUUID()})).json();assert.equal(confirmed.status,'confirmed');
 const applied=await (await request('/api/autobid-cross-exclusions',{action:'apply',connectionId,campaignId:'cmp-one',planId:review.planId,planVersion:review.planVersion,planHash:review.planHash,operationId:randomUUID()})).json();assert.equal(applied.status,'observed_applied',JSON.stringify(applied));assert.equal(applied.writeCount,2);
 await pool.query("INSERT INTO kitsnode_autobid_execution.rules(id,connection_id,customer_id,connection_generation,delegation_generation,admin_registry_version,campaign_id,group_id,product_id,min_bid,max_bid,max_change,daily_budget_won,windows,confirmed_bid,single_writer_agreement,running) SELECT $1,$2,'111',$3,$3,version,'cmp-one','grp-one','nad-one',100,500,50,10000,$4::jsonb,200,true,false FROM kitsnode_member_private.protected_admin_registry_state WHERE singleton",[ruleId,connectionId,generation,JSON.stringify(settings.windows)]);
 const issueBody={action:'issue',connectionId,campaignId:'cmp-one',...groups[0],profileId:profileIds[0],profileRevision:2,collectorId};
 const issued=await (await request('/api/autobid-rank-observations',issueBody)).json();assert.equal(issued.ok,true,JSON.stringify(issued));assert.equal(issued.execution,'disabled');
 const captures=new WeakSet(),capture={ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:'리큐엠',device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:Date.now(),coverage:'rendered_dom_only',complete:false,searchedThroughRank:1,ads:[{adId:'nad-one',rank:1,slotRank:2,shoppingProductId:'91403238429'}]};captures.add(capture);
 const signer=createRankCollectorSigner({collectorId,getSecret:async()=>key,ownsSnapshot:c=>captures.has(c)}),signature=(await signer.sign({challenge:issued.challenge,capture})).signature;
 assert.equal((await request('/api/autobid-rank-observations',{action:'ingest',challenge:issued.challenge,capture,signature:randomBytes(32).toString('base64url')})).status,409);
 const ingested=await (await request('/api/autobid-rank-observations',{action:'ingest',challenge:issued.challenge,capture,signature})).json();assert.equal(ingested.ok,true,JSON.stringify(ingested));assert.equal(ingested.status,'observed');
 assert.equal((await request('/api/autobid-rank-observations',{action:'ingest',challenge:issued.challenge,capture,signature})).status,409);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM kitsnode_autobid_admin.rank_collector_observations WHERE connection_id=$1',[connectionId])).rows[0].n,1);
 assert.equal(calls.filter(c=>c.method==='PUT'&&c.path.startsWith('/ncc/ads')).length,0,'rank evidence ingestion does not change ad bids or activation');
 for(const table of ['cross_exclusion_plans','campaign_budget_intents','rank_collector_observations'])await assert.rejects(runtime.query('SELECT * FROM kitsnode_autobid_admin.'+table),/permission denied/);
});
