import test from 'node:test';
import assert from 'node:assert/strict';
import {createMemoryShadowClient} from '../src/lib/shopping-memory-shadow-client.mjs';
import {createEphemeralShadow} from '../keyword-api/src/shopping-ephemeral-shadow-candidate.mjs';
const owner='11111111-1111-4111-8111-111111111111',connection='22222222-2222-4222-8222-222222222222',origin='https://example.test',url='https://shadow.example.test/shopping-ephemeral-shadow';
test('memory client remains off without a valid HTTPS endpoint',()=>{
 for(const value of [undefined,'http://localhost/shopping-ephemeral-shadow','https://127.0.0.1/shopping-ephemeral-shadow','https://shadow.example.test/other','https://shadow.example.test/shopping-ephemeral-shadow?x=1'])assert.equal(createMemoryShadowClient({enabled:true,url:value}),undefined);
 assert.equal(createMemoryShadowClient({enabled:false,url}),undefined);
});
test('browser client and memory core perform mock lifecycle with policy and revision checks',async()=>{
 let catalogAvailable=true;
 const handler=createEphemeralShadow({enabled:true,origin,fixed:{ownerId:owner,connectionId:connection},verifySession:async (token:string)=>token==='test.token'?{id:owner,operator:true}:null,inspect:async()=>catalogAvailable?({ok:true,currentBid:600,inherited:false}):null});
 const client=createMemoryShadowClient({enabled:true,url,fetcher:async(input,init)=>{const headers=new Headers(init?.headers);headers.set('origin',origin);return handler(new Request(input,{...init,headers}))}})!;
 const signal=new AbortController().signal,token='test.token';
 const status=async()=>{const r=await client.request({token,action:'status',signal});assert.equal(r.ok,true);if(!r.ok)throw Error('status');return r.data};
 let s=await status();assert.equal(s.consent,false);
 const mutate=async(action:'consent'|'save'|'start'|'stop'|'revoke',extra={})=>client.request({token,action,signal,instanceId:s.instanceId,operationId:crypto.randomUUID(),revision:s.revision,...extra});
 assert.equal((await mutate('consent')).ok,true);s=await status();assert.equal(s.consent,true);
 assert.equal((await mutate('save',{rule:{referenceBid:610,minBid:50,maxBid:1000,maxChange:100}})).ok,true);s=await status();
 assert.equal((await mutate('start')).ok,true);s=await status();assert.equal(s.state,'running');assert.equal(s.proposal,610);
 catalogAvailable=false;const stopped=await mutate('stop');assert.equal(stopped.ok,true);if(stopped.ok){assert.equal(stopped.data.state,'stopped');assert.equal(stopped.data.currentBid,null)}
 const revoked=await mutate('revoke');assert.equal(revoked.ok,true);if(revoked.ok)assert.equal(revoked.data.consent,false);
 catalogAvailable=true;s=await status();assert.equal(s.state,'stopped');assert.equal(s.consent,false);
});
