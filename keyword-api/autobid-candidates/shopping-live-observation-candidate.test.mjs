import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveBidObservationCandidate} from './shopping-live-observation-candidate.mjs';

const ruleId='11111111-1111-4111-8111-111111111111',connectionId='22222222-2222-4222-8222-222222222222';
function fixture(){
 const row={ruleId,ruleRevision:4,controlGeneration:2,ruleGeneration:3,connectionId,connectionRevision:7,customerId:'123',campaignId:'cmp-1',groupId:'grp-1',productId:'nad-1',liveAuthorized:true};
 let calls=0,records=[];const deps={enabled:true,now:()=>1000,loadAuthorizedRule:async()=>{calls++;return {...row}},readSnapshot:async x=>({...x,campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:600,observedAt:1000}),storeObservation:async x=>{records.push(x);return true}};
 return {row,deps,records,calls:()=>calls,run:()=>createLiveBidObservationCandidate(deps)({ruleId,ruleRevision:4})};
}
test('default off never loads a rule or reads a provider',async()=>{const f=fixture();f.deps.enabled=false;assert.deepEqual(await f.run(),{ok:false,reason:'disabled'});assert.equal(f.calls(),0)});
test('uses only server-authorized target and provider amount, ignoring client supplied amount',async()=>{const f=fixture();const run=createLiveBidObservationCandidate(f.deps);assert.deepEqual(await run({ruleId,ruleRevision:4,bid:1000}),{ok:true});assert.equal(f.records[0].bid,600);assert.equal(f.records[0].connectionRevision,7);assert.equal(f.calls(),2)});
test('rejects changed authority, stop generation or target before storage',async()=>{for(const key of ['connectionRevision','ruleRevision','controlGeneration','ruleGeneration','productId','liveAuthorized']){const f=fixture();let n=0;f.deps.loadAuthorizedRule=async()=>{n++;return n===1?{...f.row}:{...f.row,[key]:key==='productId'?'nad-2':key==='liveAuthorized'?false:99}};assert.notEqual((await f.run()).ok,true);assert.equal(f.records.length,0)}});
test('blocks inherited, inactive, foreign, stale or invalid provider snapshots',async()=>{for(const mutation of [{useGroupBid:true},{naverAutoBidInactive:false},{productActive:false},{customerId:'456'},{bid:605},{observedAt:999},{observedAt:1001}]){const f=fixture(),read=f.deps.readSnapshot;f.deps.readSnapshot=async x=>({...await read(x),...mutation});assert.equal((await f.run()).reason,'snapshot_invalid');assert.equal(f.records.length,0)}});
test('fails closed on slow reads, clock reversal, transaction rejection and provider errors',async()=>{for(const times of [[1000,31001],[1000,999],[1000,1000,31001]]){const f=fixture();let i=0;f.deps.now=()=>times[Math.min(i++,times.length-1)];assert.notEqual((await f.run()).ok,true);assert.equal(f.records.length,0)}const f=fixture();f.deps.storeObservation=async()=>false;assert.equal((await f.run()).reason,'not_stored');const g=fixture();g.deps.readSnapshot=async()=>{throw Error('secret provider detail')};assert.deepEqual(await g.run(),{ok:false,reason:'unavailable'})});
