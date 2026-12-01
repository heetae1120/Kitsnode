import test,{beforeEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {assertIsolatedAutobidPool} from '../../tests/helpers/autobid-postgres-guard.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidPersistentServerRuntime} from './autobid-persistent-server-runtime.mjs';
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
async function fixture({role='MASTER',refresh=true,unknownWrite=false}={}) {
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
  const slot=Math.floor(Date.now()/600000)*600000;
  let hostTime=slot-1,bid=600,puts=0,gets=0,refreshes=0;
  const timers=new Map();let timerId=0;
  const quote=(device,position,value)=>({ok:true,kind:'product',targetId:'nad-1',device,deviceEchoed:true,execution:'disabled',position,bid:value,fetchedAt:hostTime});
  const dependencies={enabled:true,pool,trustedAdminActorId:actor.id,resolveActor:async()=>actor,
    getOperatorCredentials:async()=>({apiKey:'central-operator-fixture',secretKey:'central-secret-fixture',principalCustomerId:'999'}),
    fetcher:async(url,init)=>{
      if(url.pathname==='/ad-accounts'){
        assert.equal(init.method,'GET');assert.equal(init.headers['X-Customer'],'999');
        return Response.json({content:[{adAccountNo:456,roleName:role,adAccount:{masterCustomerId:123}}],last:true});
      }
      assert.equal(url.pathname,'/ncc/ads/nad-1');assert.equal(init.headers['X-Customer'],'123');assert.equal(init.headers['X-API-KEY'],'central-operator-fixture');
      if(init.method==='PUT'){
        const {rows:[a]}=await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[ruleId]);assert.equal(a.state,'consumed');
        puts++;bid=JSON.parse(init.body).adAttr.bidAmt;
        if(unknownWrite)throw Error('synthetic timeout after accepting request');
      }else{gets++;assert.equal(init.method,'GET');}
      return Response.json({customerId:'123',nccAdId:'nad-1',nccAdgroupId:'grp-1',type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:bid,useGroupBidAmt:false}});
    },
    read:async()=>({customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',groupCampaignId:'cmp-1',productGroupId:'grp-1',productType:'SHOPPING_PRODUCT_AD',campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid,observedAt:hostTime}),
    estimate:async()=>({pc:quote('PC',1,800),mobile:quote('MOBILE',2,700)}),verifyEstimateBasis:async()=>true,verifyFinalBidLimit:async()=>true,
    refreshTargetProofs:async()=>{refreshes++;return refresh?refreshProof():{ok:false};},
    now:()=>hostTime,setTimer:fn=>{const id=++timerId;timers.set(id,fn);return id;},clearTimer:id=>timers.delete(id),maxLatenessMs:599999,
  };
  const fire=()=>{hostTime=Date.now();const [id,fn]=timers.entries().next().value;timers.delete(id);fn();};
  return {dependencies,store,fire,slot,get puts(){return puts;},get gets(){return gets;},get refreshes(){return refreshes;},get bid(){return bid;}};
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

test('persistent runtime default disabled creates no timers, pool or provider work',async()=>{
  const runtime=createAutobidPersistentServerRuntime({pool:{connect(){throw Error('unexpected');}}});
  assert.equal(runtime.start(),false);assert.equal(runtime.status(),'disabled');await runtime.stop();
});

check('timer to real PG intent to existing signed provider adapter finishes one bounded update',async()=>{
  const f=await fixture(),runtime=createAutobidPersistentServerRuntime(f.dependencies);
  runtime.start();f.fire();await waitTicks();await runtime.stop();
  assert.equal(f.puts,1);assert.equal(f.gets,2);assert.equal(f.refreshes,1);assert.equal(f.bid,700);
  const {rows:[a]}=await pool.query(`SELECT state FROM ${S}.attempts WHERE rule_id=$1`,[ruleId]);assert.equal(a.state,'applied');
  const {rows:[r]}=await pool.query(`SELECT confirmed_bid FROM ${S}.rules WHERE id=$1`,[ruleId]);assert.equal(r.confirmed_bid,700);
});

check('disabled execution retains authenticated persistent stop without creating a timer',async()=>{
  const f=await fixture(),runtime=createAutobidPersistentServerRuntime({...f.dependencies,enabled:false,setTimer:()=>{throw Error('unexpected');}});
  assert.equal(runtime.start(),false);assert.equal(runtime.status(),'disabled');
  const stopped=await runtime.stopRule({ruleId,actorId:actor.id,operationId:randomUUID()});
  assert.equal(stopped.status,'stopped');assert.equal(f.puts,0);
  assert.equal((await pool.query(`SELECT running FROM ${S}.rules`)).rows[0].running,false);
  await runtime.stop();
});

check('two concurrent persistent runtimes cannot perform a second provider PUT',async()=>{
  const f=await fixture(),g=await createSecondTimers(f.dependencies);
  const a=createAutobidPersistentServerRuntime(f.dependencies),b=createAutobidPersistentServerRuntime(g.dependencies);
  a.start();b.start();f.fire();g.fire();await waitTicks(2);await Promise.all([a.stop(),b.stop()]);
  assert.equal(f.puts,1);assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.attempts`)).rows[0].count),1);
});
function createSecondTimers(dependencies) {
  let pending;const timers={...dependencies,setTimer:fn=>{pending=fn;return 1;},clearTimer:()=>{pending=null;}};
  return {dependencies:timers,fire:()=>{const fn=pending;pending=null;fn();}};
}

check('failed pre-tick target refresh prevents discovery and bid transmission',async()=>{
  const f=await fixture({refresh:false}),runtime=createAutobidPersistentServerRuntime(f.dependencies);
  runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,0);
  assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.attempts`)).rows[0].count),0);
  const {rows:[tick]}=await pool.query(`SELECT event FROM ${S}.observations WHERE event->>'event'='host_tick'`);assert.equal(tick.event.reason,'discovery_unavailable');
});

check('refresh acknowledgement cannot substitute for a proof from the scheduled slot',async()=>{
  const f=await fixture();
  await pool.query('UPDATE kitsnode_autobid_admin.product_targets SET verified_at=to_timestamp($1/1000.0)',[f.slot-1]);
  const runtime=createAutobidPersistentServerRuntime({...f.dependencies,refreshTargetProofs:async()=>({ok:true})});
  runtime.start();f.fire();await waitTicks();await runtime.stop();
  assert.equal(f.puts,0);assert.equal(Number((await pool.query(`SELECT count(*) FROM ${S}.attempts`)).rows[0].count),0);
});

check('provider READ_ONLY mapping is denied after durable intent without PUT',async()=>{
  const f=await fixture({role:'READ_ONLY'}),runtime=createAutobidPersistentServerRuntime(f.dependencies);
  runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,0);
  assert.equal((await pool.query(`SELECT state FROM ${S}.attempts`)).rows[0].state,'unconfirmed');
});

check('lost provider acknowledgement quarantines the persistent target across runtime recreation',async()=>{
  const f=await fixture({unknownWrite:true}),runtime=createAutobidPersistentServerRuntime(f.dependencies);
  runtime.start();f.fire();await waitTicks();await runtime.stop();assert.equal(f.puts,1);
  assert.equal((await pool.query(`SELECT state FROM ${S}.attempts`)).rows[0].state,'unconfirmed');
  assert.equal((await pool.query(`SELECT running FROM ${S}.rules`)).rows[0].running,false);
  let restartTime=f.slot-1,restartWake;
  const next=createAutobidPersistentServerRuntime({...f.dependencies,now:()=>restartTime,setTimer:fn=>{restartWake=fn;return 1;},clearTimer:()=>{restartWake=null;}});
  next.start();restartTime=Date.now();restartWake();await waitTicks(2);await next.stop();assert.equal(f.puts,1);
});
