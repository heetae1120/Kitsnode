'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRankObservationClient,COLLECTOR_ID}=require('../rank-observation-client.cjs');
const NOW=Date.parse('2026-12-04T01:00:00Z'),actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',profileId='44444444-4444-4444-8444-444444444444',challengeId='55555555-5555-4555-8555-555555555555',SECRET=Buffer.alloc(32,9).toString('base64url');
const scope={connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};
const profile={id:profileId,revision:2,selected:true,representativeKeyword:'리큐엠',searchSurface:'shopping',device:'pc'};
const makeChallenge=()=>({id:challengeId,nonce:Buffer.alloc(32,4).toString('base64url'),collectorId:COLLECTOR_ID,...scope,profileId,profileRevision:2,keyword:'리큐엠',device:'PC',surface:'SHOPPING_SEARCH',bid:200,issuedAtMs:NOW-1000,expiresAtMs:NOW+89000,sourceContract:'naver_shopping_dom_shp_v1'});
const makeCapture=()=>({ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:'리큐엠',device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:NOW,coverage:'rendered_dom_only',complete:false,searchedThroughRank:1,ads:[{adId:'nad-one',rank:1,slotRank:2,shoppingProductId:'123'}]});
async function fixture(extra={}){
 const auth=await import('../../keyword-api/src/autobid-rank-collector-auth.mjs'),calls=[],capture=makeCapture();let current={actorId,sessionId,token:'SYNTHETIC_AUTH',expiresAtMs:NOW+3600000},secretCalls=0;
 const transport=extra.transport??(async(url,init)=>{calls.push({url,init,body:JSON.parse(init.body)});const b=JSON.parse(init.body);if(b.action==='issue')return Response.json({ok:true,challenge:makeChallenge(),execution:'disabled'});assert.equal((await auth.verifyRankCollectorEnvelope({...b,getCollectorSecret:async()=>SECRET,now:()=>NOW})).ok,true);return Response.json({ok:true,observationId:challengeId,profileId,profileRevision:2,observedAtMs:NOW,status:'observed',execution:'disabled'});});
 const client=createRankObservationClient({enabled:true,getSession:async()=>current,transport,serverOrigin:'https://api.example.invalid',requestOrigin:'https://desktop.example.invalid',getSecret:async id=>{secretCalls++;assert.equal(id,COLLECTOR_ID);return SECRET;},collector:{ownsSnapshot:x=>x===capture},now:()=>NOW,loadAuth:async()=>auth,...extra});
 return {client,capture,calls,auth,secretCalls:()=>secretCalls,replaceSession(){current={...current,sessionId:'77777777-7777-4777-8777-777777777777',token:'NEXT_SYNTHETIC'};},logout(){current=null;}};
}
test('main client issues private challenge and signs original native capture once using real auth codec',async()=>{
 const f=await fixture(),issued=await f.client.issue({scope,profile});assert.equal(issued.ok,true);assert.equal(Object.isFrozen(issued.challenge),true);assert.equal(f.secretCalls(),0);assert.deepEqual(f.calls[0].body,{action:'issue',...scope,profileId,profileRevision:2,collectorId:COLLECTOR_ID});
 const result=await f.client.ingest({challenge:issued.challenge,capture:f.capture});assert.deepEqual(result,{ok:true,status:'published',observationId:challengeId});assert.equal(f.secretCalls(),1);assert.match(f.calls[1].body.signature,/^[A-Za-z0-9_-]{43}$/);assert.equal(f.calls[1].init.redirect,'error');assert.equal(f.calls[1].init.credentials,'omit');assert.equal(f.calls[1].init.headers.authorization,'Bearer SYNTHETIC_AUTH');assert.equal(JSON.stringify(result).includes(SECRET),false);assert.equal(Object.hasOwn(result,'signature'),false);assert.equal((await f.client.ingest({challenge:issued.challenge,capture:f.capture})).reason,'challenge_used');assert.equal(f.calls.length,2);f.client.dispose();
});

test('incomplete rank range prevents negative evidence but permits an exact ad match',async()=>{
 const f=await fixture();
 f.capture.searchedThroughRank=0;
 f.capture.ads[0].rank=2;
 f.capture.ads[0].adId='nad-other';
 const issued=await f.client.issue({scope,profile});
 assert.equal((await f.client.ingest({challenge:issued.challenge,capture:f.capture})).reason,'insufficient_coverage');
 assert.equal(f.calls.length,1);
 assert.equal(f.secretCalls(),0);
 f.capture.ads[0].adId=scope.productId;
 const next=await f.client.issue({scope,profile});
 assert.equal((await f.client.ingest({challenge:next.challenge,capture:f.capture})).status,'published');
 f.client.dispose();
});

test('explicit server rejection is distinguished from an unconfirmed write',async()=>{
 for(const [serverReason,expected] of [['challenge_unavailable','challenge_unavailable'],['source_unavailable','write_result_unknown']]){
  const f=await fixture({transport:async(_url,init)=>JSON.parse(init.body).action==='issue'
   ?Response.json({ok:true,challenge:makeChallenge(),execution:'disabled'})
   :Response.json({ok:false,reason:serverReason},{status:409})});
  const issued=await f.client.issue({scope,profile});
  assert.equal((await f.client.ingest({challenge:issued.challenge,capture:f.capture})).reason,expected);
  assert.equal((await f.client.ingest({challenge:issued.challenge,capture:f.capture})).reason,'challenge_used');
  f.client.dispose();
 }
});

test('Chrome collector identity stays bound through issue, signature and ingest without relabeling isolated evidence',async()=>{
 const collectorId='chrome-existing-pc-v1',calls=[],chromeChallenge={...makeChallenge(),collectorId};
 const f=await fixture({collectorId,getSecret:async id=>{assert.equal(id,collectorId);return SECRET;},transport:async(_url,init)=>{
  const body=JSON.parse(init.body);calls.push(body);
  if(body.action==='issue'){assert.equal(body.collectorId,collectorId);return Response.json({ok:true,challenge:chromeChallenge,execution:'disabled'});}
  const auth=await import('../../keyword-api/src/autobid-rank-collector-auth.mjs');
  assert.equal(body.challenge.collectorId,collectorId);
  assert.equal((await auth.verifyRankCollectorEnvelope({...body,getCollectorSecret:async id=>id===collectorId?SECRET:null,now:()=>NOW})).ok,true);
  return Response.json({ok:true,observationId:challengeId,profileId,profileRevision:2,observedAtMs:NOW,status:'observed',execution:'disabled'});
 }});
 const issued=await f.client.issue({scope,profile});assert.equal(issued.ok,true);
 assert.equal((await f.client.ingest({challenge:issued.challenge,capture:structuredClone(f.capture)})).reason,'untrusted_capture');
 assert.equal((await f.client.ingest({challenge:issued.challenge,capture:f.capture})).status,'published');assert.equal(calls.length,2);f.client.dispose();
 const wrong=await fixture({collectorId});assert.equal((await wrong.client.issue({scope,profile})).reason,'invalid_response');assert.equal(wrong.secretCalls(),0);wrong.client.dispose();
});
test('actual HTTP handler accepts issued HMAC envelope and sanitized stored observation response',async()=>{
 const {createAutobidRankObservationHttp}=await import('../../keyword-api/src/autobid-rank-observation-http.mjs'),auth=await import('../../keyword-api/src/autobid-rank-collector-auth.mjs');let ingested=0;
 const http=createAutobidRankObservationHttp({enabled:true,origin:'https://desktop.example.invalid',verifySession:async()=>({id:actorId,sessionId,expiresAtMs:NOW+3600000}),verifyOperator:async()=>true,allowRequest:async()=>true,store:{issue:async()=>({ok:true,challenge:makeChallenge()}),ingest:async envelope=>{assert.equal((await auth.verifyRankCollectorEnvelope({...envelope,getCollectorSecret:async()=>SECRET,now:()=>NOW})).ok,true);ingested++;return {ok:true,observationId:challengeId,profileId,profileRevision:2,observedAtMs:NOW,status:'observed'};}}});
 const f=await fixture({transport:(url,init)=>http(new Request(url,init))}),issued=await f.client.issue({scope,profile});assert.equal(issued.ok,true);assert.equal((await f.client.ingest({challenge:issued.challenge,capture:f.capture})).status,'published');assert.equal(ingested,1);f.client.dispose();
});

test('small server clock lead waits for real local issue time without changing signed timestamps',async()=>{
 let time=NOW;const challenge={...makeChallenge(),issuedAtMs:NOW+505,expiresAtMs:NOW+90505};let transportCalls=0;
 const f=await fixture({now:()=>time,transport:async(_url,init)=>{transportCalls++;const body=JSON.parse(init.body);if(body.action==='issue')return Response.json({ok:true,challenge,execution:'disabled'});assert.equal(body.challenge.issuedAtMs,NOW+505);assert.equal(body.capture.observedAtMs,NOW+505);return Response.json({ok:true,observationId:challengeId,profileId,profileRevision:2,observedAtMs:time,status:'observed',execution:'disabled'});}});
 let accepted=false;const pending=f.client.issue({scope,profile}).then(value=>{accepted=true;return value;});await new Promise(resolve=>setTimeout(resolve,30));assert.equal(accepted,false);time=NOW+505;const result=await pending;assert.equal(result.ok,true);assert.ok(time>=result.challenge.issuedAtMs);assert.equal(result.challenge.issuedAtMs,challenge.issuedAtMs);f.capture.observedAtMs=time;assert.equal((await f.client.ingest({challenge:result.challenge,capture:f.capture})).status,'published');assert.equal(transportCalls,2);f.client.dispose();
});

test('large, frozen and backward wall clocks cannot accept a future issue time',async()=>{
 for(const lead of [2001,500]){const began=performance.now(),f=await fixture({transport:async()=>Response.json({ok:true,challenge:{...makeChallenge(),issuedAtMs:NOW+lead,expiresAtMs:NOW+90000+lead},execution:'disabled'})});assert.equal((await f.client.issue({scope,profile})).reason,'invalid_response');assert.ok(performance.now()-began<3000);assert.equal(f.secretCalls(),0);f.client.dispose();}
 let time=NOW;const f=await fixture({now:()=>time,transport:async()=>Response.json({ok:true,challenge:{...makeChallenge(),issuedAtMs:NOW+500,expiresAtMs:NOW+90500},execution:'disabled'})});const pending=f.client.issue({scope,profile});await new Promise(resolve=>setTimeout(resolve,15));time=NOW-1;assert.equal((await pending).reason,'invalid_response');f.client.dispose();
});

test('future-time waits remain fenced by session changes, disposal and the overall timeout',async()=>{
 const transport=async()=>Response.json({ok:true,challenge:{...makeChallenge(),issuedAtMs:NOW+500,expiresAtMs:NOW+90500},execution:'disabled'});
 for(const action of ['session','dispose','timeout']){const f=await fixture({transport,...(action==='timeout'?{timeoutMs:25}:{})});const pending=f.client.issue({scope,profile});if(action!=='timeout'){await new Promise(resolve=>setTimeout(resolve,15));if(action==='session')f.replaceSession();else f.client.dispose();}assert.equal((await pending).reason,action==='session'?'context_changed':action==='dispose'?'disposed':'timeout');assert.equal(f.secretCalls(),0);f.client.dispose();}
});
test('disabled source and unprepared/unselected/non-PC profiles remain nonfatal not-published outcomes',async()=>{
 const off=createRankObservationClient();assert.deepEqual(await off.issue({scope,profile}),{ok:false,status:'not_published',reason:'disabled'});assert.equal((await off.ingest({})).reason,'disabled');
 const f=await fixture();assert.equal((await f.client.issue({scope,profile:{...profile,selected:false}})).reason,'profile_not_selected');assert.equal((await f.client.issue({scope,profile:{...profile,device:'both'}})).reason,'unsupported_context');assert.equal(f.calls.length,0);f.client.dispose();
 const g=await fixture({transport:async()=>Response.json({ok:false,reason:'rule_not_prepared'},{status:409})});assert.equal((await g.client.issue({scope,profile})).reason,'rule_not_prepared');assert.equal(g.secretCalls(),0);g.client.dispose();
});
test('forged/copied challenge or capture cannot trigger protected key access or ingestion',async()=>{
 const f=await fixture(),issued=await f.client.issue({scope,profile});assert.equal((await f.client.ingest({challenge:structuredClone(issued.challenge),capture:f.capture})).reason,'challenge_unavailable');assert.equal((await f.client.ingest({challenge:issued.challenge,capture:structuredClone(f.capture)})).reason,'untrusted_capture');assert.equal(f.secretCalls(),0);assert.equal(f.calls.length,1);assert.equal((await f.client.ingest({challenge:issued.challenge,capture:f.capture})).status,'published');f.client.dispose();
});
test('server challenges must match the authoritative profile/scope and cannot smuggle keys',async()=>{
 for(const patch of [{groupId:'grp-other'},{profileRevision:3},{keyword:'다른 키워드'},{collectorId:'other'},{expiresAtMs:NOW-1},{token:'PRIVATE'}]){const f=await fixture({transport:async()=>Response.json({ok:true,challenge:{...makeChallenge(),...patch},execution:'disabled'})});assert.equal((await f.client.issue({scope,profile})).reason,'invalid_response');assert.equal(f.secretCalls(),0);f.client.dispose();}
});
test('session replacement during issue, between capture and ingest, or during signing prevents submission',async()=>{
 let entered,release;const begun=new Promise(resolve=>entered=resolve),held=new Promise(resolve=>release=resolve);const f=await fixture({transport:async()=>{entered();await held;return Response.json({ok:true,challenge:makeChallenge(),execution:'disabled'});}});const pending=f.client.issue({scope,profile});await begun;f.replaceSession();release();assert.equal((await pending).reason,'context_changed');f.client.dispose();
 const g=await fixture(),issued=await g.client.issue({scope,profile});g.replaceSession();assert.equal((await g.client.ingest({challenge:issued.challenge,capture:g.capture})).reason,'context_changed');assert.equal(g.secretCalls(),0);assert.equal(g.calls.length,1);g.client.dispose();
 let h;h=await fixture({getSecret:async()=>{h.replaceSession();return SECRET;}});const own=await h.client.issue({scope,profile});assert.equal((await h.client.ingest({challenge:own.challenge,capture:h.capture})).reason,'context_changed');assert.equal(h.calls.length,1);h.client.dispose();
});
test('one deadline bounds transport/body/key stalls and ambiguous ingestion is never retried',async()=>{
 for(const transport of [async()=>new Promise(()=>{}),async()=>new Response(new ReadableStream({start(){}}))]){const f=await fixture({transport,timeoutMs:20});assert.equal((await f.client.issue({scope,profile})).reason,'timeout');f.client.dispose();}
 const f=await fixture({timeoutMs:20,getSecret:async()=>new Promise(()=>{})}),issued=await f.client.issue({scope,profile});assert.equal((await f.client.ingest({challenge:issued.challenge,capture:f.capture})).reason,'timeout');assert.equal(f.calls.length,1);f.client.dispose();
 let request=0;const g=await fixture({timeoutMs:20,transport:async()=>++request===1?Response.json({ok:true,challenge:makeChallenge(),execution:'disabled'}):new Promise(()=>{})}),own=await g.client.issue({scope,profile});assert.equal((await g.client.ingest({challenge:own.challenge,capture:g.capture})).reason,'write_result_unknown');assert.equal((await g.client.ingest({challenge:own.challenge,capture:g.capture})).reason,'challenge_used');assert.equal(request,2);g.client.dispose();
});
test('disposal aborts pending private requests and unexpected response fields are not forwarded',async()=>{
 let entered;const started=new Promise(resolve=>entered=resolve);const f=await fixture({transport:async()=>{entered();return new Promise(()=>{});}});const pending=f.client.issue({scope,profile});await started;f.client.dispose();assert.equal((await pending).reason,'disposed');
 const g=await fixture({transport:async()=>Response.json({ok:true,challenge:makeChallenge(),execution:'disabled',secret:SECRET})});const result=await g.client.issue({scope,profile});assert.equal(result.reason,'invalid_response');assert.equal(JSON.stringify(result).includes(SECRET),false);g.client.dispose();
});
