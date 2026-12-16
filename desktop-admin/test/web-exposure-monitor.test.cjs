'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {createWebExposureMonitor,monitorRun}=require('../web-exposure-monitor.cjs');
function fixture({count=2,queries=3}={}){
 let at=Date.parse('2026-12-16T01:00:00+09:00'),listener,session={actorId:randomUUID(),sessionId:randomUUID(),token:'fixture',expiresAtMs:at+3600000};
 const connections=Array.from({length:count},()=>randomUUID());
 const profiles=connections.map((_,i)=>({id:randomUUID(),revision:1,selected:true,campaignId:'cmp-'+i,groupId:'grp-'+i,productId:'nad-'+i,
  representativeKeyword:'메인 키워드',device:'pc',searchSurface:'shopping',settings:{windows:[{day:2,startMinute:0,endMinute:1440}]},schedule:{mode:'dated',startDate:'2026-12-16',endDate:'2026-12-16',endAction:'stop_ad'}}));
 const owned=new WeakSet(),captures=[],observations=[];let ads=profiles.map((p,i)=>({adId:p.productId,rank:i+1})),failure=null,running=true;
 const bound=c=>({status:'ready',actorId:session.actorId,sessionId:session.sessionId,connectionId:c});
 const options={enabled:true,getSession:()=>session,subscribeSession:fn=>{listener=fn;return()=>{};},listAccounts:async()=>({...bound(),items:connections.map(scopeId=>({scopeId}))}),
  readProfiles:async({connectionId})=>({...bound(connectionId),items:[profiles[connections.indexOf(connectionId)]]}),
  readExecution:async scope=>({...bound(scope.connectionId),productId:scope.productId,state:{running}}),
  collector:{observe:async input=>{captures.push(input);if(failure)return {status:'unavailable',reason:failure};const capture={...input,status:'observed',observedAtMs:at,sourceContract:'naver_shopping_dom_shp_v1',ads};owned.add(capture);return capture;},ownsSnapshot:x=>owned.has(x)},
  onObservation:async value=>observations.push(value),now:()=>at,maxQueries:queries,timers:{setTimer:()=>1,clearTimer(){}}};
 const host=createWebExposureMonitor(options);host.start();return {host,options,profiles,connections,captures,observations,advance:ms=>at+=ms,setAds:v=>ads=v,setFailure:v=>failure=v,setRunning:v=>running=v,refresh(){session={...session,token:'renewed'};listener({kind:'refresh_succeeded'});}};
}
test('same main keyword across advertisers shares one owned snapshot',async()=>{const f=fixture();await f.host.runNow();assert.equal(f.captures.length,1);assert.equal(f.observations.length,2);assert.equal(f.host.status().targets.every(r=>r.state==='observed'),true);});
test('first discovery reduces web polling and unobserved targets remain prioritized',async()=>{const f=fixture();f.profiles[1].representativeKeyword='다른 키워드';f.setAds([{adId:'nad-0',rank:1}]);await f.host.runNow();assert.equal(f.captures.length,2);f.advance(120001);await f.host.runNow();assert.equal(f.captures.length,3);assert.equal(f.captures[2].keyword,'다른 키워드');});
test('successful absence and collection failures stay separate',async()=>{const f=fixture();f.setAds([]);await f.host.runNow();assert.equal(f.host.status().targets[0].state,'not_seen_in_checked_range');f.advance(120001);f.setFailure('collector_unavailable');await f.host.runNow();assert.equal(f.host.status().targets[0].state,'collection_failed');assert.equal(f.host.status().targets[0].consecutiveMisses,1);});
test('access restriction delays same keyword across accounts without bypass',async()=>{const f=fixture();f.setFailure('access_restricted');await f.host.runNow();assert.equal(f.captures.length,1);f.advance(120001);await f.host.runNow();assert.equal(f.captures.length,1);});
test('inactive execution is not sampled and never started by monitor',async()=>{const f=fixture();f.setRunning(false);await f.host.runNow();assert.equal(f.captures.length,0);assert.equal(f.observations.length,0);});
test('session refresh preserves due times instead of perpetually resetting polling',async()=>{const f=fixture();f.setAds([]);await f.host.runNow();f.advance(120001);f.refresh();await f.host.runNow();assert.equal(f.captures.length,2);});
test('small query budget does not starve other advertisers',async()=>{const f=fixture({count:4,queries:1});f.profiles.forEach((p,i)=>p.representativeKeyword='키워드 '+i);for(let i=0;i<4;i++){await f.host.runNow();f.advance(30001);}assert.equal(new Set(f.observations.map(v=>v.scope.connectionId)).size,4);});
test('profile changes while reading prevent publishing stale observations',async()=>{const f=fixture({count:1});const old=f.options.collector.observe;f.options.collector.observe=async input=>{const capture=await old(input);f.profiles[0].revision++;return capture;};await f.host.runNow();assert.equal(f.observations.length,0);assert.equal(f.host.status().targets[0].reason,'target_changed');});
test('run identity stays stable across session renewal and bid-only profile changes',()=>{const f=fixture({count:1}),p=f.profiles[0],scope={connectionId:f.connections[0],...p};const s=f.options.getSession(),at=Date.parse('2026-12-16T01:00:00+09:00');const a=monitorRun(s,scope,p,at);const b=monitorRun({...s,token:'new'},scope,{...p,revision:2},at+60000);assert.equal(a.runId,b.runId);assert.equal(monitorRun(s,scope,{...p,representativeKeyword:'새 키워드'},at).runId===a.runId,false);});
