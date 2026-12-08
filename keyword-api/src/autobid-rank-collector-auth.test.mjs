import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createRankCollectorSigner,createRankCollectorEnvelopeVerifier,verifyRankCollectorEnvelope,validRankCollectorChallenge,validRankCollectorCapture} from './autobid-rank-collector-auth.mjs';

const NOW=Date.parse('2026-12-04T01:00:30Z'),SECRET=Buffer.alloc(32,7).toString('base64url'),collectorId='windows:rank.collector-1';
const challenge=()=>({id:'11111111-1111-4111-8111-111111111111',nonce:Buffer.alloc(32,4).toString('base64url'),collectorId,connectionId:'22222222-2222-4222-8222-222222222222',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',profileId:'33333333-3333-4333-8333-333333333333',profileRevision:4,keyword:'리큐엠 보조배터리',device:'PC',surface:'SHOPPING_SEARCH',bid:200,issuedAtMs:NOW-30000,expiresAtMs:NOW+60000,sourceContract:'naver_shopping_dom_shp_v1'});
const capture=()=>({ok:true,status:'observed',sourceContract:'naver_shopping_dom_shp_v1',keyword:'리큐엠 보조배터리',device:'PC',surface:'SHOPPING_SEARCH',page:1,observedAtMs:NOW-1000,coverage:'rendered_dom_only',complete:false,searchedThroughRank:2,ads:[{adId:'nad-one',rank:1,slotRank:1,shoppingProductId:'123456789'},{adId:'nad-two',rank:2,slotRank:3,shoppingProductId:'223456789'}]});
function fixture({clock=()=>NOW,secret=()=>SECRET}={}){const native=capture(),owned=new WeakSet([native]);return {native,signer:createRankCollectorSigner({collectorId,getSecret:secret,ownsSnapshot:x=>owned.has(x),now:clock})};}

// Native JSON replacer supplies an independent canonicalization reference. It
// sorts all object names while retaining array order and Unicode verbatim.
function referenceSignature(envelope){const names=new Set();function collect(x){if(x&&typeof x==='object'){if(!Array.isArray(x))Object.keys(x).forEach(k=>names.add(k));Object.values(x).forEach(collect);}}collect(envelope);return createHmac('sha256',Buffer.from(SECRET,'base64url')).update(JSON.stringify(envelope,[...names].sort()),'utf8').digest('base64url');}

test('native owned snapshots sign with a canonical SHA256 HMAC and verify without exposing keys',async()=>{
 const {native,signer}=fixture(),c=challenge(),signed=await signer.sign({challenge:c,capture:native});assert.equal(signed.ok,true);assert.equal(signed.signature,referenceSignature({challenge:c,capture:native}));assert.match(signed.signature,/^[A-Za-z0-9_-]{43}$/);assert.equal(Object.isFrozen(signed),true);
 const reverse=Object.fromEntries(Object.entries(c).reverse());assert.deepEqual(await signer.sign({challenge:reverse,capture:native}),signed);
 const result=await verifyRankCollectorEnvelope({challenge:c,capture:native,signature:signed.signature,getCollectorSecret:async id=>{assert.equal(id,collectorId);return SECRET;},now:()=>NOW});assert.deepEqual(result,{ok:true,collectorId,challengeId:c.id});assert.equal(JSON.stringify(result).includes(SECRET),false);assert.equal(JSON.stringify(signed).includes(SECRET),false);
 const verify=createRankCollectorEnvelopeVerifier({getCollectorSecret:async()=>SECRET,now:()=>NOW});assert.equal(await verify({challenge:c,capture:native,signature:signed.signature}),true);assert.equal(await verify({challenge:c,capture:native,signature:signed.signature,receipt:'renderer'}),false);
 // Replay prevention belongs to the atomic database consumer, not this helper.
 assert.equal(await verify({challenge:c,capture:native,signature:signed.signature}),true);
});
test('a JSON copy, unowned object, foreign collector or extra native fields cannot be signed',async()=>{
 const {native,signer}=fixture();for(const candidate of [structuredClone(native),capture(),{...native,receipt:'renderer'}])assert.equal((await signer.sign({challenge:challenge(),capture:candidate})).reason,'untrusted_capture');
 assert.equal((await signer.sign({challenge:{...challenge(),collectorId:'other'},capture:native})).reason,'invalid_envelope');assert.equal((await signer.sign({challenge:challenge(),capture:native,secret:SECRET})).reason,'untrusted_capture');
 const malformed={...native,complete:true},bad=createRankCollectorSigner({collectorId,getSecret:async()=>SECRET,ownsSnapshot:x=>x===malformed,now:()=>NOW});assert.equal((await bad.sign({challenge:challenge(),capture:malformed})).reason,'invalid_envelope');
});
test('every scope, revision, bid, nonce and rank field is bound to the signature',async()=>{
 const {native,signer}=fixture(),c=challenge(),{signature}=await signer.sign({challenge:c,capture:native});
 const patches=[{id:'44444444-4444-4444-8444-444444444444'},{nonce:Buffer.alloc(32,8).toString('base64url')},{collectorId:'another'},{connectionId:'44444444-4444-4444-8444-444444444444'},{campaignId:'cmp-two'},{groupId:'grp-two'},{productId:'nad-two'},{profileId:'44444444-4444-4444-8444-444444444444'},{profileRevision:5},{bid:210},{issuedAtMs:c.issuedAtMs+1},{expiresAtMs:c.expiresAtMs-1}];
 for(const patch of patches)assert.equal((await verifyRankCollectorEnvelope({challenge:{...c,...patch},capture:native,signature,getCollectorSecret:async()=>SECRET,now:()=>NOW})).ok,false,JSON.stringify(patch));
 const changed=structuredClone(native);changed.ads[0].shoppingProductId='123456788';assert.equal((await verifyRankCollectorEnvelope({challenge:c,capture:changed,signature,getCollectorSecret:async()=>SECRET,now:()=>NOW})).reason,'signature_invalid');
 const wrongDigest=Buffer.alloc(32,9).toString('base64url');assert.equal((await verifyRankCollectorEnvelope({challenge:c,capture:native,signature:wrongDigest,getCollectorSecret:async()=>SECRET,now:()=>NOW})).reason,'signature_invalid');
});
test('challenge/capture validation rejects unbounded TTL, malformed nonce, duplicate ads, coverage lies and unknown fields',()=>{
 assert.equal(validRankCollectorChallenge(challenge()),true);assert.equal(validRankCollectorCapture(capture()),true);
 for(const patch of [{nonce:'x'.repeat(42)},{nonce:Buffer.alloc(32,4).toString('base64')},{collectorId:'bad/id'},{profileRevision:0},{bid:201},{issuedAtMs:NaN},{expiresAtMs:challenge().issuedAtMs+120001},{expiresAtMs:challenge().issuedAtMs},{device:'MOBILE'},{surface:'INTEGRATED_SEARCH'},{sourceContract:'other'},{secret:SECRET}])assert.equal(validRankCollectorChallenge({...challenge(),...patch}),false);
 for(const patch of [{complete:true},{page:2},{searchedThroughRank:1},{ads:[]},{ads:[capture().ads[0],capture().ads[0]]},{ads:[capture().ads[1],capture().ads[0]]},{ads:[{...capture().ads[0],url:'https://ad.click'}]},{cookie:'secret'},{observedAtMs:Infinity}])assert.equal(validRankCollectorCapture({...capture(),...patch}),false);
});
test('freshness is checked against issue/expiry/observation boundaries and again after secret lookup',async()=>{
 const cases=[{now:NOW+60001},{now:NOW-30001},{captureTime:NOW-30001},{captureTime:NOW+1},{captureTime:NOW-2000,maxAgeMs:1000}];
 for(const entry of cases){const native={...capture(),...(entry.captureTime===undefined?{}:{observedAtMs:entry.captureTime})},signer=createRankCollectorSigner({collectorId,getSecret:async()=>SECRET,ownsSnapshot:x=>x===native,now:()=>entry.now??NOW,maxAgeMs:entry.maxAgeMs??120000});assert.equal((await signer.sign({challenge:challenge(),capture:native})).reason,'capture_not_fresh');}
 let clock=NOW,release,entered;const begun=new Promise(resolve=>entered=resolve),held=new Promise(resolve=>release=resolve),f=fixture({clock:()=>clock,secret:async()=>{entered();await held;return SECRET;}});const pending=f.signer.sign({challenge:challenge(),capture:f.native});await begun;clock=NOW+60001;release();assert.equal((await pending).reason,'capture_not_fresh');
 const good=fixture(),signed=await good.signer.sign({challenge:challenge(),capture:good.native});clock=NOW;const verifier=verifyRankCollectorEnvelope({challenge:challenge(),capture:good.native,signature:signed.signature,getCollectorSecret:async()=>{clock=NOW+60001;return SECRET;},now:()=>clock});assert.equal((await verifier).reason,'capture_not_fresh');
});
test('inputs are snapshotted before asynchronous key retrieval',async()=>{
 let entered,release;const begun=new Promise(resolve=>entered=resolve),held=new Promise(resolve=>release=resolve),f=fixture({secret:async()=>{entered();await held;return SECRET;}}),c=challenge(),before=structuredClone({challenge:c,capture:f.native});const pending=f.signer.sign({challenge:c,capture:f.native});await begun;c.bid=300;f.native.ads[0].shoppingProductId='999';release();const signed=await pending;assert.equal(signed.ok,true);assert.equal(signed.signature,referenceSignature(before));assert.equal((await verifyRankCollectorEnvelope({...before,signature:signed.signature,getCollectorSecret:async()=>SECRET,now:()=>NOW})).ok,true);
});
test('invalid or unavailable secret/signature/clock data returns sanitized failures',async()=>{
 for(const secret of [undefined,null,'not-a-secret',Buffer.alloc(31).toString('base64url'),Buffer.alloc(32).toString('base64'),SECRET+'=']){const f=fixture({secret:async()=>secret});assert.equal((await f.signer.sign({challenge:challenge(),capture:f.native})).reason,'collector_unavailable');}
 const f=fixture({secret:async()=>{throw Error('PRIVATE_KEY:'+SECRET);}});const result=await f.signer.sign({challenge:challenge(),capture:f.native});assert.deepEqual(result,{ok:false,reason:'collector_unavailable'});assert.equal(JSON.stringify(result).includes(SECRET),false);
 for(const signature of ['',SECRET+'=',Buffer.alloc(31).toString('base64url')])assert.equal((await verifyRankCollectorEnvelope({challenge:challenge(),capture:capture(),signature,getCollectorSecret:async()=>SECRET,now:()=>NOW})).reason,'invalid_envelope');
 const badClock=fixture({clock:()=>{throw Error('private clock detail');}});assert.equal((await badClock.signer.sign({challenge:challenge(),capture:badClock.native})).reason,'capture_not_fresh');
});
