import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {planHourlyProductBid} from './hourly-product-bid.mjs';
import {createNaverHourlyProductBid,createNaverHourlyProductBidWorker} from './naver-hourly-product-bid.mjs';

const scope={accountId:'123',campaignId:'cmp-demo',groupId:'grp-demo',productId:'nad-demo'};
const monday9=Date.parse('2026-11-30T00:00:00Z');
const hour=3600000;
const base={customerId:123,status:'ELIGIBLE',userLock:false};
const makePolicy=()=>({...scope,revision:1,minBid:50,maxBid:200,maxStep:30,maxDailyBudget:10000,
 times:Array.from({length:168},(_,i)=>i===9?100:i===10?150:null)});

async function fixture(t,{apply=false,uncertain=false}={}){
 let at=monday9,current=70;
 const journalDirectory=await mkdtemp(join(tmpdir(),'hourly-bid-test-'));
 t.after(()=>rm(journalDirectory,{recursive:true,force:true}));
 const calls=[];
 const state={
  campaign:{...base,nccCampaignId:scope.campaignId,campaignTp:'SHOPPING'},
  group:{...base,nccAdgroupId:scope.groupId,nccCampaignId:scope.campaignId,adgroupType:'SHOPPING',autobidStrategy:{isAutobidActive:false},useDailyBudget:true,dailyBudget:8000},
  product:{...base,nccAdId:scope.productId,nccAdgroupId:scope.groupId,type:'SHOPPING_PRODUCT_AD'},
  useGroupBid:false,allow:true,denyAtProductGet:false,crossBoundaryAtProductGet:false,ignorePut:false,
 };
 const product=()=>({...state.product,adAttr:{bidAmt:current,useGroupBidAmt:state.useGroupBid}});
 const fetcher=async(url,init)=>{
  assert.equal(url.origin,'https://api.searchad.naver.com');
  assert.equal(init.headers['X-Customer'],'123');
  const {pathname}=url;
  calls.push([init.method,pathname]);
  if(init.method==='PUT'){
   assert.equal(pathname,'/ncc/ads/nad-demo');assert.equal(url.searchParams.get('fields'),'adAttr');
   const body=JSON.parse(init.body);
   assert.deepEqual(Object.keys(body).sort(),['adAttr','nccAdId','type']);
   assert.equal(body.adAttr.useGroupBidAmt,false);
   if(!state.ignorePut)current=body.adAttr.bidAmt;
   if(uncertain)throw Error('socket closed');
   return Response.json(product());
  }
  if(pathname==='/ncc/campaigns')return Response.json([state.campaign]);
  if(pathname==='/ncc/adgroups')return Response.json([state.group]);
  if(pathname==='/ncc/ads')return Response.json([product()]);
  if(pathname==='/ncc/ads/nad-demo'){
   if(state.denyAtProductGet)state.allow=false;
   if(state.crossBoundaryAtProductGet)at+=hour;
   return Response.json(product());
  }
  throw Error('unexpected route');
 };
 const options={policy:makePolicy(),credentials:{apiKey:'test-only',secretKey:'test-only',customerId:'123'},
  journalDirectory,authorize:async context=>state.allow&&context.revision===state.revision,
  clock:()=>at,fetcher,enableApply:apply,exclusiveControl:apply};
 state.revision=1;
 return {options,state,calls,get current(){return current},
  create:()=>createNaverHourlyProductBid(options),at:value=>{at=value},writes:()=>calls.filter(x=>x[0]==='PUT').length,
  async records(){
   const [target]=await readdir(journalDirectory);
   const paths=(await readdir(join(journalDirectory,target))).filter(p=>p.endsWith('.result.json'));
   return Promise.all(paths.map(async p=>JSON.parse(await readFile(join(journalDirectory,target,p),'utf8'))));
  }};
}

test('selects distinct KST amounts and leaves unconfigured hours unchanged',()=>{
 const p=makePolicy();
 assert.equal(planHourlyProductBid(p,monday9).desiredBid,100);
 assert.equal(planHourlyProductBid(p,monday9+hour).desiredBid,150);
 assert.equal(planHourlyProductBid(p,monday9-hour).status,'off');
 assert.equal(planHourlyProductBid({...p,times:new Array(168)},monday9).status,'blocked');
 p.times[167]=190;
 assert.equal(planHourlyProductBid(p,monday9-10*hour).desiredBid,190);
});

test('default mode calculates two hourly amounts without any provider write',async t=>{
 const f=await fixture(t);const run=f.create();
 assert.deepEqual(await run(),{status:'shadow_only',currentBid:70,proposedBid:100,desiredBid:100});
 f.at(monday9+hour);
 assert.deepEqual(await run(),{status:'shadow_only',currentBid:70,proposedBid:100,desiredBid:150});
 f.at(monday9+2*hour);
 assert.equal((await run()).reason,'off_hour_hold_last_bid');
 assert.equal(f.writes(),0);assert.equal(f.current,70);
 assert.equal((await f.records()).length,2);
});

test('approved mock path applies just once per hour across invocations and restarts',async t=>{
 const f=await fixture(t,{apply:true});const run=f.create();
 const first=await Promise.all([run(),f.create()()]);
 assert.equal(first.filter(x=>x.status==='applied').length,1);
 assert.equal(f.writes(),1);assert.equal(f.current,100);
 f.options.policy.revision=2;f.state.revision=2;
 assert.equal((await f.create()()).reason,'slot_already_processed');
 f.at(monday9+hour);
 assert.deepEqual(await f.create()(),{status:'applied',currentBid:100,proposedBid:130,desiredBid:150});
 assert.equal(f.writes(),2);assert.equal((await f.records()).length,2);
});

test('account, eligibility, own-bid mode, provider automation and budget all fail closed',async t=>{
 for(const [reason,modify] of [
  ['target_mismatch',s=>{s.product.customerId=124}],
  ['target_not_eligible',s=>{s.campaign.userLock=true}],
  ['individual_bid_required',s=>{s.useGroupBid=true}],
  ['provider_automation_not_off',s=>{delete s.group.autobidStrategy}],
  ['daily_budget_unverified_or_over_limit',s=>{s.group.dailyBudget=10001}],
  ['daily_budget_unverified_or_over_limit',s=>{s.group.useDailyBudget=false}],
 ]){
  const f=await fixture(t,{apply:true});modify(f.state);
  assert.equal((await f.create()()).reason,reason);
  assert.equal(f.writes(),0);
 }
});

test('revocation or hour rollover during the provider pre-read prevents PUT',async t=>{
 for(const key of ['denyAtProductGet','crossBoundaryAtProductGet']){
  const f=await fixture(t,{apply:true});f.state[key]=true;
  assert.equal((await f.create()()).reason,'write_not_sent');
  assert.equal(f.writes(),0);
 }
});

test('lost response with matching amount and accepted response without change both halt later slots',async t=>{
 for(const uncertain of [true,false]){
  const f=await fixture(t,{apply:true,uncertain});
  f.state.ignorePut=!uncertain;
  assert.equal((await f.create()()).status,'needs_review');
  f.at(monday9+hour);
  assert.equal((await f.create()()).reason,'target_busy_or_requires_review');
  assert.equal(f.writes(),1);
  assert.equal((await f.records())[0].status,'needs_review');
 }
});

test('the clock worker reaches the mock API on two hourly boundaries and stops cleanly',async t=>{
 const f=await fixture(t,{apply:true});const results=[];
 let task,delay;const worker=createNaverHourlyProductBidWorker(f.options,{
  queue(fn,ms){task=fn;delay=ms;return fn},cancel(){task=null},
  onResult(result){results.push(result)}
 });
 const wake=async()=>{
  const prev=results.length;task();
  for(let i=0;i<100&&results.length===prev;i++)await new Promise(r=>setTimeout(r,2));
  assert.equal(results.length,prev+1);
 };
 assert.equal(task,undefined);assert.equal(f.writes(),0);
 assert.equal(worker.start(),true);assert.equal(delay,0);await wake();
 assert.equal(delay,hour);assert.equal(f.current,100);
 f.at(monday9+hour);await wake();assert.equal(f.current,130);
 worker.stop();assert.equal(task,null);assert.equal(f.writes(),2);
 assert.deepEqual(results.map(r=>r.status),['applied','applied']);
});
