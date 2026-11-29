import test from 'node:test';
import assert from 'node:assert/strict';
import {createHourlyBidLoop} from './hourly-bid-loop.mjs';

const H=3600000,MIN=60000;
function fixture({at=9*H,run=()=>({status:'applied'})}={}){
 let clock=at,entry=null;const calls=[];
 const loop=createHourlyBidLoop({clock:()=>clock,
  queue(fn,delay){entry={fn,delay};return entry},cancel(){entry=null},
  run(t){calls.push(t);return run(t)}
 });
 return {loop,calls,set:ms=>{clock=ms},delay:()=>entry?.delay,
  async wake(){const {fn}=entry;entry=null;fn();await new Promise(resolve=>setImmediate(resolve))}
 };
}
test('does not start implicitly; runs once each hour and stops on command',async()=>{
 const f=fixture();assert.equal(f.delay(),undefined);assert.deepEqual(f.calls,[]);
 assert.equal(f.loop.start(),true);assert.equal(f.loop.start(),false);await f.wake();
 assert.deepEqual(f.calls,[9*H]);assert.equal(f.delay(),H);
 f.set(10*H);await f.wake();assert.deepEqual(f.calls,[9*H,10*H]);
 f.loop.stop();assert.equal(f.delay(),undefined);
});
test('a delayed timer or restart does not replay missed slots',async()=>{
 const f=fixture({at:9*H+15*MIN});f.loop.start();await f.wake();
 assert.deepEqual(f.calls,[]);assert.equal(f.delay(),45*MIN);
 f.set(12*H+MIN);await f.wake();assert.deepEqual(f.calls,[12*H+MIN]);
 f.loop.stop();f.loop.start();await f.wake();assert.deepEqual(f.calls,[12*H+MIN]);
});
test('requires manual attention after an uncertain result',async()=>{
 const f=fixture({run:()=>({status:'needs_review'})});f.loop.start();await f.wake();
 assert.equal(f.loop.isActive(),false);assert.equal(f.delay(),undefined);
});
