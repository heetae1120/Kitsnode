import test,{beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidExecutionWorkerRuntime} from './autobid-execution-worker-runtime.mjs';
import {createAutobidExecutionProvider} from './autobid-execution-provider.mjs';
import {createAutobidObservedStateProvider} from './autobid-observed-state-provider.mjs';
import {createAutobidRankObservationStore,createAutobidRankObservationReader} from './autobid-rank-observation-store.mjs';
import {createRankCollectorSigner,createRankCollectorEnvelopeVerifier} from './autobid-rank-collector-auth.mjs';
import {createAutobidExecutionWorkerStore} from './autobid-execution-worker-store.mjs';
import {inspectExecutionWorkerReadiness} from './autobid-worker-readiness.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

const url=process.env.KITS_AUTOBID_TEST_DB_URL;
if(url&&!/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):\d+\/postgres$/.test(url))throw Error('isolated_local_database_required');
const pool=url?new pg.Pool({connectionString:url,max:10}):null;
if(pool)await assertIsolatedAutobidPool(pool);
if(pool)await pool.query(await readFile(new URL('../../supabase/migrations/20261218090600_autobid_no_dispatch_receipt.sql',import.meta.url),'utf8'));
const S='kitsnode_autobid_execution';
const actor={id:'a1111111-1111-4111-8111-111111111111',sessionId:'a2222222-2222-4222-8222-222222222222'};
const owner='a3333333-3333-4333-8333-333333333333';
const connectionId='a4444444-4444-4444-8444-444444444444';
const ruleId='a5555555-5555-4555-8555-555555555555';
const check=(name,fn)=>test(name,{skip:!pool},fn);

check('startup verifies exact upgraded RPC body and rejects missing receipt contract or altered body',async()=>{
 const limited={connect:async()=>{const db=await pool.connect();await db.query('SET ROLE kitsnode_autobid_execution_worker');return {query:(...args)=>db.query(...args),release:async()=>{await db.query('RESET ROLE');db.release();}};}};
 const inspect=required=>inspectExecutionWorkerReadiness({pool:limited,noDispatchReceiptRequired:required});
 const upgraded=(await pool.query("SELECT pg_get_functiondef('kitsnode_autobid_admin.worker_action(uuid,text,jsonb)'::regprocedure) AS body")).rows[0].body;
 const source=await readFile(new URL('../../supabase/migrations/20261202012142_autobid_execution_worker.sql',import.meta.url),'utf8');
 const baseline=source.match(/CREATE FUNCTION kitsnode_autobid_admin\.worker_action\([\s\S]*?AS \$\$[\s\S]*?\$\$;/)[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION');
 try{
  assert.equal((await inspect(true)).ready,true);
  await pool.query(upgraded.replace('no_dispatch_receipt_v1','unreviewed_body_change'));
  assert.equal((await inspect(true)).checks.helpers,false);
  await pool.query(baseline);
  assert.equal((await inspect(false)).ready,true);
  assert.equal((await inspect(true)).checks.helpers,false);
 }finally{await pool.query(upgraded);}
 assert.equal((await inspect(true)).ready,true);
});
after(async()=>{await pool?.end();});
beforeEach(async()=>{
  if(!pool)return;
  await pool.query(`TRUNCATE ${S}.rules,kitsnode_autobid_admin.connections,auth.sessions,kitsnode_member_private.protected_admin_subjects,auth.users CASCADE;
    TRUNCATE ${S}.observations;UPDATE ${S}.gate SET enabled=true;
    UPDATE kitsnode_member_private.protected_admin_registry_state SET ready=true,version=1;`);
  await pool.query('INSERT INTO auth.users(id) VALUES($1),($2)',[actor.id,owner]);
  await pool.query("INSERT INTO auth.sessions(id,user_id,not_after) VALUES($1,$2,clock_timestamp()+interval '1 hour')",[actor.sessionId,actor.id]);
  await pool.query('INSERT INTO kitsnode_member_private.protected_admin_subjects(subject_id) VALUES($1)',[actor.id]);
});
async function fixture({role='MASTER',refresh=true,unknownWrite=false,omitDevice=false}={}) {
  const admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id});
  const c=await admin.recordConnection({actor,connectionId,ownerId:owner,customerId:'123',adAccountId:'456',expectedRevision:0,operationId:randomUUID(),evidence:{reference:'synthetic-contract',termsVersion:'v1',scope:'synthetic exact product settings only',expiresAt:new Date(Date.now()+3600000).toISOString(),readAllowed:true,configureAllowed:true,writeAllowed:true}});
  const refreshProof=()=>admin.recordVerifiedTarget({actor,connectionId,productId:'nad-1',campaignId:'cmp-1',groupId:'grp-1',connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration,verifiedUntil:new Date(Date.now()+300000).toISOString()});
  await refreshProof();
  const store=createAutobidExecutionPostgresStore({pool,trustedAdminActorId:actor.id,resolveActor:async()=>actor,maxLatenessMs:599999});
  await store.saveRule({actor,ruleId,connectionId,expectedRuleVersion:-1,productId:'nad-1',campaignId:'cmp-1',groupId:'grp-1',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:10000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true});
  const reviewed=await store.readRuleForApproval({actor,ruleId});
  await store.recordRuleApproval({actor,ruleId,expectedRuleVersion:0,reviewedSettings:reviewed.settings,evidenceRef:'synthetic-advertiser-approved-exact-settings',termsVersion:'v1',expiresAt:new Date(Date.now()+3400000).toISOString()});
  const {rows:[time]}=await pool.query("WITH n AS MATERIALIZED(SELECT clock_timestamp() AS t) SELECT floor(extract(epoch FROM t)*1000)::bigint AS ms,(t AT TIME ZONE 'Asia/Seoul')::date::text AS date FROM n");
  const observed=Number(time.ms);
  await store.recordSpend({ruleId,customerId:'123',productId:'nad-1',connectionGeneration:c.connectionGeneration,delegationGeneration:c.delegationGeneration,date:time.date,spendWon:100,observedAtMs:observed,dataThroughMs:observed,currency:'KRW',coverage:'day_start_to_data_through'});
  assert.equal((await store.startRule({actor,ruleId,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{date:time.date,spendWon:100,dataThroughMs:observed}}))?.started,true);
  await pool.query("INSERT INTO kitsnode_autobid_execution.reported_daily_spend(connection_id,product_id,owner_id,customer_id,ad_account_id,connection_revision,connection_generation,delegation_generation,registry_version,campaign_id,group_id,day_kst,spend_won,observed_at_ms) SELECT id,'nad-1',owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,1,'cmp-1','grp-1',(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date,100,floor(extract(epoch FROM clock_timestamp())*1000)::bigint FROM kitsnode_autobid_admin.connections WHERE id=$1",[connectionId]);
  const slot=Math.floor(Date.now()/600000)*600000;
  let hostTime=slot-1,bid=600,puts=0,gets=0,refreshes=0;
  const timers=new Map();let timerId=0;
  const quote=(device,position,value)=>({ok:true,kind:'product',targetId:'nad-1',device,deviceEchoed:true,execution:'disabled',position,bid:value,fetchedAt:hostTime});
  const workerPool={query:async input=>{const db=await pool.connect();try{await db.query('SET ROLE kitsnode_autobid_execution_worker');return await db.query(input);}finally{await db.query('RESET ROLE');db.release();}}};
  const dependencies={enabled:true,pool:workerPool,trustedAdminActorId:actor.id,resolveActor:async()=>actor,
    getOperatorCredentials:async()=>({apiKey:'central-operator-fixture',secretKey:'central-secret-fixture',principalCustomerId:'999'}),
    fetcher:async(url,init)=>{
      if(url.pathname==='/ad-accounts'){
        assert.equal(init.method,'GET');assert.equal(init.headers['X-Customer'],'999');
        return Response.json({content:[{adAccountNo:456,roleName:role,adAccount:{masterCustomerId:123}}],last:true});
      }
      if(url.pathname==='/ncc/campaigns/cmp-1')return Response.json({customerId:'123',nccCampaignId:'cmp-1',campaignTp:'SHOPPING',status:'ELIGIBLE',userLock:false});
      if(url.pathname==='/ncc/adgroups/grp-1')return Response.json({customerId:'123',nccCampaignId:'cmp-1',nccAdgroupId:'grp-1',adgroupType:'SHOPPING',status:'ELIGIBLE',userLock:false,autobidStrategy:{isAutobidActive:false}});
      if(url.pathname==='/stats')return Response.json({data:[{id:'nad-1',salesAmt:100}]});
      if(url.pathname==='/npla-estimate/average-position-bid/id'){assert.equal(init.method,'POST');const body=JSON.parse(init.body);const row={nccAdId:'nad-1',position:body.device==='PC'?1:2,bid:body.device==='PC'?800:700};return Response.json(omitDevice?row:{device:body.device,estimate:[row]});}
      assert.equal(url.pathname,'/ncc/ads/nad-1');assert.equal(init.headers['X-Customer'],'123');assert.equal(init.headers['X-API-KEY'],'central-operator-fixture');
      if(init.method==='PUT'){
        const {rows:[a]}=await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[ruleId]);assert.equal(a.state,'consumed');
        puts++;bid=JSON.parse(init.body).adAttr.bidAmt;
        if(unknownWrite)throw Error('synthetic timeout after accepting request');
      }else{gets++;assert.equal(init.method,'GET');}
      return Response.json({customerId:'123',nccAdId:'nad-1',nccAdgroupId:'grp-1',type:'SHOPPING_PRODUCT_AD',status:'ELIGIBLE',userLock:false,adAttr:{bidAmt:bid,useGroupBidAmt:false}});
    },
    providerFactory:()=>({read:async()=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid,observedAt:hostTime}),
    estimate:async()=>({pc:quote('PC',1,800),mobile:quote('MOBILE',2,700)}),verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,
    refreshTarget:async({binding})=>{refreshes++;return refresh?{binding,observedAtMs:Date.now(),spendWon:100,spendObservedAtMs:Date.now()}:null;}}),
    now:()=>hostTime,setTimer:fn=>{const id=++timerId;timers.set(id,fn);return id;},clearTimer:id=>timers.delete(id),maxLatenessMs:599999,
  };
  const fire=()=>{hostTime=Date.now();const [id,fn]=timers.entries().next().value;timers.delete(id);fn();};
  return {dependencies,store,workerPool,fire,slot,resetClock:()=>{hostTime=slot-1;},advanceClock:delta=>{hostTime+=delta;},get puts(){return puts;},get gets(){return gets;},get refreshes(){return refreshes;},get bid(){return bid;}};
}
async function waitTicks(count=1) {
  const deadline=Date.now()+5000;
  while(Date.now()<deadline){
    const {rows:[r]}=await pool.query(`SELECT count(*) FROM ${S}.observations WHERE event->>'event'='host_tick'`);
    if(Number(r.count)>=count)return;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw Error('synthetic_tick_timeout');
}


test('worker runtime default disabled never invokes a pool, provider factory or timer',async()=>{
 const runtime=createAutobidExecutionWorkerRuntime({pool:{query(){throw Error('unexpected');}},providerFactory(){throw Error('unexpected');},setTimer(){throw Error('unexpected');}});assert.equal(runtime.start(),false);assert.equal(runtime.status(),'disabled');await runtime.stop();
});
check('separate non-owner worker RPC runs timer to durable intent and one signed synthetic PUT',async()=>{
 const f=await fixture(),runtime=createAutobidExecutionWorkerRuntime(f.dependencies);assert.equal(runtime.start(),true);f.fire();await waitTicks();await runtime.stop();
 assert.equal(f.puts,1);assert.equal(f.bid,700);assert.equal(f.refreshes,1);
 assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0].state,'applied');
 assert.equal((await pool.query(`SELECT confirmed_bid FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0].confirmed_bid,700);
});

function observedSource(f,{valid=true}={}){
 const profileId=randomUUID(),receipt=Object.freeze({});let saved=null;
 const profile=c=>({id:profileId,revision:1,selected:true,name:'관측 순위',campaignId:c.campaignId,groupId:c.groupId,productId:c.productId,representativeKeyword:'리큐엠',searchSurface:'shopping',device:'pc',settings:{minBid:c.minBid,maxBid:c.maxBid,maxChange:c.maxChange,windows:c.windows,dailyBudget:10000},schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}});
 return {classify:async input=>{const binding=input.binding??(await f.workerPool.query({text:'SELECT kitsnode_autobid_admin.worker_action($1,$2,$3::jsonb) AS value',values:[actor.id,'context',JSON.stringify({ruleId:input.claim.ruleId})]})).rows[0].value;const r=(await pool.query(`SELECT rule_version,control_version FROM ${S}.rules WHERE id=$1`,[binding.ruleId])).rows[0];return {mode:'observed',binding,ruleVersion:Number(r.rule_version),controlVersion:Number(r.control_version),profileId,profileRevision:1};},resolveProfileForClaim:async({claim:c})=>({enabled:true,profile:profile(c),binding:{...Object.fromEntries(['ruleId','ruleVersion','connectionId','connectionGeneration','delegationGeneration','campaignId','groupId','productId'].map(k=>[k,c[k]])),profileId,profileRevision:1}}),
  readRankObservations:async({claim:c,snapshot})=>{if(!valid)return null;const time=f.dependencies.now(),obs=delta=>({connectionId:c.connectionId,campaignId:c.campaignId,groupId:c.groupId,productId:c.productId,keyword:'리큐엠',device:'PC',surface:'SHOPPING_SEARCH',placement:'AD',groupAttribution:'exact_ad_id',collectorId:'trusted-synthetic',status:'observed',rank:3,searchedThroughRank:5,observedAtMs:time-delta});saved={claim:c.attemptId,bid:snapshot.bid};return {profileId,profileRevision:1,bid:snapshot.bid,lastChangedAtMs:time-180000,observations:[obs(90000),obs(30000)],receipt};},
  verifyRankObservations:async x=>x.receipt===receipt&&saved?.claim===x.claim.attemptId&&saved.bid===x.snapshot.bid};
}
const mixedProviders=(f,transport=f.dependencies.fetcher)=>({legacy:({resolveBinding})=>createAutobidExecutionProvider({enabled:true,resolveBinding,getOperatorCredentials:f.dependencies.getOperatorCredentials,fetcher:transport,now:f.dependencies.now,estimatePolicy:'naver_average_position_bid_v1'}),observed_keyword_rank_pc_v1:({resolveBinding})=>createAutobidObservedStateProvider({enabled:true,resolveBinding,getOperatorCredentials:f.dependencies.getOperatorCredentials,fetcher:transport,now:f.dependencies.now})});

check('observed mode reaches real worker claim/mark/consume and signed synthetic hierarchy without NPLA',async()=>{
 const f=await fixture();let estimates=0;
 const transport=(url,input)=>{if(url.pathname.includes('estimate'))estimates++;return f.dependencies.fetcher(url,input);};
 const runtime=createAutobidExecutionWorkerRuntime({...f.dependencies,executionMode:'observed_keyword_rank_pc_v1',rankSourceFactory:()=>observedSource(f),fetcher:transport,providerFactories:mixedProviders(f,transport)});
 runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,1);assert.equal(f.bid,700);assert.equal(estimates,0);assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0].state,'applied');
});

check('observed mode missing trusted source blocks after claim without falling back to average estimate',async()=>{
 const f=await fixture();let estimates=0;
 const transport=(url,input)=>{if(url.pathname.includes('estimate'))estimates++;return f.dependencies.fetcher(url,input);};
 const runtime=createAutobidExecutionWorkerRuntime({...f.dependencies,executionMode:'observed_keyword_rank_pc_v1',rankSourceFactory:()=>observedSource(f,{valid:false}),providerFactories:mixedProviders(f,transport)});
 runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,0);assert.equal(estimates,0);assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0].state,'blocked');
});

check('signed captures persisted through configuration RPC feed the real observed worker and one durable PUT',async()=>{
 await pool.query(await readFile(new URL('../../supabase/migrations/20261204021355_autobid_advertising_profiles.sql',import.meta.url),'utf8'));
 await pool.query(await readFile(new URL('../../supabase/migrations/20261204023703_autobid_rank_observation_source.sql',import.meta.url),'utf8'));
 const f=await fixture(),profileId=randomUUID(),r=(await pool.query(`SELECT * FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0];
 const settings={minBid:r.min_bid,maxBid:r.max_bid,maxChange:r.max_change,dailyBudget:Number(r.daily_budget_won),windows:r.windows},data={name:'서명 관측',settings,representativeKeyword:'리큐엠',device:'pc',searchSurface:'shopping',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}};
 await pool.query("INSERT INTO kitsnode_autobid_admin.advertising_profiles(id,connection_id,generation,campaign_id,group_id,product_id,revision,data,selected,updated_at) VALUES($1,$2,$3,'cmp-1','grp-1','nad-1',1,$4::jsonb,true,clock_timestamp()-interval '3 minutes')",[profileId,connectionId,r.delegation_generation,JSON.stringify(data)]);
 await pool.query(`UPDATE ${S}.rules SET updated_at=clock_timestamp()-interval '3 minutes' WHERE id=$1`,[ruleId]);
 const configPool={connect:async()=>{const db=await pool.connect();return {query:async(...args)=>{const result=await db.query(...args);if(args[0]==='BEGIN')await db.query('SET LOCAL ROLE kitsnode_autobid_config_server');return result;},release:error=>db.release(error)};}};
 const key=randomBytes(32).toString('base64url'),collectorId='chrome-existing-pc-v1',source=createAutobidRankObservationStore({enabled:true,pool:configPool,trustedAdminActorId:actor.id,isCollectorRegistered:async id=>id===collectorId,verifyCollectorEnvelope:createRankCollectorEnvelopeVerifier({getCollectorSecret:async id=>id===collectorId?key:null})}),owned=new WeakSet(),signer=createRankCollectorSigner({collectorId,getSecret:async()=>key,ownsSnapshot:c=>owned.has(c)});
 const input={connectionId,campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',profileId,profileRevision:1,collectorId},sourceActor={...actor,expiresAtMs:Date.now()+3600000};
 for(let i=0;i<2;i++){
  const issued=await source.issue({actor:sourceActor,input});assert.equal(issued?.ok,true);
  const capture={ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:'리큐엠',device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:Date.now(),coverage:'rendered_dom_only',complete:false,searchedThroughRank:3,ads:[{adId:'nad-other-1',rank:1,slotRank:1,shoppingProductId:'111'},{adId:'nad-other-2',rank:2,slotRank:2,shoppingProductId:'222'},{adId:'nad-1',rank:3,slotRank:3,shoppingProductId:'333'}]};owned.add(capture);
  const signed=await signer.sign({challenge:issued.challenge,capture});assert.equal(signed.ok,true);assert.equal((await source.ingest({actor:sourceActor,challenge:issued.challenge,capture,signature:signed.signature}))?.ok,true);
 }
 let estimates=0;const transport=(url,input)=>{if(url.pathname.includes('estimate'))estimates++;return f.dependencies.fetcher(url,input);};
 const runtime=createAutobidExecutionWorkerRuntime({...f.dependencies,executionMode:'observed_keyword_rank_pc_v1',rankSourceFactory:options=>createAutobidRankObservationReader({...options,collectorId}),providerFactories:mixedProviders(f,transport)});
 runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,1);assert.equal(f.bid,700);assert.equal(estimates,0);assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0].state,'applied');
});
check('worker cannot use the configuration role or directly change rules and gate',async()=>{
 const f=await fixture(),db=await pool.connect();try{await db.query('SET ROLE kitsnode_autobid_execution_worker');await assert.rejects(db.query(`UPDATE ${S}.gate SET enabled=true`));await assert.rejects(db.query(`UPDATE ${S}.rules SET running=true`));await assert.rejects(db.query('SELECT * FROM auth.users'));await assert.rejects(db.query('SELECT kitsnode_autobid_admin.worker_rule($1,$2,true,NULL)',[actor.id,ruleId]));await db.query('RESET ROLE');await db.query('SET ROLE kitsnode_autobid_config_server');await assert.rejects(db.query('SELECT kitsnode_autobid_admin.worker_action($1,$2,$3::jsonb)',[actor.id,'list_due',JSON.stringify({scheduledAtMs:f.slot,cursor:null,limit:10,maxLatenessMs:599999})]));}finally{await db.query('RESET ROLE');db.release();}
});
check('two worker runtimes share the durable one-target one-slot consume fence',async()=>{
 const f=await fixture();let fire;const a=createAutobidExecutionWorkerRuntime(f.dependencies),b=createAutobidExecutionWorkerRuntime({...f.dependencies,setTimer:fn=>{fire=fn;return 1;},clearTimer:()=>{}});a.start();b.start();f.fire();fire();await waitTicks(2);await Promise.all([a.stop(),b.stop()]);assert.equal(f.puts,1);assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.attempts`)).rows[0].count),1);
});
check('failed refresh cannot acknowledge stale proof or send a bid',async()=>{
 const f=await fixture({refresh:false}),runtime=createAutobidExecutionWorkerRuntime(f.dependencies);runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,0);assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.attempts`)).rows[0].count),0);
});
check('provider read-only mapping and unknown write responses never permit a repeat PUT',async()=>{
 for(const role of ['READ_ONLY','MASTER']){
  await pool.query(`TRUNCATE ${S}.rules,kitsnode_autobid_admin.connections CASCADE;TRUNCATE ${S}.observations;`);
  const f=await fixture({role,unknownWrite:true}),runtime=createAutobidExecutionWorkerRuntime(f.dependencies);runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,role==='MASTER'?1:0);
  const a=(await pool.query(`SELECT state,reason FROM ${S}.attempts`)).rows[0];assert.equal(a.state,role==='MASTER'?'unconfirmed':'blocked');assert.equal(a.reason,role==='MASTER'?'write_unconfirmed':'write_not_dispatched');
  await pool.query(`TRUNCATE ${S}.observations`);f.resetClock();const next=createAutobidExecutionWorkerRuntime(f.dependencies);next.start();f.fire();await waitTicks();await next.stop();assert.equal(f.puts,role==='MASTER'?1:0);
 }
});
check('explicit gate off is a no-provider no-claim tick and logout alone does not manufacture authority',async()=>{
 const f=await fixture();await pool.query(`UPDATE ${S}.gate SET enabled=false`);const runtime=createAutobidExecutionWorkerRuntime(f.dependencies);runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.refreshes,0);assert.equal(f.puts,0);
});

check('concrete GET hierarchy, daily cost, dual-device model and signed adapter share the real worker RPC',async()=>{
 for(const {policy,devicePolicy,omitDevice} of [{policy:'strict',devicePolicy:'provider_echo',omitDevice:false},{policy:'naver_average_position_bid_v1',devicePolicy:'provider_echo',omitDevice:false},{policy:'naver_average_position_bid_v1',devicePolicy:'reviewed_request_contract',omitDevice:true}]){
  await pool.query(`TRUNCATE ${S}.rules,kitsnode_autobid_admin.connections CASCADE;TRUNCATE ${S}.observations;`);
  const f=await fixture({omitDevice});const runtime=createAutobidExecutionWorkerRuntime({...f.dependencies,estimateDeviceBindingPolicy:devicePolicy,providerFactory:({resolveBinding})=>createAutobidExecutionProvider({enabled:true,estimatePolicy:policy,estimateDeviceBindingPolicy:devicePolicy,resolveBinding,getOperatorCredentials:f.dependencies.getOperatorCredentials,fetcher:f.dependencies.fetcher,now:f.dependencies.now})});
  runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,policy==='strict'?0:1);
  const row=(await pool.query(`SELECT state FROM ${S}.attempts`)).rows[0];assert.equal(row.state,policy==='strict'?'blocked':'applied');
 }
});

check('a delayed final consume acknowledgement cannot dispatch a late PUT',async()=>{
 const f=await fixture(),delayed={query:async input=>{const response=await f.workerPool.query(input);if(input.values[1]==='consume')f.advanceClock(1501);return response;}};
 const runtime=createAutobidExecutionWorkerRuntime({...f.dependencies,pool:delayed});runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,0);
 const a=(await pool.query(`SELECT state,reason FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0];assert.equal(a.state,'blocked');assert.equal(a.reason,'write_not_dispatched');
});

check('a failed first refresh is isolated and a second healthy target still executes',async()=>{
 const f=await fixture(),second='f5555555-5555-4555-8555-555555555555';
 const c=(await pool.query('SELECT * FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
 const admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id});await admin.recordVerifiedTarget({actor,connectionId,productId:'nad-2',campaignId:'cmp-1',groupId:'grp-1',connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,verifiedUntil:new Date(Date.now()+300000).toISOString()});
 await f.store.saveRule({actor,ruleId:second,connectionId,expectedRuleVersion:-1,productId:'nad-2',campaignId:'cmp-1',groupId:'grp-1',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:10000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),confirmedBid:600,singleWriterAgreement:true});
 const review=await f.store.readRuleForApproval({actor,ruleId:second});await f.store.recordRuleApproval({actor,ruleId:second,expectedRuleVersion:0,reviewedSettings:review.settings,evidenceRef:'second synthetic exact agreement',termsVersion:'fixture',expiresAt:new Date(Date.now()+3400000).toISOString()});
 const time=Date.now(),date=new Date(time+32400000).toISOString().slice(0,10);await f.store.recordSpend({ruleId:second,customerId:'123',productId:'nad-2',connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,date,spendWon:100,observedAtMs:time,dataThroughMs:time,currency:'KRW',coverage:'day_start_to_data_through'});assert.equal((await f.store.startRule({actor,ruleId:second,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{date,spendWon:100,dataThroughMs:time}})).started,true);
 let bid=600,puts=0;const fetcher=async(url,init)=>{if(url.pathname==='/ad-accounts')return f.dependencies.fetcher(url,init);assert.equal(url.pathname,'/ncc/ads/nad-2');if(init.method==='PUT'){puts++;bid=JSON.parse(init.body).adAttr.bidAmt;}return Response.json({customerId:'123',nccAdId:'nad-2',nccAdgroupId:'grp-1',type:'SHOPPING_PRODUCT_AD',adAttr:{useGroupBidAmt:false,bidAmt:bid}});};
 const runtime=createAutobidExecutionWorkerRuntime({...f.dependencies,fetcher,providerFactory:()=>({read:async claim=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:claim.productId,groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid,observedAt:f.dependencies.now()}),estimate:async({claim})=>({pc:{ok:true,kind:'product',targetId:claim.productId,device:'PC',deviceEchoed:true,execution:'disabled',position:1,bid:800,fetchedAt:f.dependencies.now()},mobile:{ok:true,kind:'product',targetId:claim.productId,device:'MOBILE',deviceEchoed:true,execution:'disabled',position:2,bid:700,fetchedAt:f.dependencies.now()}}),verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,refreshTarget:async({binding})=>binding.ruleId===ruleId?null:{binding,observedAtMs:Date.now(),spendWon:100,spendObservedAtMs:Date.now()}})});
 runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(puts,1);assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[second])).rows[0].state,'applied');assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0].n,0);
 assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${S}.observations WHERE event->>'reason'='target_refresh_unavailable'`)).rows[0].n,1);
});

async function mixedRuleFixture({outsideWindow=false,mutateAt=null}={}){
 const f=await fixture(),second='f5555555-5555-4555-8555-555555555555',profileId=randomUUID();
 const c=(await pool.query('SELECT * FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0],admin=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId:actor.id});
 await admin.recordVerifiedTarget({actor,connectionId,productId:'nad-2',campaignId:'cmp-1',groupId:'grp-2',connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,verifiedUntil:new Date(Date.now()+300000).toISOString()});
 const tomorrow=(new Date(Date.now()+32400000).getUTCDay()+6)%7;
 const windows=fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}).filter(w=>!outsideWindow||w.day!==tomorrow);
 await f.store.saveRule({actor,ruleId:second,connectionId,expectedRuleVersion:-1,productId:'nad-2',campaignId:'cmp-1',groupId:'grp-2',minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:10000,windows,confirmedBid:600,singleWriterAgreement:true});
 const review=await f.store.readRuleForApproval({actor,ruleId:second});await f.store.recordRuleApproval({actor,ruleId:second,expectedRuleVersion:0,reviewedSettings:review.settings,evidenceRef:'legacy exact agreement',termsVersion:'fixture',expiresAt:new Date(Date.now()+3400000).toISOString()});
 const time=Date.now(),date=new Date(time+32400000).toISOString().slice(0,10);await f.store.recordSpend({ruleId:second,customerId:'123',productId:'nad-2',connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,date,spendWon:100,observedAtMs:time,dataThroughMs:time,currency:'KRW',coverage:'day_start_to_data_through'});assert.equal((await f.store.startRule({actor,ruleId:second,operationId:randomUUID(),expectedRuleVersion:0,expectedControlVersion:0,reviewedSpend:{date,spendWon:100,dataThroughMs:time}})).started,true);
 const r=(await pool.query(`SELECT * FROM ${S}.rules WHERE id=$1`,[ruleId])).rows[0],data={name:'QP1000C 관측',settings:{minBid:r.min_bid,maxBid:r.max_bid,maxChange:r.max_change,dailyBudget:Number(r.daily_budget_won),windows:r.windows},representativeKeyword:'리큐엠',device:'pc',searchSurface:'shopping',schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}};
 await pool.query("INSERT INTO kitsnode_autobid_admin.advertising_profiles(id,connection_id,generation,campaign_id,group_id,product_id,revision,data,selected,updated_at) VALUES($1,$2,$3,'cmp-1','grp-1','nad-1',1,$4::jsonb,true,clock_timestamp()-interval '3 minutes')",[profileId,connectionId,c.delegation_generation,JSON.stringify(data)]);await pool.query(`UPDATE ${S}.rules SET updated_at=clock_timestamp()-interval '3 minutes' WHERE id=$1`,[ruleId]);
 const configPool={connect:async()=>{const db=await pool.connect();return {query:async(...args)=>{const answer=await db.query(...args);if(args[0]==='BEGIN')await db.query('SET LOCAL ROLE kitsnode_autobid_config_server');return answer;},release:error=>db.release(error)};}};
 const key=randomBytes(32).toString('base64url'),collectorId='mixed-fixture',owned=new WeakSet(),source=createAutobidRankObservationStore({enabled:true,pool:configPool,trustedAdminActorId:actor.id,isCollectorRegistered:async id=>id===collectorId,verifyCollectorEnvelope:createRankCollectorEnvelopeVerifier({getCollectorSecret:async()=>key})}),signer=createRankCollectorSigner({collectorId,getSecret:async()=>key,ownsSnapshot:capture=>owned.has(capture)});
 for(let i=0;i<2;i++){const issued=await source.issue({actor:{...actor,expiresAtMs:Date.now()+3600000},input:{connectionId,campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',profileId,profileRevision:1,collectorId}});assert.equal(issued?.ok,true);const capture={ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:'리큐엠',device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:Date.now(),coverage:'rendered_dom_only',complete:false,searchedThroughRank:3,ads:[{adId:'nad-other-1',rank:1,slotRank:1,shoppingProductId:'111'},{adId:'nad-other-2',rank:2,slotRank:2,shoppingProductId:'222'},{adId:'nad-1',rank:3,slotRank:3,shoppingProductId:'333'}]};owned.add(capture);const signed=await signer.sign({challenge:issued.challenge,capture});assert.equal((await source.ingest({actor:{...actor,expiresAtMs:Date.now()+3600000},challenge:issued.challenge,capture,signature:signed.signature}))?.ok,true);}
 const estimates=[],writes=[],refreshed=[],bids=new Map([['nad-1',600],['nad-2',600]]);let mutated=false;
 const hiddenProfile=()=>pool.query("INSERT INTO kitsnode_autobid_admin.advertising_profiles(id,connection_id,generation,campaign_id,group_id,product_id,revision,data,selected,deleted_at) VALUES($1,$2,$3,'cmp-1','grp-2','nad-2',1,$4::jsonb,false,clock_timestamp())",[randomUUID(),connectionId,c.delegation_generation,JSON.stringify(data)]);
 const workerPool={query:async input=>{const action=input.text.includes('worker_action')?input.values[1]:null,body=action?JSON.parse(input.values[2]):null;if(!mutated&&mutateAt==='before_consume'&&action==='consume'&&body.targetId==='nad-2'){mutated=true;await hiddenProfile();}const answer=await f.workerPool.query(input);if(action==='record_target')refreshed.push(body.ruleId);if(!mutated&&mutateAt==='after_consume'&&action==='consume'&&body.targetId==='nad-2'&&answer.rows[0]?.value===true){mutated=true;await hiddenProfile();}return answer;}};
 const transport=async(url,init)=>{const u=new URL(url);if(u.pathname==='/ad-accounts'||u.pathname==='/ncc/campaigns/cmp-1')return f.dependencies.fetcher(u,init);if(u.pathname.startsWith('/ncc/adgroups/'))return Response.json({customerId:'123',nccCampaignId:'cmp-1',nccAdgroupId:u.pathname.split('/').at(-1),adgroupType:'SHOPPING',status:'ELIGIBLE',userLock:false,autobidStrategy:{isAutobidActive:false}});if(u.pathname==='/stats')return Response.json({data:[{id:u.searchParams.get('ids'),salesAmt:100}]});if(u.pathname.includes('estimate')){const body=JSON.parse(init.body),productId=body.items[0].key;estimates.push(productId);return Response.json({device:body.device,estimate:[{nccAdId:productId,position:body.items[0].position,bid:body.device==='PC'?800:700}]});}const productId=u.pathname.split('/').at(-1);assert.ok(bids.has(productId),u.pathname);if(init.method==='PUT'){writes.push(productId);bids.set(productId,JSON.parse(init.body).adAttr.bidAmt);}return Response.json({customerId:'123',nccAdId:productId,nccAdgroupId:productId==='nad-1'?'grp-1':'grp-2',type:'SHOPPING_PRODUCT_AD',status:'ELIGIBLE',userLock:false,adAttr:{useGroupBidAmt:false,bidAmt:bids.get(productId)}});};
 const rankSourceFactory=options=>{const reader=createAutobidRankObservationReader(options);return mutateAt==='observed_revision'?{...reader,async readRankObservations(input){const evidence=await reader.readRankObservations(input);if(!mutated){mutated=true;await pool.query('UPDATE kitsnode_autobid_admin.advertising_profiles SET revision=revision+1 WHERE id=$1',[profileId]);}return evidence;}}:reader;};
 return {f,second,profileId,estimates,writes,refreshed,hiddenProfile,runtime:createAutobidExecutionWorkerRuntime({...f.dependencies,pool:workerPool,maxRefreshTargets:2,executionMode:'observed_keyword_rank_pc_v1',rankSourceFactory,fetcher:transport,providerFactories:mixedProviders(f,transport)})};
}
check('one real SQL worker runs observed QP1000C and never-profile legacy independently with signed source/providers',async()=>{const x=await mixedRuleFixture();x.runtime.start();x.f.fire();await waitTicks();await x.runtime.stop();assert.deepEqual(x.writes.sort(),['nad-1','nad-2']);assert.deepEqual(x.estimates,['nad-2','nad-2']);assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${S}.attempts WHERE state='applied'`)).rows[0].n,2);assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${S}.attempts`)).rows[0].n,2);});
check('saved/deleted history appearing before or after legacy consume prevents PUT without source fallback',async()=>{for(const mutateAt of ['before_consume','after_consume','observed_revision']){await pool.query(`TRUNCATE ${S}.rules,kitsnode_autobid_admin.connections CASCADE;TRUNCATE ${S}.observations;`);const x=await mixedRuleFixture({mutateAt});x.runtime.start();x.f.fire();await waitTicks();await x.runtime.stop();assert.deepEqual(x.writes,mutateAt==='observed_revision'?['nad-2']:['nad-1'],mutateAt);assert.ok(x.estimates.every(id=>id==='nad-2'),'observed failure never reaches NPLA');const blocked=mutateAt==='observed_revision'?ruleId:x.second;assert.notEqual((await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[blocked])).rows[0]?.state,'applied');}});
check('outside-window legacy with expired target proof refreshes independently without starving active observed rule',async()=>{const x=await mixedRuleFixture({outsideWindow:true});await pool.query("UPDATE kitsnode_autobid_admin.product_targets SET verified_at=clock_timestamp()-interval '2 minutes',verified_until=clock_timestamp()-interval '1 second' WHERE connection_id=$1 AND product_id='nad-2'",[connectionId]);x.runtime.start();x.f.fire();await waitTicks();await x.runtime.stop();assert.deepEqual(x.writes,['nad-1']);assert.deepEqual(x.estimates,[]);assert.equal(x.refreshed.includes(x.second),true);assert.equal((await pool.query(`SELECT count(*)::int AS n FROM ${S}.attempts WHERE rule_id=$1`,[x.second])).rows[0].n,0);});

check('attest_no_dispatch rejects legacy uncertain PUT and configuration role',async()=>{
 const f=await fixture({unknownWrite:true}),runtime=createAutobidExecutionWorkerRuntime(f.dependencies);runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,1);
 const a=(await pool.query(`SELECT id,state,reason FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0];assert.equal(a.state,'unconfirmed');
 const store=createAutobidExecutionWorkerStore({enabled:true,pool:f.workerPool,trustedAdminActorId:actor.id,maxLatenessMs:599999});
 assert.equal(await store.attestNoDispatch({ruleId,attemptId:a.id,reason:'pre_dispatch_expired'}),false);
 assert.deepEqual((await pool.query(`SELECT id,state,reason FROM ${S}.attempts WHERE id=$1`,[a.id])).rows[0],a);
 const db=await pool.connect();try{await db.query('SET ROLE kitsnode_autobid_config_server');await assert.rejects(db.query('SELECT kitsnode_autobid_admin.worker_action($1,$2,$3::jsonb)',[actor.id,'attest_no_dispatch',JSON.stringify({ruleId,attemptId:a.id,reason:'pre_dispatch_expired'})]));}finally{await db.query('RESET ROLE');db.release();}
});
check('no-dispatch attestation rejects null/unknown/extra/foreign scope without releasing the intent',async()=>{
 const f=await fixture({role:'READ_ONLY'});let checked=false;
 const guarded={query:async q=>{
  if(q.values[1]==='attest_no_dispatch'){
   checked=true;const p=JSON.parse(q.values[2]);
   for(const input of [{...p,reason:null},{...p,reason:'unknown'},{...p,extra:true},{...p,ruleId:randomUUID()},{...p,attemptId:randomUUID()}]){
    const denied=await f.workerPool.query({...q,values:[q.values[0],q.values[1],JSON.stringify(input)]});assert.equal(denied.rows[0].value,null);
   }
   const denied=await f.workerPool.query({...q,values:[randomUUID(),q.values[1],q.values[2]]});assert.equal(denied.rows[0].value,null);
  }
  return f.workerPool.query(q);
 }};
 const runtime=createAutobidExecutionWorkerRuntime({...f.dependencies,pool:guarded});runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,0);assert.equal(checked,true);
 const a=(await pool.query(`SELECT state,reason FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0];assert.equal(a.state,'blocked');assert.equal(a.reason,'write_not_dispatched');
 const obs=(await pool.query(`SELECT count(*)::int AS n FROM ${S}.observations WHERE event->>'event'='write_not_dispatched'`)).rows[0];assert.equal(obs.n,1);
 const row=(await pool.query(`SELECT id,slot_id,rule_version FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0];
 await pool.query(`DELETE FROM ${S}.observations WHERE event->>'event'='write_not_dispatched'`);
 const store=createAutobidExecutionWorkerStore({enabled:true,pool:f.workerPool,trustedAdminActorId:actor.id,maxLatenessMs:599999});
 assert.equal(await store.finish({ruleId,attemptId:row.id,slotId:row.slot_id,ruleVersion:Number(row.rule_version),status:'blocked',reason:'write_not_dispatched'}),null,'blocked label alone cannot impersonate a durable transport receipt');
});
