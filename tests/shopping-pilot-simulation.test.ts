import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateShoppingPilot} from '../src/lib/shopping-pilot-simulation.mjs';

test('simulation applies the chosen bounds and maximum step without execution',()=>{
 assert.deepEqual(simulateShoppingPilot({current:600,reference:1000,min:50,max:900,change:100}),{ok:true,current:600,proposed:700,execution:'disabled'});
 assert.equal(simulateShoppingPilot({current:600,reference:50,min:100,max:900,change:100}).proposed,500);
});
test('invalid limits and current bids outside bounds stop without a proposal',()=>{
 for(const input of [{current:600,reference:100,min:700,max:900,change:100},{current:600,reference:100,min:50,max:900,change:55},{current:600,reference:100,min:900,max:50,change:100}]){
  const result=simulateShoppingPilot(input);assert.equal(result.ok,false);assert.equal(result.execution,'disabled');assert.equal(result.proposed,undefined);
 }
});
