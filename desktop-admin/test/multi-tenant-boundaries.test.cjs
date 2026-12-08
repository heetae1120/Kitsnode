'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createForegroundRankCollectionHost}=require('../foreground-rank-collection-host.cjs');
const {createOperationsSupervisor}=require('../operations-supervisor.cjs');
const actorId=randomUUID(),sessionId=randomUUID(),A=randomUUID(),B=randomUUID(),profileA=randomUUID(),profileB=randomUUID();
const at=time=>Date.parse('2026-12-04T'+time+'+09:00');
const session={actorId,sessionId,token:'SYNTHETIC_ONLY',expiresAtMs:Date.parse('2026-12-06T00:00:00+09:00')};
const window=(startMinute,endMinute)=>({day:4,startMinute,endMinute,pcRank:1,mobileRank:2,maxBid:1000});
function profile(connectionId){return {id:connectionId===A?profileA:profileB,revision:1,campaignId:'cmp-same',groupId:'grp-same',productId:'nad-same',name:'동일 설정명',selected:true,representativeKeyword:connectionId===A?'업체A':'업체B',device:'pc',searchSurface:'shopping',settings:{minBid:50,maxBid:1000,maxChange:50,dailyBudget:connectionId===A?10000:20000,windows:[connectionId===A?window(1080,1380):window(1140,1320)]},schedule:{mode:'dated',startDate:'2026-12-04',endDate:'2026-12-04',endAction:'bid_only'}};}
const ready=(connectionId,items)=>({status:'ready',actorId,sessionId,...(connectionId?{connectionId}:{}),items});
const accounts=()=>ready(null,[A,B].map(scopeId=>({scopeId,name:'동일 업체 표시명'})));

test('two companies keep independent KST start-inclusive/end-exclusive 18–23 and 19–22 windows',async()=>{
 for(const [time,expected] of [['17:59:59.999',[]],['18:00:00',[A]],['18:59:59.999',[A]],['19:00:00',[A,B]],['21:59:59.999',[A,B]],['22:00:00',[A]],['22:59:59.999',[A]],['23:00:00',[]],['24:00:00',[]]]){
  const owned=new WeakSet(),issued=[],published=[];
  const host=createForegroundRankCollectionHost({enabled:true,getSession:()=>session,subscribeSession:()=>()=>{},listAccounts:accounts,readProfiles:async({connectionId})=>ready(connectionId,[profile(connectionId)]),collector:{observe:async()=>{const value={observedAtMs:at(time),ads:[{adId:'nad-same'}]};owned.add(value);return value;},ownsSnapshot:x=>owned.has(x)},publisher:{issue:async({scope})=>{issued.push(scope.connectionId);return {ok:true,challenge:{connectionId:scope.connectionId}};},ingest:async({challenge})=>{published.push(challenge.connectionId);return {ok:true,status:'published'};}},now:()=>at(time),timers:{setTimer:()=>1,clearTimer(){}},maxTargets:10,intervalMs:15000});
  host.start();try{const result=await host.runNow();assert.deepEqual(issued,expected,time);assert.deepEqual(published,expected,time);assert.equal(result.publishedCount,expected.length,time);}finally{host.stop();}
 }
});

test('the actual timed bid decision also excludes 23:00 and the next weekday',async()=>{
 const {calculateTimedBidProposal}=await import('../../keyword-api/src/autobid-core-decision.mjs');
 const {automationRunningLabel}=await import('../renderer/automation-running-label.ts');
 const rule={productId:'nad-same',timezone:'Asia/Seoul',minBid:50,maxBid:1000,maxChange:50,windows:[window(1080,1380)]};
 for(const [time,active] of [['17:59:59.999',false],['18:00:00',true],['22:59:59.999',true],['23:00:00',false],['24:00:00',false]]){
  const nowMs=at(time),quote=(device,position)=>({ok:true,kind:'product',targetId:'nad-same',device,deviceEchoed:true,execution:'disabled',position,bid:300,fetchedAt:nowMs});
  const value=calculateTimedBidProposal({enabled:true,running:true,rule,nowMs,currentBid:200,pcEstimate:quote('PC',1),mobileEstimate:quote('MOBILE',2)});
  if(active){assert.equal(value.status,'proposed',time);assert.equal(value.proposedBid,250,time);}else{assert.equal(value.reason,'outside_schedule',time);assert.equal(value.proposedBid,null,time);}
  assert.equal(automationRunningLabel({running:true,inFlight:false,settings:rule},nowMs),active?'실행 중':'예약 대기',time);
 }
 assert.equal(automationRunningLabel({running:true,inFlight:false,settings:null},at('23:00:00')),'상태 확인 필요');
 assert.equal(automationRunningLabel({running:true,inFlight:false,settings:{...rule,windows:[]}},at('23:00:00')),'상태 확인 필요');
 assert.equal(automationRunningLabel({running:true,inFlight:true,settings:rule},at('23:00:00')),'처리 중');
 assert.equal(automationRunningLabel({running:false,inFlight:false,settings:rule},at('18:00:00')),'중지');
 assert.equal(automationRunningLabel({running:true,inFlight:false,settings:rule},NaN),'상태 확인 필요');
});

test('a native collection crossing 23:00 cannot publish expired-window evidence',async()=>{
 let time=at('22:59:59.999'),ingests=0;const owned=new WeakSet();
 const host=createForegroundRankCollectionHost({enabled:true,getSession:()=>session,subscribeSession:()=>()=>{},listAccounts:()=>ready(null,[{scopeId:A,name:'A'}]),readProfiles:async()=>ready(A,[profile(A)]),collector:{observe:async()=>{time=at('23:00:00');const value={observedAtMs:time,ads:[{adId:'nad-same'}]};owned.add(value);return value;},ownsSnapshot:x=>owned.has(x)},publisher:{issue:async()=>({ok:true,challenge:{}}),ingest:async()=>{ingests++;return {ok:true,status:'published'};}},now:()=>time,timers:{setTimer:()=>1,clearTimer(){}}});
 host.start();try{const value=await host.runNow();assert.equal(ingests,0);assert.equal(value.publishedCount,0);assert.ok(value.gaps.some(x=>x.reason==='profile_changed'));}finally{host.stop();}
});

test('same-named companies export separate settings, stop/budget state and alert histories',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-multi-company-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));let bRunning=true;const notifications=[];
 const portfolio=connectionId=>ready(connectionId,[{productId:'nad-same',name:'동일 상품명',campaignName:'동일 캠페인',groupName:'동일 그룹',currentBid:connectionId===A?200:700,providerStatus:'ELIGIBLE',state:{running:connectionId===B&&bRunning,inFlight:false,blockReason:connectionId===A?'daily_budget_reached':null,stopReason:connectionId===A?'daily_budget_reached':bRunning?null:'manual_stop',spendWon:connectionId===A?10000:300,dailyBudgetWon:connectionId===A?10000:20000,observedAtMs:at('19:00:00')},token:'DO_NOT_EXPORT'}]);
 const host=createOperationsSupervisor({enabled:true,getSession:()=>session,subscribeSession:()=>()=>{},listAccounts:accounts,readProfiles:async({connectionId})=>ready(connectionId,[profile(connectionId)]),readPortfolio:async({connectionId})=>({...portfolio(connectionId),unavailableProducts:[],coverage:'unverified',observedAtMs:at('19:00:00')}),reportRoot:root,now:()=>at('19:00:00'),timers:{setTimer:()=>1,clearTimer(){}},notify:value=>notifications.push(value)});t.after(()=>host.stop());host.start();assert.equal((await host.runNow()).state,'ready');
 const base=cid=>path.join(root,actorId,'업체-'+cid),read=async(cid,folder)=>JSON.parse(await fs.readFile(path.join(base(cid),folder,'2026-12-04.json'),'utf8'));
 let a=await read(A,'보고서'),b=await read(B,'보고서');assert.equal(a.connectionId,A);assert.equal(b.connectionId,B);assert.equal(a.profiles[0].representativeKeyword,'업체A');assert.equal(b.profiles[0].representativeKeyword,'업체B');assert.equal(a.products[0].execution.dailyBudgetWon,10000);assert.equal(b.products[0].execution.dailyBudgetWon,20000);assert.equal(a.products[0].execution.running,false);assert.equal(b.products[0].execution.running,true);assert.equal(a.alerts[0].code,'daily_budget_reached');assert.deepEqual(b.alerts,[]);assert.deepEqual(notifications.map(n=>n.connectionId),[A]);
 bRunning=false;await host.runNow();a=await read(A,'실행기록');b=await read(B,'실행기록');assert.equal(a.events.length,1,'B stop must not modify A history');assert.equal(b.events.length,2);assert.equal(b.events[1].products[0].execution.running,false);
 for(const cid of [A,B]){const settings=JSON.parse(await fs.readFile(path.join(base(cid),'설정','저장설정.json'),'utf8'));assert.equal(settings.items[0].settings.dailyBudget,cid===A?10000:20000);const bytes=await fs.readFile(path.join(base(cid),'보고서','2026-12-04.json'),'utf8');assert.doesNotMatch(bytes,/SYNTHETIC_ONLY|DO_NOT_EXPORT/);}
 assert.deepEqual((await fs.readdir(path.join(root,actorId))).sort(),['업체-'+A,'업체-'+B].sort());
});
