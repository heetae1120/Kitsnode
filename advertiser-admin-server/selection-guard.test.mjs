import test from 'node:test';
import assert from 'node:assert/strict';
import {createSelectionGuard} from '../advertiser-admin-web/selection-guard.mjs';
test('late company response and stale edit cannot survive A to B to A or sign out', async()=>{
  const scope=createSelectionGuard();scope.select('A');const old=scope.capture();
  let resolveA;const requestA=new Promise(resolve=>{resolveA=resolve;});
  const shown=[];const receiveA=requestA.then(value=>{if(scope.current(old))shown.push(value);});
  scope.select('B');scope.select('A');resolveA('A old');await receiveA;
  assert.deepEqual(shown,[]);assert.equal(scope.current(old),false);
  const fresh=scope.capture();assert.equal(scope.current(fresh),true);
  scope.select('');assert.equal(scope.current(fresh),false);
});
