'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createForegroundRankCollectionHost}=require('../foreground-rank-collection-host.cjs');
const NOW=Date.parse('2026-12-04T01:00:00Z'),actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',A='33333333-3333-4333-8333-333333333333',B='44444444-4444-4444-8444-444444444444';
const profile=(i,patch={})=>({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,revision:1,campaignId:'cmp-one',groupId:'grp-'+i,productId:'nad-'+i,name:'그룹'+i,selected:true,representativeKeyword:'키워드'+i,device:'pc',searchSurface:'shopping',settings:{minBid:50,maxBid:1000,maxChange:50,dailyBudget:5000,windows:[{day:4,startMinute:540,endMinute:1080,pcRank:1,mobileRank:2,maxBid:1000}]},schedule:{mode:'weekly',startDate:null,endDate:null,endAction:'bid_only'},...patch});
function fixture(extra={}){
 let time=NOW,current={actorId,sessionId,token:'SYNTHETIC_ONLY',expiresAtMs:NOW+3600000},sequence=0,listener;const timers=new Map(),calls=[],owned=new WeakSet(),rows=new Map([[A,[profile(1)]]]);
 const ready=(connectionId,items)=>({status:'ready',actorId:current?.actorId,sessionId:current?.sessionId,...(connectionId?{connectionId}:{}),items});
 const options={enabled:true,getSession:async()=>current,subscribeSession:fn=>(listener=fn,()=>listener=null),listAccounts:async()=>ready(null,[...rows.keys()].map(scopeId=>({scopeId,name:'합성 업체'}))),readProfiles:async({connectionId})=>ready(connectionId,structuredClone(rows.get(connectionId))),publisher:{issue:async({scope,profile:p})=>{calls.push({action:'issue',scope,profileId:p.id});return {ok:true,challenge:{profileId:p.id,productId:p.productId,keyword:p.representativeKeyword}};},ingest:async({challenge,capture})=>{assert.equal(owned.has(capture),true);calls.push({action:'ingest',profileId:challenge.profileId});return {ok:true,status:'published'};}},collector:{observe:async input=>{calls.push({action:'capture',input});const n=Number(input.keyword.replace('키워드','')),capture={observedAtMs:time,ads:[{adId:'nad-'+n}]};owned.add(capture);return capture;},ownsSnapshot:x=>owned.has(x)},now:()=>time,timers:{setTimer:(fn,delay)=>{const id=++sequence;timers.set(id,{fn,delay});return id;},clearTimer:id=>timers.delete(id)},...extra};
 const host=createForegroundRankCollectionHost(options);
 return {host,options,calls,rows,timers,owned,ready,clock:value=>time=value,changeSession(){current={...current,sessionId:B,token:'NEXT_SYNTHETIC'};listener?.();},logout(){current=null;listener?.();},setSession(value){current=value;listener?.();},renewToken(){current={...current,token:'RENEWED_SYNTHETIC'};listener?.();}};
}

test('native collector public failure reasons survive without publishing or creating exposure evidence',async()=>{
 const {shoppingRankCollectorReasons}=require('../shopping-rank-collector.cjs');
 for(const why of shoppingRankCollectorReasons){let telemetry=0;const f=fixture({collector:{observe:async()=>({ok:false,status:'unavailable',reason:why}),ownsSnapshot:()=>false},onObservation:async()=>telemetry++});f.host.start();const result=await f.host.runNow();assert.equal(result.gaps[0].reason,why);assert.equal(result.publishedCount,0);assert.equal(result.observedCount,0);assert.equal(telemetry,0);assert.equal(f.calls.some(x=>x.action==='ingest'),false);f.host.stop();}
 for(const capture of [{ok:false,status:'unavailable',reason:'secret_token'},{ok:true,status:'unavailable',reason:'access_restricted'},{ok:false,status:'unavailable',reason:'timeout',cookie:'PRIVATE'}]){const f=fixture({collector:{observe:async()=>capture,ownsSnapshot:()=>false}});f.host.start();const result=await f.host.runNow();assert.equal(result.gaps[0].reason,'capture_unavailable');assert.doesNotMatch(JSON.stringify(result),/secret_token|PRIVATE/);f.host.stop();}
});

test('transient pre-boundary failure recollects fresh signed pairs before the same slot',async()=>{
 let available=false,f,captureAt=NOW+512000;const times=[];f=fixture({intervalMs:600000,beforeBoundaryMs:90000,samplesPerTarget:2,collector:{observe:async()=>{if(!available)return {ok:false,status:'unavailable',reason:'collector_unavailable'};f.clock(++captureAt);times.push(captureAt);const capture={observedAtMs:captureAt,ads:[{adId:'nad-1'}]};f.owned.add(capture);return capture;},ownsSnapshot:x=>f.owned.has(x)}});
 try{f.clock(NOW+510000);f.host.start();assert.equal((await f.host.runNow()).publishedCount,0);assert.equal([...f.timers.values()][0].delay,2000);
  available=true;f.clock(NOW+512000);assert.equal((await f.host.runNow()).publishedCount,2);assert.equal(f.calls.filter(x=>x.action==='issue').length,3);assert.equal(f.calls.filter(x=>x.action==='ingest').length,2);assert.equal(times[1]>times[0],true);assert.equal([...f.timers.values()][0].delay,597998);
 }finally{f.host.stop();}
});

test('pre-boundary transport retry has a two-cycle cap and never retries restrictions or too near a slot',async()=>{
 for(const why of ['collector_unavailable','busy','access_restricted']){
  const f=fixture({intervalMs:600000,beforeBoundaryMs:90000,collector:{observe:async()=>({ok:false,status:'unavailable',reason:why}),ownsSnapshot:()=>false}});
  try{f.clock(NOW+510000);f.host.start();await f.host.runNow();if(why==='access_restricted'){assert.equal([...f.timers.values()][0].delay,600000);continue;}
   assert.equal([...f.timers.values()][0].delay,2000);f.clock(NOW+512000);await f.host.runNow();assert.equal([...f.timers.values()][0].delay,4000);f.clock(NOW+516000);await f.host.runNow();assert.equal([...f.timers.values()][0].delay,594000);
   f.clock(NOW+570000);await f.host.runNow();assert.equal([...f.timers.values()][0].delay,540000);
  }finally{f.host.stop();assert.equal(f.timers.size,0);}
 }
});

test('insufficient coverage can collect again before the slot, but an unknown write cannot',async()=>{
 for(const [reason,delay] of [['insufficient_coverage',2000],['write_result_unknown',600000]]){
  const f=fixture({intervalMs:600000,beforeBoundaryMs:90000,samplesPerTarget:2,publisher:{
   issue:async()=>({ok:true,challenge:{}}),
   ingest:async()=>({ok:false,status:'not_published',reason})
  }});
  try{
   f.clock(NOW+510000);
   f.host.start();
   const result=await f.host.runNow();
   assert.equal(result.gaps[0].reason,reason);
   assert.equal(result.publishedCount,0);
   assert.equal([...f.timers.values()][0].delay,delay);
  }finally{f.host.stop();}
 }
});

test('arbitrary exception and publisher strings cannot become diagnostic codes',async()=>{
 for(const publisher of [{issue:async()=>{throw Error('private_token');},ingest:async()=>{}},{issue:async()=>({ok:false,reason:'private_token'}),ingest:async()=>{}}]){const f=fixture({publisher});f.host.start();const result=await f.host.runNow();assert.equal(result.gaps[0].reason,'source_unavailable');assert.doesNotMatch(JSON.stringify(result),/private_token/);f.host.stop();}
});

test('access restriction waits exactly ten minutes before issue, preserves same-keyword revision and token renewals',async()=>{
 let captures=0;const f=fixture({collector:{observe:async()=>{captures++;return {ok:false,status:'unavailable',reason:'access_restricted'};},ownsSnapshot:()=>false}});f.host.start();assert.equal((await f.host.runNow()).gaps[0].reason,'access_restricted');assert.equal(captures,1);
 f.rows.get(A)[0].revision=2;f.renewToken();f.clock(NOW+599999);let x=await f.host.runNow();assert.equal(x.attemptedCount,0);assert.equal(x.gaps[0].reason,'access_restricted_cooldown');assert.equal(f.calls.filter(x=>x.action==='issue').length,1);assert.equal(captures,1);
 f.clock(NOW+600000);x=await f.host.runNow();assert.equal(x.attemptedCount,1);assert.equal(x.gaps[0].reason,'access_restricted');assert.equal(captures,2);f.host.stop();
});

test('waiting target never consumes capacity needed by another profile or account',async()=>{
 for(const otherAccount of [false,true]){let f;f=fixture({maxTargets:1,collector:{observe:async input=>{if(input.keyword==='키워드1')return {ok:false,status:'unavailable',reason:'access_restricted'};const capture={observedAtMs:NOW,ads:[{adId:'nad-2'}]};f.owned.add(capture);return capture;},ownsSnapshot:x=>f.owned.has(x)}});if(otherAccount)f.rows.set(B,[profile(2)]);else f.rows.get(A).push(profile(2));f.host.start();await f.host.runNow();f.calls.length=0;const x=await f.host.runNow();assert.equal(x.publishedCount,1);assert.equal(x.attemptedCount,1);assert.deepEqual(f.calls.filter(x=>x.action==='issue').map(x=>x.profileId),[profile(2).id]);assert.equal(x.gaps.some(x=>x.reason==='access_restricted_cooldown'),true);f.host.stop();}
});

test('different keyword is independent and observed logout or new session clears only the in-memory cooldown',async()=>{
 for(const change of ['keyword','logout','session']){const f=fixture({collector:{observe:async()=>({ok:false,status:'unavailable',reason:'access_restricted'}),ownsSnapshot:()=>false}});f.host.start();await f.host.runNow();if(change==='keyword')f.rows.get(A)[0].representativeKeyword='다른 키워드';else if(change==='session')f.changeSession();else {f.logout();assert.equal((await f.host.runNow()).state,'waiting_auth');f.setSession({actorId,sessionId,token:'LOGIN_SYNTHETIC',expiresAtMs:NOW+3600000});}assert.equal((await f.host.runNow()).attemptedCount,1);assert.equal(f.calls.filter(x=>x.action==='issue').length,2);f.host.stop();}
});

test('other collector failures or publisher access-restricted strings never activate cooldown',async()=>{
 for(const reason of ['timeout','no_verified_ad_markers','navigation_blocked','collection_unavailable']){const f=fixture({collector:{observe:async()=>({ok:false,status:'unavailable',reason}),ownsSnapshot:()=>false}});f.host.start();await f.host.runNow();assert.equal((await f.host.runNow()).attemptedCount,1);assert.equal(f.calls.filter(x=>x.action==='issue').length,2);f.host.stop();}
 let issues=0;const f=fixture({publisher:{issue:async()=>{issues++;return {ok:false,reason:'access_restricted'};},ingest:async()=>{throw Error('must not ingest');}}});f.host.start();await f.host.runNow();assert.equal((await f.host.runNow()).attemptedCount,1);assert.equal(issues,2);f.host.stop();
});

test('real lifecycle renewal resumes new cycles without clearing restriction or publishing pending old captures',async()=>{
 const {createSessionLifecycle}=require('../session-lifecycle.cjs');let release;const held=new Promise(r=>release=r),first={actorId,sessionId,token:'SYNTHETIC_ONLY',expiresAtMs:NOW+3600000};const lifecycle=createSessionLifecycle({enabled:true,now:()=>NOW,provider:{signIn:async()=>first,renew:async()=>{await held;return {...first,token:'SYNTHETIC_RENEWED',expiresAtMs:NOW+7200000};},revoke:async()=>true}});await lifecycle.login();
 const f=fixture({getSession:lifecycle.getSession,subscribeSession:lifecycle.subscribe,collector:{observe:async()=>({ok:false,status:'unavailable',reason:'access_restricted'}),ownsSnapshot:()=>false}});f.host.start();await f.host.runNow();const refreshing=lifecycle.refresh();assert.equal((await f.host.runNow()).state,'waiting_auth');assert.equal(f.calls.filter(x=>x.action==='issue').length,1);release();await refreshing;let view=await f.host.runNow();assert.equal(view.gaps[0].reason,'access_restricted_cooldown');assert.equal(view.attemptedCount,0);assert.equal(f.calls.filter(x=>x.action==='issue').length,1);assert.equal(f.timers.size,1);await lifecycle.logout();assert.equal((await f.host.runNow()).state,'waiting_auth');f.host.stop();
});
test('host is opt-in and performs no discovery, sampling, timers or writes when disabled',async()=>{
 const host=createForegroundRankCollectionHost({getSession:()=>{throw Error('must not run');}});assert.equal(host.start(),false);assert.equal((await host.runNow()).state,'disabled');host.stop();
});
test('selected PC shopping schedule issues first, samples native once, refreshes profile, then ingests without bidding',async()=>{
 const f=fixture();f.host.start();const result=await f.host.runNow();assert.equal(result.state,'ready');assert.equal(result.busy,false);assert.equal(result.publishedCount,1);assert.equal(result.observedCount,1);assert.equal(result.coverage,'current_batch');assert.deepEqual(f.calls.map(x=>x.action),['issue','capture','ingest']);assert.deepEqual(f.calls[1].input,{keyword:'키워드1',device:'PC',surface:'SHOPPING_SEARCH'});assert.equal(result.sampleMode,'one_per_target_per_cycle');assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,60000);assert.equal(JSON.stringify(result).includes('SYNTHETIC'),false);f.host.stop();assert.equal(f.timers.size,0);
});
test('seven groups rotate finite capacity with explicit gaps instead of claiming all groups are fresh',async()=>{
 const f=fixture();f.rows.set(A,Array.from({length:7},(_,i)=>profile(i+1)));f.host.start();let result=await f.host.runNow();assert.equal(result.attemptedCount,5);assert.equal(result.publishedCount,5);assert.equal(result.eligibleCount,7);assert.equal(result.deferredCount,2);assert.equal(result.coverage,'partial');assert.equal(result.state,'attention');assert.equal(result.gaps.filter(x=>x.reason==='target_capacity').length,2);assert.deepEqual(f.calls.filter(x=>x.action==='issue').map(x=>x.profileId),f.rows.get(A).slice(0,5).map(x=>x.id));
 f.calls.length=0;result=await f.host.runNow();assert.deepEqual(f.calls.filter(x=>x.action==='issue').map(x=>x.profileId),[6,7,1,2,3].map(i=>profile(i).id));assert.equal(result.coverage,'partial');f.host.stop();
});
test('account and target rotation remains fair even with fewer samples than accounts',async()=>{
 const f=fixture({maxTargets:1});f.rows.set(B,[profile(2)]);f.host.start();await f.host.runNow();await f.host.runNow();assert.deepEqual(f.calls.filter(x=>x.action==='issue').map(x=>x.scope.connectionId),[A,B]);f.host.stop();
});

test('full batches rotate the leading company and one large company cannot exclude the small company',async()=>{
 const f=fixture({maxTargets:7,intervalMs:30000});f.rows.set(A,Array.from({length:12},(_,i)=>profile(i+1)));f.rows.set(B,[profile(50)]);f.host.start();try{
  const visited=new Set();for(let cycle=0;cycle<3;cycle++){f.calls.length=0;const result=await f.host.runNow(),issues=f.calls.filter(x=>x.action==='issue');assert.equal(issues.length,7);assert.equal(issues[0].scope.connectionId,cycle%2?B:A);assert.equal(issues.filter(x=>x.scope.connectionId===B).length,1);for(const item of issues.filter(x=>x.scope.connectionId===A))visited.add(item.profileId);assert.equal(result.coverage,'partial');}assert.equal(visited.size,12);
 }finally{f.host.stop();}
});

test('more companies than the discovery batch all receive a turn under a smaller capture capacity',async()=>{
 const others=[5,6,7,8,9].map(n=>`${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`),accounts=[A,B,...others],f=fixture({maxTargets:2,intervalMs:30000});f.rows.clear();accounts.forEach((account,i)=>f.rows.set(account,[profile(i+1)]));f.host.start();try{const visited=new Set();for(let i=0;i<4;i++){f.calls.length=0;const result=await f.host.runNow();assert.equal(result.accountCount,7);assert.equal(result.accountsDiscovered,5);assert.equal(result.attemptedCount,2);assert.ok(result.gaps.some(g=>g.reason==='account_capacity'));assert.equal(result.coverage,'partial');for(const call of f.calls.filter(x=>x.action==='issue'))visited.add(call.scope.connectionId);}assert.deepEqual([...visited].sort(),[...accounts].sort());}finally{f.host.stop();}
});

test('capacity-based revisit estimate warns when two fresh distinct observations cannot be continuously assumed',async()=>{
 const f=fixture({maxTargets:1,intervalMs:30000});f.rows.set(A,Array.from({length:7},(_,i)=>profile(i+1)));f.host.start();try{const result=await f.host.runNow();assert.equal(result.potentialRefreshIntervalMs,210000);assert.ok(result.gaps.some(g=>g.connectionId===A&&g.reason==='refresh_cadence_exceeds_freshness'));assert.ok(result.gaps.some(g=>g.connectionId===A&&g.reason==='paired_refresh_cadence_exceeds_freshness'));assert.equal(result.coverage,'partial');}finally{f.host.stop();}
 const g=fixture({maxTargets:1,intervalMs:30000});g.rows.set(A,[profile(1),profile(2),profile(3)]);g.host.start();try{const result=await g.host.runNow();assert.equal(result.potentialRefreshIntervalMs,90000);assert.equal(result.gaps.some(g=>g.reason==='refresh_cadence_exceeds_freshness'),false);assert.ok(result.gaps.some(g=>g.reason==='paired_refresh_cadence_exceeds_freshness'));}finally{g.host.stop();}
});

test('same keyword on different scopes performs separate serial captures and separate challenges',async()=>{
 let f,inFlight=0,maxInFlight=0,captures=0;const challengeScopes=new Map(),ingested=[];
 f=fixture({maxTargets:7,intervalMs:30000,publisher:{issue:async({scope,profile:p})=>{const challenge={connectionId:scope.connectionId,profileId:p.id};challengeScopes.set(challenge,{...scope});return {ok:true,challenge};},ingest:async({challenge,capture})=>{assert.equal(f.owned.has(capture),true);ingested.push({scope:challengeScopes.get(challenge),capture});return {ok:true,status:'published'};}},collector:{observe:async input=>{assert.equal(input.keyword,'같은 키워드');inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);await new Promise(resolve=>setImmediate(resolve));captures++;const capture={observedAtMs:NOW+captures,ads:[{adId:'nad-one'}]};f.clock(NOW+captures);f.owned.add(capture);inFlight--;return capture;},ownsSnapshot:x=>f.owned.has(x)}});f.rows.set(A,[profile(1,{representativeKeyword:'같은 키워드',productId:'nad-one'})]);f.rows.set(B,[profile(2,{representativeKeyword:'같은 키워드',productId:'nad-one'})]);f.host.start();try{const result=await f.host.runNow();assert.equal(result.publishedCount,2);assert.equal(captures,2);assert.equal(maxInFlight,1);assert.deepEqual(ingested.map(x=>x.scope.connectionId),[A,B]);assert.notEqual(ingested[0].capture,ingested[1].capture);assert.notEqual(ingested[0].capture.observedAtMs,ingested[1].capture.observedAtMs);}finally{f.host.stop();}
});
test('KST weekday/date boundaries and unsupported contexts do not trigger out-of-plan searches',async()=>{
 const f=fixture();f.rows.set(A,[profile(1,{selected:false}),profile(2,{device:'both'}),profile(3,{searchSurface:'integrated'}),profile(4,{schedule:{mode:'dated',startDate:'2026-12-01',endDate:'2026-12-03',endAction:'bid_only'}}),profile(5,{settings:{windows:[{day:4,startMinute:600,endMinute:601}]}})]);f.host.start();let result=await f.host.runNow();assert.equal(result.eligibleCount,1);assert.equal(result.publishedCount,1);assert.equal(result.gaps.filter(x=>x.reason==='unsupported_context').length,2);assert.deepEqual(f.calls.filter(x=>x.action==='issue').map(x=>x.profileId),[profile(5).id]);f.calls.length=0;f.clock(NOW+60000);result=await f.host.runNow();assert.equal(result.eligibleCount,0);assert.equal(f.calls.length,0);f.host.stop();
});
test('unprepared source never falls back to automatic unsigned/manual sampling',async()=>{
 const f=fixture({publisher:{issue:async()=>({ok:false,status:'not_published',reason:'rule_not_prepared'}),ingest:async()=>{throw Error('must not ingest');}}});f.host.start();const result=await f.host.runNow();assert.equal(result.publishedCount,0);assert.equal(result.gaps[0].reason,'rule_not_prepared');assert.equal(f.calls.length,0);f.host.stop();
 const g=fixture({maxTargets:7,intervalMs:30000});g.rows.set(A,Array.from({length:7},(_,i)=>profile(i+1)));g.rows.set(B,[profile(50)]);const original=g.options.publisher.issue;g.options.publisher.issue=async input=>input.scope.connectionId===A?{ok:false,reason:'rule_not_prepared'}:original(input);g.host.start();try{const result=await g.host.runNow();assert.equal(result.publishedCount,1);assert.deepEqual(g.calls.filter(x=>x.action==='capture').map(x=>x.input.keyword),['키워드50'],'blocked A never browses or prevents B collecting');}finally{g.host.stop();}
});
test('only one capture can be in flight and stop/session change fence late samples before ingestion',async()=>{
 for(const action of ['stop','session']){let entered,release;const begun=new Promise(resolve=>entered=resolve),held=new Promise(resolve=>release=resolve);let f;f=fixture({collector:{observe:async()=>{entered();await held;const capture={observedAtMs:NOW,ads:[{adId:'nad-1'}]};f.owned.add(capture);return capture;},ownsSnapshot:x=>f.owned.has(x)}});f.host.start();const pending=f.host.runNow();await begun;assert.equal((await f.host.runNow()).busy,true);assert.equal(f.calls.filter(x=>x.action==='issue').length,1);if(action==='stop')f.host.stop();else f.changeSession();release();await pending;assert.equal(f.calls.filter(x=>x.action==='ingest').length,0);if(action==='stop')assert.equal(f.timers.size,0);f.host.stop();}
});
test('profile revision change, unowned/stale captures and missing targets are reported explicitly',async()=>{
 let read=0,f;f=fixture({readProfiles:async({connectionId})=>f.ready(connectionId,[profile(1,{revision:++read})])});f.host.start();let result=await f.host.runNow();assert.equal(result.gaps[0].reason,'profile_changed');assert.equal(f.calls.filter(x=>x.action==='ingest').length,0);f.host.stop();
 const g=fixture({collector:{observe:async()=>({observedAtMs:NOW,ads:[]}),ownsSnapshot:()=>false}});g.host.start();result=await g.host.runNow();assert.equal(result.gaps[0].reason,'capture_unavailable');g.host.stop();
 let h;h=fixture({collector:{observe:async()=>{const capture={observedAtMs:NOW-1,ads:[{adId:'nad-1'}]};h.owned.add(capture);return capture;},ownsSnapshot:x=>h.owned.has(x)}});h.host.start();result=await h.host.runNow();assert.equal(result.gaps[0].reason,'capture_unavailable');h.host.stop();
 let missing;missing=fixture({collector:{observe:async()=>{const capture={observedAtMs:NOW,ads:[{adId:'nad-other'}]};missing.owned.add(capture);return capture;},ownsSnapshot:x=>missing.owned.has(x)}});missing.host.start();result=await missing.host.runNow();assert.equal(result.publishedCount,1);assert.equal(result.observedCount,0);assert.equal(result.gaps[0].reason,'target_not_observed');missing.host.stop();
});
test('unauthenticated discovery and denied account profile reads cannot produce evidence',async()=>{
 const f=fixture();f.host.start();f.logout();let result=await f.host.runNow();assert.equal(result.state,'waiting_auth');assert.equal(result.busy,false);assert.equal(f.calls.length,0);f.host.stop();
 const g=fixture({readProfiles:async()=>({status:'unavailable'})});g.host.start();result=await g.host.runNow();assert.equal(result.state,'attention');assert.equal(result.gaps[0].reason,'profiles_unavailable');assert.equal(result.publishedCount,0);g.host.stop();
});
test('explicit 15-second cadence is accepted while shorter intervals are rejected and default stays one minute',async()=>{
 const f=fixture({intervalMs:15000,maxTargets:10});f.host.start();await f.host.runNow();assert.equal(f.host.status().intervalMs,15000);assert.equal([...f.timers.values()][0].delay,15000);f.host.stop();assert.throws(()=>fixture({intervalMs:14999}),/invalid_configuration/);const g=fixture();assert.equal(g.host.status().intervalMs,60000);g.host.stop();
});
test('slow seven-target batches report cadence and stale-at-cycle-end gaps rather than freshness guarantees',async()=>{
 let f,time=NOW;f=fixture({intervalMs:15000,maxTargets:10,collector:{observe:async input=>{time+=21000;f.clock(time);const capture={observedAtMs:time,ads:[{adId:'nad-'+input.keyword.replace('키워드','')}]};f.owned.add(capture);return capture;},ownsSnapshot:x=>f.owned.has(x)}});f.rows.set(A,Array.from({length:7},(_,i)=>profile(i+1)));f.host.start();const result=await f.host.runNow();assert.equal(result.publishedCount,7);assert.equal(result.cycleDurationMs,147000);assert.equal(result.potentialRefreshIntervalMs,162000);assert.equal(result.state,'attention');assert.equal(result.coverage,'partial');assert.ok(result.gaps.some(g=>g.reason==='refresh_cadence_exceeds_freshness'));assert.ok(result.gaps.some(g=>g.reason==='observation_stale_at_cycle_end'));f.host.stop();
});
test('telemetry callback gets only original owned published observations after final profile/session checks',async()=>{
 const received=[];const f=fixture({onObservation:async payload=>received.push(payload)});f.host.start();await f.host.runNow();assert.equal(received.length,1);assert.equal(received[0].published,true);assert.equal(f.owned.has(received[0].capture),true);assert.equal(received[0].profile.id,profile(1).id);assert.equal(received[0].scope.productId,'nad-1');assert.equal(received[0].session.actorId,actorId);assert.equal(Object.hasOwn(f.host.status(),'capture'),false);f.host.stop();
 let read=0,g;g=fixture({readProfiles:async({connectionId})=>g.ready(connectionId,[profile(1,{revision:++read===3?2:1})]),onObservation:async()=>{throw Error('must not run with changed profile');}});g.host.start();const result=await g.host.runNow();assert.equal(result.publishedCount,1);assert.equal(result.gaps[0].reason,'profile_changed');g.host.stop();
 const h=fixture({publisher:{issue:async()=>({ok:true,challenge:{}}),ingest:async()=>({ok:false,reason:'source_unavailable'})},onObservation:async()=>{throw Error('must not run without signed publication');}});h.host.start();assert.equal((await h.host.runNow()).gaps[0].reason,'source_unavailable');h.host.stop();
});

test('daily 18 to 23 KST schedule repeatedly samples after the boundary and never searches outside it',async()=>{
 const session={actorId,sessionId,token:'SYNTHETIC_EVENING',expiresAtMs:Date.UTC(2026,11,5,0)},f=fixture({getSession:async()=>session,intervalMs:30000,maxTargets:7});
 f.rows.set(A,[profile(1,{settings:{minBid:50,maxBid:5000,maxChange:100,dailyBudget:10000,windows:Array.from({length:7},(_,day)=>({day,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:5000}))}})]);f.clock(Date.UTC(2026,11,4,8,59,59));f.host.start();assert.equal((await f.host.runNow()).eligibleCount,0);assert.equal(f.calls.length,0);
 f.clock(Date.UTC(2026,11,4,9));let result=await f.host.runNow();assert.equal(result.publishedCount,1);assert.equal(result.observedCount,1);assert.equal(f.calls.filter(x=>x.action==='capture').length,1);assert.equal([...f.timers.values()][0].delay,30000);
 f.clock(Date.UTC(2026,11,4,9,0,30));result=await f.host.runNow();assert.equal(result.publishedCount,1);assert.equal(f.calls.filter(x=>x.action==='capture').length,2,'a new independent sample is collected each cycle');assert.equal(result.sampleMode,'one_per_target_per_cycle');
 f.clock(Date.UTC(2026,11,4,14));const before=f.calls.length;assert.equal((await f.host.runNow()).eligibleCount,0);assert.equal(f.calls.length,before,'23:00 is outside the half-open interval');f.host.stop();
});


test('ten-minute aligned batches publish two distinct observations before the bid boundary without extending evidence age',async()=>{
 const {calculateObservedRankBid}=await import('../../keyword-api/src/autobid-keyword-operations.mjs');
 const observations=[];let f,time=NOW+510000;
 f=fixture({intervalMs:600000,samplesPerTarget:2,beforeBoundaryMs:90000,
  collector:{observe:async input=>{f.calls.push({action:'capture',input});time+=1000;f.clock(time);const capture={observedAtMs:time,ads:[{adId:'nad-1',rank:5}]};f.owned.add(capture);return capture;},ownsSnapshot:x=>f.owned.has(x)},
  onObservation:async({scope,capture})=>observations.push({...scope,keyword:'키워드1',device:'PC',surface:'SHOPPING_SEARCH',placement:'AD',groupAttribution:'exact_ad_id',collectorId:'synthetic',status:'observed',rank:5,searchedThroughRank:5,observedAtMs:capture.observedAtMs})});
 f.host.start();assert.equal([...f.timers.values()][0].delay,510000,'first batch starts 90 seconds before next 10-minute boundary');assert.equal(f.calls.length,0);
 f.clock(time);const result=await f.host.runNow();assert.equal(result.sampleMode,'paired_per_target_per_cycle');assert.equal(result.intervalMs,600000);assert.equal(result.publishedCount,2);assert.equal(result.state,'ready');assert.equal(result.potentialRefreshIntervalMs,600000);assert.equal([...f.timers.values()][0].delay,598000,'next cycle remains aligned, without short-interval polling');
 assert.deepEqual(f.calls.map(x=>x.action),['issue','capture','ingest','issue','capture','ingest']);assert.notEqual(observations[0].observedAtMs,observations[1].observedAtMs);
 const input={observations,expected:{connectionId:A,campaignId:'cmp-one',groupId:'grp-1',productId:'nad-1',keyword:'키워드1',device:'PC',surface:'SHOPPING_SEARCH'},nowMs:NOW+600000,currentBid:200,minBid:50,maxBid:1000,maxChange:50,targetRank:3,lastChangedAtMs:NOW,eligible:true};
 assert.equal(calculateObservedRankBid(input).proposedBid,250);assert.equal(calculateObservedRankBid({...input,nowMs:NOW+1200000}).reason,'stale','old batches cannot authorize a later bid');f.host.stop();
});

test('paired collection stops after first failure and never retries immediately or publishes a stale second sample',async()=>{
 for(const reason of ['access_restricted','timeout']){const f=fixture({intervalMs:600000,samplesPerTarget:2,beforeBoundaryMs:90000,collector:{observe:async()=>({ok:false,status:'unavailable',reason}),ownsSnapshot:()=>false}});f.host.start();const result=await f.host.runNow();assert.equal(result.attemptedCount,1);assert.equal(result.publishedCount,0);assert.equal(f.calls.filter(x=>x.action==='issue').length,1);assert.equal([...f.timers.values()][0].delay,510000);f.host.stop();}
});
