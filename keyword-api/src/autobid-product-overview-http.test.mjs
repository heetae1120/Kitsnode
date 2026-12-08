import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidProductDraftHttp} from './autobid-product-draft-http.mjs';
const actor='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',connection='33333333-3333-4333-8333-333333333333',origin='https://admin.example.invalid';
test('registered overview validates exact read scope and rejects duplicates, changed session and changing rows without writes',async()=>{
 let calls=0,checks=0,mode='ready';const expiresAtMs=Date.now()+60000;
 const item={productId:'nad-one',campaignId:'cmp-one',groupId:'grp-one',settings:null};
 const handle=createAutobidProductDraftHttp({enabled:true,origin,verifySession:async()=>({id:actor,sessionId:mode==='session_changed'&&++checks>1?connection:session,expiresAtMs}),verifyOperator:async()=>true,allowRequest:async()=>true,store:{read:()=>{throw Error('unexpected individual read')},save:()=>{throw Error('unexpected write')},list:async input=>{
  calls++;assert.deepEqual(input,{actor:{id:actor,sessionId:session,expiresAtMs},connectionId:connection});
  return {ok:true,items:mode==='duplicate'?[item,item]:mode==='changed'&&calls%2===0?[]:[item]};
 }}});
 const send=body=>handle(new Request(origin+'/api/autobid-product-drafts',{method:'POST',headers:{origin,authorization:'Bearer synthetic','content-type':'application/json'},body:JSON.stringify(body)}));
 const body={action:'list',connectionId:connection};let result=await send(body);assert.equal(result.status,200);assert.deepEqual(await result.json(),{ok:true,items:[item]});assert.equal(calls,2);
 assert.equal((await send({...body,customerId:'999'})).status,400);assert.equal(calls,2);
 mode='duplicate';assert.equal((await send(body)).status,409);
 mode='session_changed';checks=0;assert.equal((await send(body)).status,401);
 mode='changed';calls=0;assert.equal((await send(body)).status,409);
});
