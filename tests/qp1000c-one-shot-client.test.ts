import test from 'node:test';import assert from 'node:assert/strict';import {createQp1000cOneShotClient} from '../src/lib/qp1000c-one-shot-client.mjs';
test('default off; enabled request targets fixed function and empty body',async()=>{
 assert.equal(createQp1000cOneShotClient(),undefined);let calls=0;
 const client=createQp1000cOneShotClient({enabled:true,fetcher:async(input,init)=>{calls++;assert.equal(String(input),'https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1/kitsnode-qp-once-candidate');assert.equal(init?.method,'POST');assert.equal(init?.body,'{}');assert.equal(init?.credentials,'omit');assert.equal(init?.redirect,'error');return Response.json({status:'restored',retry:'disabled',private:'ignored'})}})!;
 assert.deepEqual(await client.execute('test.token.signature',new AbortController().signal),{status:'restored',retry:'disabled'});assert.equal(calls,1);
});
test('lost, failed or malformed responses never cause a second request',async()=>{
 for(const result of [()=>{throw Error('network')},()=>new Response('',{status:503}),()=>Response.json({status:'restored',retry:'enabled'})]){
  let calls=0;const client=createQp1000cOneShotClient({enabled:true,fetcher:async()=>{calls++;return result()}})!;
  await assert.rejects(client.execute('test.token.signature',new AbortController().signal));assert.equal(calls,1);
 }
});
