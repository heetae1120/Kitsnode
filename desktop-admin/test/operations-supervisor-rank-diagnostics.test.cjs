'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createOperationsSupervisor}=require('../operations-supervisor.cjs');
const {createExposureObservationLedger}=require('../exposure-observation-ledger.cjs');
const NOW=Date.parse('2026-12-04T10:20:00Z');
async function fixture(t,callback){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'kits-rank-report-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const actorId=randomUUID(),sessionId=randomUUID(),A=randomUUID(),B=randomUUID(),profileId=randomUUID(),operationId=randomUUID(),session={actorId,sessionId,token:'synthetic.session',expiresAtMs:NOW+3600000};let time=NOW,raw;const timers=new Map();let sequence=0;
 const ready=(connectionId,items)=>({status:'ready',actorId,sessionId,...(connectionId?{connectionId}:{}),items});
 const settings={minBid:50,maxBid:1000,maxChange:50,dailyBudget:10000,windows:[{day:4,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:2,maxBid:1000}]};
 const profile={id:profileId,revision:1,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',name:'保存한 설정',selected:true,representativeKeyword:'합성 대표',searchSurface:'shopping',device:'pc',settings,schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'}};
 const state={ruleId:randomUUID(),ruleVersion:1,controlVersion:1,running:true,stopReason:null,startAllowed:false,blockReason:'already_running',settingsFingerprint:'a'.repeat(64),date:'2026-12-04',spendWon:350,observedAtMs:NOW,dailyBudgetWon:10000,inFlight:false,settings:{minBid:50,maxBid:1000,maxChange:50,singleWriterAgreement:true,windows:settings.windows}};
 const ledger=createExposureObservationLedger({enabled:true,ownsSnapshot:()=>false,getSession:()=>session,subscribeSession:()=>()=>{},now:()=>time});t.after(()=>ledger.dispose());
 assert.equal(ledger.start({session,input:{connectionId:A,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId,expectedProfileRevision:1,operationId},response:{status:'ready',actorId,sessionId,connectionId:A,productId:'nad-one',profileId,profileRevision:1,state,automationState:'awaiting_observations',advertisingChanged:false}}).ok,true);
 const host=createOperationsSupervisor({enabled:true,getSession:()=>session,subscribeSession:()=>()=>{},listAccounts:async()=>ready(null,[{scopeId:A,name:'업체 A'},{scopeId:B,name:'업체 B'}]),readProfiles:async({connectionId})=>ready(connectionId,[profile]),readPortfolio:async({connectionId})=>({...ready(connectionId,[{productId:'nad-one',name:'기존 상품',campaignName:'기존 캠페인',groupName:'기존 그룹',currentBid:200,providerStatus:'ELIGIBLE',state}]),unavailableProducts:[]}),readExposureRecords:value=>ledger.snapshotForCompany(value),readRankCollectionStatus:callback?()=>callback({A,B,NOW}):()=>raw,reportRoot:root,now:()=>time,timers:{setTimer(fn,delay){const id=++sequence;timers.set(id,delay===1000?setTimeout(fn,5):null);return id;},clearTimer(id){const timer=timers.get(id);if(timer)clearTimeout(timer);timers.delete(id);}}});t.after(()=>host.stop());host.start();
 const read=async(connectionId,folder='보고서',extension='json')=>{const value=await fs.readFile(path.join(root,actorId,'업체-'+connectionId,folder,'2026-12-04.'+extension),'utf8');return extension==='json'?JSON.parse(value):value;};
 return {host,A,B,operationId,read,setRaw:value=>raw=value,clock:value=>time=value};
}

test('company reports keep only their own enum counts and preserve existing bid/exposure data',async t=>{
 const f=await fixture(t);f.setRaw({state:'attention',lastRunAtMs:NOW-1000,eligibleCount:9999,publishedCount:9999,coverage:'current_batch',keyword:'DO_NOT_EXPORT',url:'https://PRIVATE.invalid',gaps:[{connectionId:f.A,profileId:'DO_NOT_EXPORT',reason:'access_restricted',capture:'DO_NOT_EXPORT'},{connectionId:f.A,reason:'access_restricted'},{connectionId:null,reason:'navigation_blocked'},{connectionId:f.A,reason:'PRIVATE_TOKEN=https://PRIVATE.invalid'}]});
 assert.equal((await f.host.runNow()).state,'ready');const a=await f.read(f.A),b=await f.read(f.B);
 assert.deepEqual(a.rankCollection,{scope:'connection_gaps_only',status:'gap_snapshot',cycleFinishedAtMs:NOW-1000,issues:[{code:'access_restricted',count:2},{code:'source_unavailable',count:1}]});assert.deepEqual(b.rankCollection,{scope:'connection_gaps_only',status:'gap_snapshot',cycleFinishedAtMs:NOW-1000,issues:[]});
 for(const report of [a,b]){assert.equal(report.coverage,'unverified');assert.equal(report.products[0].currentBid,200);assert.equal(report.products[0].execution.spendWon,350);assert.equal(report.products[0].execution.running,true);assert.equal(report.firstExposureObservedAtMs,null);assert.doesNotMatch(JSON.stringify(report),/DO_NOT_EXPORT|PRIVATE|eligibleCount|publishedCount|rawcapture/);}
 assert.equal(a.exposureObservations[0].episodeId,f.operationId);assert.equal(a.exposureObservations[0].actualFirstImpressionAtMs,null);assert.deepEqual(b.exposureObservations,[]);
 const amd=await f.read(f.A,'보고서','md'),bmd=await f.read(f.B,'보고서','md');assert.match(amd,/검색 접근 제한 \| access_restricted \| 2/);assert.match(amd,/자동입찰 ON 확인 후 첫 광고 노출 관측 기록/);assert.doesNotMatch(bmd,/access_restricted|navigation_blocked|PRIVATE/);assert.match(bmd,/공백 없음은 수집·노출 성공이나 전체 대상 확인을 의미하지 않습니다/);
});

test('gap transitions are retained in company history while cycle timestamp alone creates no event',async t=>{
 const f=await fixture(t);const raw=code=>({state:'attention',lastRunAtMs:NOW,gaps:[{connectionId:f.A,reason:code},{connectionId:f.A,reason:'navigation_blocked'}]});f.setRaw(raw('access_restricted'));await f.host.runNow();f.clock(NOW+30000);const reordered=raw('access_restricted');reordered.gaps.reverse();f.setRaw({...reordered,lastRunAtMs:NOW+30000});await f.host.runNow();assert.equal((await f.read(f.A,'실행기록')).events.length,1,'code order and cycle time alone must not append history');
 f.setRaw({...raw('access_restricted_cooldown'),lastRunAtMs:NOW+30000});await f.host.runNow();const a=await f.read(f.A,'실행기록'),b=await f.read(f.B,'실행기록');assert.equal(a.events.length,2);assert.equal(a.events[0].rankCollection.issues[0].code,'access_restricted');assert.equal(a.events[1].rankCollection.issues[0].code,'access_restricted_cooldown');assert.equal(b.events.length,1);assert.match(await f.read(f.A,'보고서','md'),/검색 접근 제한으로 재시도 대기 \| access_restricted_cooldown/);
});

test('throwing, stale, future, missing or malformed diagnostics leave valid company reports intact',async t=>{
 let response;const f=await fixture(t,()=>{if(response instanceof Error)throw response;return response;});
 for(response of [new Error('PRIVATE'),null,{state:'attention',lastRunAtMs:NOW-120001,gaps:[]},{state:'ready',lastRunAtMs:NOW+1,gaps:[]},{state:'waiting',lastRunAtMs:NOW,gaps:[]},{state:'ready',lastRunAtMs:NOW,gaps:[null]},{state:'ready',lastRunAtMs:NOW,gaps:[{connectionId:'PRIVATE',reason:'access_restricted'}]}]){
  assert.equal((await f.host.runNow()).state,'ready');const report=await f.read(f.A);assert.deepEqual(report.rankCollection,{scope:'connection_gaps_only',status:'unverified',cycleFinishedAtMs:null,issues:[]});assert.equal(report.products[0].currentBid,200);assert.equal(report.exposureObservations[0].episodeId,f.operationId);assert.match(await f.read(f.A,'보고서','md'),/순위 수집 공백 진단: 미확인/);assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
 }
});

test('a stalled optional callback times out without cancelling the report or stopping the supervisor',async t=>{
 const f=await fixture(t,()=>new Promise(()=>{}));assert.equal((await f.host.runNow()).state,'ready');assert.equal((await f.read(f.A)).rankCollection.status,'unverified');assert.equal((await f.read(f.B)).rankCollection.status,'unverified');assert.equal(f.host.status().state,'ready');
});
