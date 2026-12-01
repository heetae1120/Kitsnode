import test from 'node:test';import assert from 'node:assert/strict';
import {createAutobidCoreStore} from './autobid-core-store.mjs';
const id='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',scope='33333333-3333-4333-8333-333333333333';
test('default disabled, trusted registry copied, caller cannot supply operators',async()=>{
 let calls=0;const readDashboard=async x=>{calls++;return x},arg={actor:{id,sessionId:sid},productId:scope,operators:['attacker']};assert.equal(await createAutobidCoreStore({readDashboard}).view(arg),null);assert.equal(calls,0);
 const operators=[id],store=createAutobidCoreStore({enabled:true,operators,readDashboard});operators.push(sid);const result=await store.view(arg);assert.deepEqual(result.operators,[id]);result.operators.push(sid);assert.deepEqual((await store.view(arg)).operators,[id]);assert.equal(await store.stop(arg),null);assert.equal(await store.save(arg),null);assert.equal(await store.view({...arg,actor:{id:'bad',sessionId:sid}}),null);
});
