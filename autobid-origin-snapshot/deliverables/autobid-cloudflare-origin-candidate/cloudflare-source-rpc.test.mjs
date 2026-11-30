import test from 'node:test';
import assert from 'node:assert/strict';
import {createCloudflareMockSourceClient} from './cloudflare-source-rpc.mjs';
import {createFormalMockObserver} from '../../keyword-api/src/autobid-formal-monitor-reader-candidate.mjs';
import {createAutobidCronTick} from '../../keyword-api/src/autobid-cron-tick-candidate.mjs';

const id='11111111-1111-4111-8111-111111111111';
const secret='x'.repeat(48);
function fixture({failMark=false}={}){
 const calls=[];
 const delegate={async rpc(name,args){calls.push({name,args});return {data:!failMark,error:false}}};
 const client=createCloudflareMockSourceClient({enabled:true,delegate});
 const observe=createFormalMockObserver({serviceClient:client,invocationId:id});
 const handler=createAutobidCronTick({enabled:true,secret,listCandidates:async()=>[],run:async()=>{throw Error('no run expected')},observe});
 const req=token=>new Request('https://example.invalid/mock',{method:'GET',headers:{authorization:`Bearer ${token}`}});
 return {calls,client,handler,req};
}
test('disabled by default and forbids unlisted RPCs or caller-provided source',async()=>{
 let calls=0;const delegate={rpc:async()=>{calls++;return {data:true,error:false}}};
 assert.equal((await createCloudflareMockSourceClient({delegate}).rpc('kits_formal_mock_claim',{})).error,true);
 const c=createCloudflareMockSourceClient({enabled:true,delegate});
 assert.equal((await c.rpc('kits_formal_cf_mock_observe',{})).error,true);
 assert.equal((await c.rpc('untrusted_rpc',{})).error,true);
 assert.equal((await c.rpc('kits_formal_mock_observe',{p_invocation:id,p_event:'tick_started',p_status:null,p_count:0,source:'other'})).error,true);
 assert.equal(calls,0);
});
test('authentication precedes fixed-source observation; stopped mock reports idle',async()=>{
 const f=fixture();assert.equal((await f.handler(f.req('z'.repeat(48)))).status,401);assert.equal(f.calls.length,0);
 const res=await f.handler(f.req(secret));assert.equal(res.status,200);assert.deepEqual(await res.json(),{status:'idle'});
 assert.deepEqual(f.calls.map(c=>c.name),['kits_formal_cf_mock_observe','kits_formal_cf_mock_observe']);
 assert.deepEqual(f.calls.map(c=>c.args.p_event),['tick_started','tick_finished']);
 assert.equal(f.calls[1].args.p_status,'idle');
 assert.deepEqual(Object.keys(f.calls[0].args).sort(),['p_count','p_event','p_invocation','p_status']);
});
test('origin recording failure fails closed instead of pretending success',async()=>{
 const f=fixture({failMark:true});const res=await f.handler(f.req(secret));assert.equal(res.status,503);
 assert.deepEqual(await res.json(),{status:'observation_unavailable'});assert.equal(f.calls.length,1);
});
test('other fixed mock operations pass through but no live writer is added',async()=>{
 const f=fixture();await f.client.rpc('kits_formal_mock_claim',{p_claim:id});
 assert.equal(f.calls[0].name,'kits_formal_mock_claim');
 assert.equal((await f.client.rpc('kits_formal_live_write',{})).error,true);
});
