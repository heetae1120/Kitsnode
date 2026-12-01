import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidDailyBudgetStore} from './autobid-daily-budget-store.mjs';
test('reported budget store is inert by default and rejects malformed inputs before opening a connection',async()=>{
 const disabled=createAutobidDailyBudgetStore();assert.equal(await disabled.readState({}),null);assert.equal(await disabled.enforceCached({}),null);assert.equal(await disabled.recordObservation({}),null);
 let calls=0;const store=createAutobidDailyBudgetStore({enabled:true,trustedAdminActorId:'11111111-1111-4111-8111-111111111111',pool:{connect:async()=>{calls++;throw Error('PRIVATE');}}});
 assert.equal(await store.readState({actor:{},binding:{}}),null);assert.equal(await store.recordObservation({}),null);assert.equal(calls,0);
});
