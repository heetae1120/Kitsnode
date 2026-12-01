import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidPerformanceHistoryStore} from './autobid-performance-history-store.mjs';
test('history defaults disabled without a pool, and invalid dependencies are rejected without connecting',async()=>{
 const store=createAutobidPerformanceHistoryStore();assert.equal(await store.saveDay(),null);assert.equal(await store.readDays(),null);assert.equal(await store.purgeExpired(),null);
 assert.throws(()=>createAutobidPerformanceHistoryStore({enabled:true}),/invalid_dependencies/);
 let calls=0;const enabled=createAutobidPerformanceHistoryStore({enabled:true,pool:{connect:async()=>{calls++;throw Error('private')}},trustedAdminActorId:'11111111-1111-4111-8111-111111111111'});
 assert.equal(await enabled.saveDay({result:{token:'private'}}),null);assert.equal(await enabled.readDays({since:'bad'}),null);assert.equal(await enabled.purgeExpired({limit:1001}),null);assert.equal(calls,0);
});
