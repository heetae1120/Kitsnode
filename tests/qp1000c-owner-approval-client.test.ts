import test from 'node:test';import assert from 'node:assert/strict';import {createQp1000cOwnerApprovalClient} from '../src/lib/qp1000c-owner-approval-client.mjs';
test('default off sends nothing and enabled client fixes destination and approval payload',async()=>{
 assert.equal(createQp1000cOwnerApprovalClient(),undefined);let called=0;
 const client=createQp1000cOwnerApprovalClient({enabled:true,fetcher:async(input,init)=>{called++;assert.match(String(input),/^https:\/\/bjpguxwqxlsteektkhwf\.supabase\.co\/functions\/v1\/kitsnode-qp-approval-candidate$/);assert.deepEqual(JSON.parse(String(init?.body)),{action:'approve',accepted:true,policyVersion:'qp1000c-one-shot-v1',policyDigest:'3743e082231960158147bcd53caec38815f3aa9b87661155d3dcf9c22d138050'});assert.equal(init?.credentials,'omit');assert.equal(init?.redirect,'error');return Response.json({status:'approved',expiresAt:'2026-11-29T12:10:00Z',extra:'ignored'})}})!;
 assert.deepEqual(await client.request('test.token.signature','approve',new AbortController().signal),{status:'approved',expiresAt:'2026-11-29T12:10:00Z'});assert.equal(called,1);
});
test('failure or malformed response is uncertain and never retried automatically',async()=>{
 let calls=0;const client=createQp1000cOwnerApprovalClient({enabled:true,fetcher:async()=>{calls++;return Response.json({status:'approved'},{status:200})}})!;
 await assert.rejects(client.request('test.token.signature','approve',new AbortController().signal),/outcome_unknown/);assert.equal(calls,1);
});
