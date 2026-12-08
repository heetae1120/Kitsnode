'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {installPortfolioBridge}=require('../portfolio-bridge.cjs');
const actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333';
const settings={minBid:100,maxBid:500,maxChange:50,dailyBudget:10000,windows:[{day:0,startMinute:0,endMinute:1440,pcRank:2,mobileRank:3,maxBid:500}]};
function fixture(extra={}){
 const handlers=new Map(),listeners=new Set(),frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false},event={sender:webContents,senderFrame:frame},calls=[];
 let session={actorId,sessionId,token:'SYNTHETIC_ONLY',expiresAtMs:Date.now()+3600000};
 const transport=async(url,init)=>{
  const b=JSON.parse(init.body);calls.push(b);assert.equal(b.connectionId,connectionId);
  if(url.endsWith('autobid-product-drafts')&&b.action==='list')return Response.json({ok:true,items:['nad-one','nad-two'].map(productId=>({productId,campaignId:'cmp-one',groupId:'grp-one',settings}))});
  if(url.endsWith('/api/autobid-product-observation')){
   const states=extra.providerStatuses||{};
   return Response.json({ok:true,connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:b.productId,observedAtMs:Date.now(),campaignName:'campaign',campaignStatus:states.campaign?.status??'ELIGIBLE',campaignStatusReason:states.campaign?.statusReason??'ELIGIBLE',groupName:'group',groupStatus:states.group?.status??'ELIGIBLE',groupStatusReason:states.group?.statusReason??'ELIGIBLE',productName:b.productId,productStatus:states.ad?.status??'ELIGIBLE',productStatusReason:states.ad?.statusReason??'ELIGIBLE',useGroupBid:false,individualBid:200,groupBid:null,effectiveBid:200});
  }
  if(url.endsWith('autobid-product-drafts'))return Response.json({ok:true,mode:'draft_only',execution:'disabled',budgetEnforced:false,generation:actorId,revision:1,settings});
  if(url.endsWith('/execution-control'))return Response.json({ok:true,state:{ruleId:null,ruleVersion:null,controlVersion:null,running:false,stopReason:null,startAllowed:false,blockReason:'not_configured',settingsFingerprint:null,date:new Date(Date.now()+32400000).toISOString().slice(0,10),spendWon:null,observedAtMs:null,dailyBudgetWon:null,inFlight:false,settings:null}});
  throw Error('unexpected endpoint');
 };
 const dispose=installPortfolioBridge({enabled:true,ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents,getSession:()=>session,subscribeSession:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},transport,serverOrigin:'https://api.example.invalid',requestOrigin:'https://admin.example.invalid',...extra});
  return {handlers,event,calls,dispose,listenerCount:()=>listeners.size,invalidate(){for(const fn of listeners)fn();},replaceSession(){session={...session,sessionId:connectionId};},list:()=>handlers.get('portfolio:list')(event,{connectionId})};
}
test('portfolio lists all registered products and exposes only read IPC; no save, approve or start calls',async()=>{
 const f=fixture();assert.deepEqual([...f.handlers.keys()],['portfolio:list']);
 const result=await f.list();assert.equal(result.status,'ready');assert.equal(result.connectionId,connectionId);assert.deepEqual(result.items.map(x=>x.productId),['nad-one','nad-two']);assert.equal(result.items[0].currentBid,200);assert.equal(result.items[0].draft.windows[0].pcRank,2);assert.equal(f.calls.filter(x=>x.action==='products').length,0);assert.equal(f.calls.filter(x=>x.action===undefined).length,2);assert.equal(f.calls.filter(x=>x.action==='read').length,0);assert.ok(f.calls.every(x=>['list','status',undefined].includes(x.action)));assert.equal(JSON.stringify(result).includes('SYNTHETIC_ONLY'),false);f.dispose();assert.equal(f.handlers.size,0);
});
test('invalid sender, input escalation and session replacement cannot expose portfolio data',async()=>{
 const f=fixture();const handler=f.handlers.get('portfolio:list');
 assert.deepEqual(await handler({...f.event,sender:{}},{connectionId}),{status:'unavailable'});
 assert.deepEqual(await handler(f.event,{connectionId,actorId}),{status:'unavailable'});
 assert.deepEqual(await handler(f.event,{connectionId:'other-account'}),{status:'unavailable'});assert.equal(f.calls.length,0);f.dispose();
 let release,entered;const started=new Promise(r=>entered=r),held=new Promise(r=>release=r);
 const g=fixture({transport:async()=>{entered();await held;return Response.json({ok:true,items:[],complete:'unknown'});}});
 const result=g.list();await started;g.replaceSession();g.invalidate();release();assert.deepEqual(await result,{status:'unavailable'});g.dispose();
});

test('a provider or transport that never settles returns a timeout instead of an endless loading request',async()=>{
 const f=fixture({timeoutMs:25,transport:async()=>new Promise(()=>{})});
 assert.deepEqual(await f.list(),{status:'unavailable',reason:'timeout'});f.dispose();
});

test('ON AIR requires eligible campaign and group; eligible ad cannot mask an ended campaign',async()=>{
 const ended=fixture({providerStatuses:{campaign:{status:'PAUSED',statusReason:'CAMPAIGN_ENDED'},group:{status:'ELIGIBLE',statusReason:'ELIGIBLE'},ad:{status:'ELIGIBLE',statusReason:'ELIGIBLE'}}});
 const blocked=await ended.list();assert.equal(blocked.status,'ready');assert.equal(blocked.items[0].advertising.state,'OFF_AIR');assert.equal(blocked.items[0].advertising.reason,'CAMPAIGN_ENDED');ended.dispose();
 const eligible=fixture({providerStatuses:{campaign:{status:'ELIGIBLE',statusReason:'ELIGIBLE'},group:{status:'ELIGIBLE',statusReason:'ELIGIBLE'},ad:{status:'ELIGIBLE',statusReason:'ELIGIBLE'}}});
 const visible=await eligible.list();assert.equal(visible.items[0].advertising.state,'ON_AIR');assert.equal(visible.items[0].advertising.reason,'ELIGIBLE');eligible.dispose();
});

function heldCatalogFixture(){
 let held=true,started=0,aborted=0,ready;const entered=new Promise(resolve=>{ready=resolve;});
 const transport=async(url,init)=>{const b=JSON.parse(init.body);
  if(url.endsWith('/autobid-product-drafts'))return Response.json({ok:true,items:['nad-one','nad-two','nad-three'].map(productId=>({productId,campaignId:'cmp-one',groupId:'grp-one',settings}))});
  if(url.endsWith('/api/autobid-product-observation')){
   if(held){started++;if(started===3)ready();await new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>{aborted++;reject(Error('fixture_cancelled'));},{once:true}));}
   return Response.json({ok:true,connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:b.productId,observedAtMs:Date.now(),campaignName:'campaign',campaignStatus:'ELIGIBLE',campaignStatusReason:'ELIGIBLE',groupName:'group',groupStatus:'ELIGIBLE',groupStatusReason:'ELIGIBLE',productName:b.productId,productStatus:'ELIGIBLE',productStatusReason:'ELIGIBLE',useGroupBid:false,individualBid:200,groupBid:null,effectiveBid:200});
  }
  return Response.json({ok:true,state:{ruleId:null,ruleVersion:null,controlVersion:null,running:false,stopReason:null,startAllowed:false,blockReason:'not_configured',settingsFingerprint:null,date:new Date(Date.now()+32400000).toISOString().slice(0,10),spendWon:null,observedAtMs:null,dailyBudgetWon:null,inFlight:false,settings:null}});
 };
 return {...fixture({transport}),entered,releaseFuture:()=>{held=false;},get aborted(){return aborted;}};
}
test('each registered ad is observed once without group catalog reads and temporary lane subscriptions are removed',async()=>{
 const f=fixture(),before=f.listenerCount();try{const result=await f.list();assert.equal(result.status,'ready');for(const id of ['nad-one','nad-two'])assert.equal(f.calls.filter(x=>x.action===undefined&&x.productId===id).length,1,id);assert.equal(f.calls.some(x=>['campaigns','groups','products'].includes(x.action)),false);assert.equal(f.listenerCount(),before);}finally{f.dispose();}assert.equal(f.listenerCount(),0);
});
test('session change aborts all three exact observation lanes and rejects their stale result',async()=>{
 const f=heldCatalogFixture();try{const pending=f.list();await f.entered;f.replaceSession();f.invalidate();assert.deepEqual(await pending,{status:'unavailable'});assert.equal(f.aborted,3);assert.equal(f.listenerCount(),2);}finally{f.dispose();}
});
test('a newer portfolio request cancels old lanes and independently completes without public IPC additions',async()=>{
 const f=heldCatalogFixture();try{const older=f.list();await f.entered;f.releaseFuture();const newer=f.list();assert.deepEqual(await older,{status:'unavailable'});assert.equal((await newer).status,'ready');assert.equal(f.aborted,3);assert.deepEqual([...f.handlers.keys()],['portfolio:list']);assert.equal(f.listenerCount(),2);}finally{f.dispose();}
});
