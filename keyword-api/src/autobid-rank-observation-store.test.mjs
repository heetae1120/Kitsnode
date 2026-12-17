import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createAutobidRankObservationStore,createAutobidRankObservationReader} from './autobid-rank-observation-store.mjs';
import {createAutobidRankObservationHttp} from './autobid-rank-observation-http.mjs';

const actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:Date.now()+60000},scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId:randomUUID(),profileRevision:1,collectorId:'desktop-main-v1'};
test('worker classifier has an exact preclaim/claim envelope and never treats unavailable SQL as legacy',async()=>{
 const binding={ruleId:randomUUID(),connectionId:scope.connectionId};let value={mode:'legacy',binding,ruleVersion:1,controlVersion:2,profileId:null,profileRevision:null},calls=0;
 const reader=createAutobidRankObservationReader({enabled:true,pool:{query:async q=>{calls++;assert.deepEqual(JSON.parse(q.values[1]),{action:'classify',binding});return {rows:[{value}]};}},trustedAdminActorId:actor.id});
 assert.equal((await reader.classify({binding})).mode,'legacy');value=null;assert.equal(await reader.classify({binding}),null);value={mode:'observed',binding,ruleVersion:1,controlVersion:2,profileId:randomUUID(),profileRevision:3};assert.equal((await reader.classify({binding})).mode,'observed');value={...value,profileId:null};assert.equal(await reader.classify({binding}),null);
 const before=calls;assert.equal(await reader.classify({binding,claim:{ruleId:binding.ruleId}}),null);assert.equal(calls,before);
 const broken=createAutobidRankObservationReader({enabled:true,pool:{query:async()=>{throw Error('unavailable');}},trustedAdminActorId:actor.id});assert.equal(await broken.classify({claim:{ruleId:binding.ruleId}}),null);assert.equal(await createAutobidRankObservationReader().classify({binding}),null);
});
test('unregistered collector, missing signature and renderer JSON cannot touch the source database',async()=>{
 const store=createAutobidRankObservationStore({enabled:true,pool:{connect:()=>{throw Error('unexpected DB');}},trustedAdminActorId:actor.id,isCollectorRegistered:async()=>false,verifyCollectorEnvelope:async()=>{throw Error('unexpected verification');}});
 assert.equal(await store.issue({actor,input:scope}),null);assert.equal(await store.ingest({actor,challenge:{},capture:{trusted:true},signature:'fake'}),null);
 const off=createAutobidRankObservationStore();assert.equal(await off.issue({}),null);
});
test('rank HTTP boundary rejects unauthenticated requests and identity injection before trusted source callbacks',async()=>{
 const origin='https://admin.example.invalid';let calls=0;
 const handle=createAutobidRankObservationHttp({enabled:true,origin,verifySession:async()=>null,verifyOperator:async()=>true,allowRequest:async()=>true,store:{issue:async()=>{calls++;},ingest:async()=>{calls++;}}});
 const send=(body,auth=true)=>handle(new Request(origin+'/api/autobid-rank-observations',{method:'POST',headers:{origin,'content-type':'application/json',...(auth?{authorization:'Bearer synthetic'}:{})},body:JSON.stringify(body)}));
 assert.equal((await send({action:'issue',...scope},false)).status,401);assert.equal((await send({action:'issue',...scope})).status,401);assert.equal((await send({action:'issue',...scope,actor})).status,400);assert.equal(calls,0);
});
test('worker reader requires its private receipt and rechecks exact source rows',async()=>{
 const claim={ruleId:randomUUID(),attemptId:randomUUID(),connectionId:scope.connectionId},profile={id:scope.profileId,revision:1},observation={connectionId:scope.connectionId,campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',keyword:'리큐엠',device:'PC',surface:'SHOPPING_SEARCH',placement:'AD',groupAttribution:'exact_ad_id',collectorId:'desktop-main-v1',observedAtMs:Date.now(),status:'observed',rank:3,searchedThroughRank:5};
 let current={enabled:true,profile,binding:{},evidence:{profileId:profile.id,profileRevision:1,bid:200,lastChangedAtMs:Date.now()-180000,observations:[{...observation,observedAtMs:observation.observedAtMs-60000},observation],observationIds:[randomUUID(),randomUUID()]}};
 const reader=createAutobidRankObservationReader({enabled:true,pool:{query:async()=>({rows:[{value:structuredClone(current)}]})},trustedAdminActorId:actor.id});
 const evidence=await reader.readRankObservations({claim,snapshot:{bid:200},profile});assert.ok(evidence.receipt);
 const input={claim,snapshot:{bid:200},profile,observations:evidence.observations,lastChangedAtMs:evidence.lastChangedAtMs,receipt:evidence.receipt};
 assert.equal(await reader.verifyRankObservations(input),true);assert.equal(await reader.verifyRankObservations({...input,receipt:{trusted:true}}),false);
 assert.equal(await reader.verifyRankObservations({...input,observations:evidence.observations.map(x=>({...x,rank:1}))}),false);
 assert.equal(await reader.verifyRankObservations({...input,observations:evidence.observations.map(x=>({...x,coverage:'rendered_dom_only',complete:false}))}),false);
 current.evidence.observationIds[0]=randomUUID();assert.equal(await reader.verifyRankObservations(input),false);
});
test('selected Chrome worker source needs two Chrome samples; isolated or mixed source receipts cannot authorize a bid',async()=>{
 const claim={ruleId:randomUUID(),attemptId:randomUUID(),connectionId:scope.connectionId},profile={id:scope.profileId,revision:1},chrome='chrome-existing-pc-v1',isolated='desktop-isolated-pc-v1';
 let value={enabled:true,profile,evidence:{profileId:profile.id,profileRevision:1,bid:600,lastChangedAtMs:1,observationIds:[randomUUID(),randomUUID()],observations:[{collectorId:chrome,observedAtMs:2},{collectorId:chrome,observedAtMs:3}]}};
 const reader=createAutobidRankObservationReader({enabled:true,pool:{query:async()=>({rows:[{value:structuredClone(value)}]})},trustedAdminActorId:actor.id,collectorId:chrome}),input={claim,profile,snapshot:{bid:600}},evidence=await reader.readRankObservations(input);assert.ok(evidence?.receipt);
 assert.equal(await reader.verifyRankObservations({...input,...evidence}),true);
 value.evidence.observations[0].collectorId=isolated;assert.equal(await reader.readRankObservations(input),null);assert.equal(await reader.verifyRankObservations({...input,...evidence}),false);
 value.evidence.observations[1].collectorId=isolated;assert.equal(await reader.readRankObservations(input),null);
});
