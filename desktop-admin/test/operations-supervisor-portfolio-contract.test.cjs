'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {installPortfolioBridge}=require('../portfolio-bridge.cjs');
const {createOperationsSupervisor}=require('../operations-supervisor.cjs');
const settings={minBid:50,maxBid:5000,maxChange:100,dailyBudget:10000,windows:Array.from({length:7},(_,day)=>({day,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:5000}))};
async function fixture(t,{timeoutMs=1000,observationDelayMs=0,targetCount=4,statusDelayMs=0,failStatus=null,failedObservations=new Set(),inheritGroup=false}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-supervisor-exact-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const session={actorId:randomUUID(),sessionId:randomUUID(),token:'SYNTHETIC_TOKEN_ONLY',expiresAtMs:Date.now()+3600000},connectionId=randomUUID(),frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false},event={sender:webContents,senderFrame:frame},calls=[];
 const bound=()=>({status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId}),metrics={active:0,peak:0,aborted:0,statusActive:0,statusPeak:0,statusAborted:0},targets=Array.from({length:targetCount},(_,i)=>i+1);
 const wait=(ms,signal,field)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);const abort=()=>{metrics[field]++;clearTimeout(timer);reject(Error('fixture_cancelled'));};signal.addEventListener('abort',abort,{once:true});});
 const transport=async(url,init)=>{
  const b=JSON.parse(init.body);calls.push({path:new URL(url).pathname,...b});
  if(url.endsWith('/autobid-product-drafts'))return Response.json({ok:true,items:targets.map(n=>({productId:'nad-'+n,campaignId:'cmp-'+n,groupId:'grp-'+n,settings}))});
  if(url.endsWith('/catalog'))throw Error('Report must never invoke group catalogs or proof writes');
  if(url.endsWith('/autobid-product-observation')){
   assert.deepEqual(Object.keys(b).sort(),['connectionId','productId']);metrics.active++;metrics.peak=Math.max(metrics.peak,metrics.active);
   try{if(observationDelayMs)await wait(observationDelayMs,init.signal,'aborted');if(failedObservations.has(b.productId))return Response.json({ok:false,reason:'provider_unavailable'},{status:503});const n=Number(b.productId.split('-').at(-1)),bid=500+n*100;
    return Response.json({ok:true,connectionId,campaignId:'cmp-'+n,groupId:'grp-'+n,productId:b.productId,observedAtMs:Date.now(),campaignName:'캠페인'+n,campaignStatus:'ELIGIBLE',campaignStatusReason:'ELIGIBLE',groupName:'그룹'+n,groupStatus:'ELIGIBLE',groupStatusReason:'ELIGIBLE',productName:n===1?'QP1000C':'QPD330',productStatus:'ELIGIBLE',productStatusReason:'ELIGIBLE',useGroupBid:inheritGroup,individualBid:inheritGroup?null:bid,groupBid:inheritGroup?950:null,effectiveBid:inheritGroup?950:bid});
   }finally{metrics.active--;}
  }
  if(url.endsWith('/execution-control')){
   metrics.statusActive++;metrics.statusPeak=Math.max(metrics.statusPeak,metrics.statusActive);
   try{if(statusDelayMs)await wait(statusDelayMs,init.signal,'statusAborted');if(b.productId===failStatus)return Response.json({ok:false},{status:503});return Response.json({ok:true,state:{ruleId:null,ruleVersion:null,controlVersion:null,running:false,stopReason:null,startAllowed:false,blockReason:'not_configured',settingsFingerprint:null,date:new Date(Date.now()+32400000).toISOString().slice(0,10),spendWon:null,observedAtMs:null,dailyBudgetWon:null,inFlight:false,settings:null}});}finally{metrics.statusActive--;}
  }
  throw Error('Unexpected fixture read');
 };
 const portfolio=installPortfolioBridge({enabled:true,ipcMain:{handle(){},removeHandler(){}},webContents,getSession:()=>session,subscribeSession:()=>()=>{},transport,serverOrigin:'https://api.example.invalid',requestOrigin:'https://admin.example.invalid',timeoutMs});t.after(()=>portfolio());
 const host=createOperationsSupervisor({enabled:true,getSession:()=>session,subscribeSession:()=>()=>{},listAccounts:async()=>({...bound(),items:[{scopeId:connectionId,name:'테스트 업체'}]}),readProfiles:async()=>({...bound(),items:[{id:randomUUID(),campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',revision:2,name:'QP1000C PC 1위 · 매일 18~23시',selected:true,representativeKeyword:'리큐엠보조배터리',searchSurface:'shopping',device:'pc',settings,schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}}]}),readPortfolio:input=>portfolio.read(event,input),reportRoot:root});t.after(()=>host.stop());
 return {root,host,calls,metrics,failedObservations,report:()=>path.join(root,session.actorId,'업체-'+connectionId,'보고서',new Date(Date.now()+32400000).toISOString().slice(0,10)+'.json')};
}
test('report reads four fresh exact ad bids without group catalogs or verification-proof writes',async t=>{
 const f=await fixture(t);f.host.start();assert.equal((await f.host.runNow()).state,'ready');const report=JSON.parse(await fs.readFile(f.report(),'utf8'));assert.equal(report.profiles[0].revision,2);assert.equal(report.profiles[0].settings.windows.length,7);assert.deepEqual(report.products.map(p=>p.currentBid),[600,700,800,900]);assert.ok(report.products.every(p=>p.advertising.state==='ON_AIR'));assert.equal(f.calls.filter(x=>x.path.endsWith('/autobid-product-observation')).length,4);assert.equal(f.calls.some(x=>x.path.endsWith('/catalog')),false);assert.deepEqual(f.host.status().diagnostics,[]);assert.doesNotMatch(JSON.stringify(report),/SYNTHETIC_TOKEN_ONLY/);
});
test('three exact observation lanes finish four reads inside the former serial latency bound',async t=>{
 const f=await fixture(t,{timeoutMs:170,observationDelayMs:50});f.host.start();assert.equal((await f.host.runNow()).state,'ready');assert.equal(f.metrics.peak,3);assert.equal(f.metrics.active,0);assert.equal(f.metrics.aborted,0);assert.equal(JSON.parse(await fs.readFile(f.report(),'utf8')).products.length,4);
});
test('whole deadline cancels three pending exact reads without starting a fourth or writing late reports',async t=>{
 const f=await fixture(t,{timeoutMs:45,observationDelayMs:120});f.host.start();assert.equal((await f.host.runNow()).state,'attention');assert.equal(f.host.status().diagnostics[0].reason,'portfolio_timeout');assert.equal(f.metrics.peak,3);assert.equal(f.metrics.aborted,3);assert.equal(f.calls.filter(x=>x.path.endsWith('/autobid-product-observation')).length,3);await assert.rejects(fs.stat(f.report()),{code:'ENOENT'});await new Promise(resolve=>setTimeout(resolve,140));await assert.rejects(fs.stat(f.report()),{code:'ENOENT'});
});
test('failed exact observation remains null while other current bids and execution states are preserved',async t=>{
 const f=await fixture(t,{failedObservations:new Set(['nad-1'])});f.host.start();assert.equal((await f.host.runNow()).state,'ready');const report=JSON.parse(await fs.readFile(f.report(),'utf8'));assert.deepEqual(report.products.map(p=>p.currentBid),[null,700,800,900]);assert.equal(report.products[0].advertising.state,'CHECK_REQUIRED');assert.ok(report.products.every(p=>p.execution!==null));assert.ok(report.alerts.some(a=>a.productId==='nad-1'&&a.code==='status_unavailable'));
});
test('a later failed observation cannot reuse a previous successful current bid',async t=>{
 const f=await fixture(t);f.host.start();await f.host.runNow();assert.equal(JSON.parse(await fs.readFile(f.report(),'utf8')).products[0].currentBid,600);f.failedObservations.add('nad-1');await f.host.runNow();const report=JSON.parse(await fs.readFile(f.report(),'utf8'));assert.equal(report.products[0].currentBid,null);assert.notEqual(report.products[0].currentBid,0);
});
test('inherited group bids are reported as the fresh effective amount',async t=>{
 const f=await fixture(t,{inheritGroup:true});f.host.start();await f.host.runNow();assert.deepEqual(JSON.parse(await fs.readFile(f.report(),'utf8')).products.map(p=>p.currentBid),[950,950,950,950]);
});
test('four status reads retain independent three-wide lanes without aborting one another',async t=>{
 const f=await fixture(t,{timeoutMs:170,statusDelayMs:50});f.host.start();assert.equal((await f.host.runNow()).state,'ready');assert.equal(f.metrics.statusPeak,3);assert.equal(f.metrics.statusAborted,0);assert.ok(JSON.parse(await fs.readFile(f.report(),'utf8')).products.every(p=>p.execution!==null));
});
test('whole deadline cancels three pending status reads without starting a fourth',async t=>{
 const f=await fixture(t,{timeoutMs:60,statusDelayMs:150});f.host.start();assert.equal((await f.host.runNow()).state,'attention');assert.equal(f.host.status().diagnostics[0].reason,'portfolio_timeout');assert.equal(f.metrics.statusPeak,3);assert.equal(f.metrics.statusAborted,3);assert.equal(f.calls.filter(x=>x.path.endsWith('/execution-control')).length,3);await assert.rejects(fs.stat(f.report()),{code:'ENOENT'});
});
test('one failed status does not erase independent observed bids or other execution states',async t=>{
 const f=await fixture(t,{failStatus:'nad-2',statusDelayMs:5});f.host.start();assert.equal((await f.host.runNow()).state,'ready');const report=JSON.parse(await fs.readFile(f.report(),'utf8'));assert.equal(report.products.find(p=>p.productId==='nad-2').execution,null);assert.ok(report.products.filter(p=>p.productId!=='nad-2').every(p=>p.execution!==null));assert.deepEqual(report.products.map(p=>p.currentBid),[600,700,800,900]);assert.equal(f.metrics.statusAborted,0);
});
