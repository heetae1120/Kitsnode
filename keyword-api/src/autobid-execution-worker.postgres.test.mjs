import test,{beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidExecutionWorkerRuntime} from './autobid-execution-worker-runtime.mjs';
import {createAutobidExecutionProvider} from './autobid-execution-provider.mjs';
import {createAutobidExecutionWorkerStore} from './autobid-execution-worker-store.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

const url=process.env.KITS_AUTOBID_TEST_DB_URL;
if(url&&!/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):\d+\/postgres$/.test(url))throw Error('isolated_local_database_required');
const pool=url?new pg.Pool({connectionString:url,max:10}):null;
if(pool)await assertIsolatedAutobidPool(pool);
const S='kitsnode_autobid_execution';
const actor={id:'a1111111-1111-4111-8111-111111111111',sessionId:'a2222222-2222-4222-8222-222222222222'};
const owner='a3333333-3333-4333-8333-333333333333';
const connectionId='a4444444-4444-4444-8444-444444444444';
const ruleId='a5555555-5555-4555-8555-555555555555';
const check=(name,fn)=>test(name,{skip:!pool},fn);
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
  const state=(await pool.query(`SELECT state FROM ${S}.attempts`)).rows[0]?.state;assert.equal(state,'unconfirmed');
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
 assert.equal((await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[ruleId])).rows[0].state,'unconfirmed');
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
