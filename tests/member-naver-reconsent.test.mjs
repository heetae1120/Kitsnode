import test from 'node:test';
import assert from 'node:assert/strict';
import {claimNaverReconsent,clearNaverReconsent,consentCheckWithDeadline} from '../src/lib/member-naver-reconsent.mjs';
function storage(){const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}}
test('allows only one automatic attempt per account and tab until expiry',()=>{
 const s=storage(),t=1000000;assert.equal(claimNaverReconsent(s,'a',t),true);assert.equal(claimNaverReconsent(s,'a',t+1),false);assert.equal(claimNaverReconsent(s,'b',t+2),true);assert.equal(claimNaverReconsent(s,'a',t+3),false);assert.equal(claimNaverReconsent(storage(),'a',t+4),true);assert.equal(claimNaverReconsent(s,'a',t+600001),true);
 clearNaverReconsent(s,'a');assert.equal(claimNaverReconsent(s,'a',t+600002),true);
});
test('unavailable storage never initiates a potentially looping redirect',()=>{assert.equal(claimNaverReconsent(null,'a'),false);assert.equal(claimNaverReconsent({getItem(){throw Error()}},'a'),false);assert.equal(claimNaverReconsent({getItem(){return null},setItem(){}},'a'),false)});
test('a slow or failed consent lookup returns an unavailable result',async()=>{
 assert.deepEqual(await consentCheckWithDeadline(()=>new Promise(()=>{}),10),{ok:false});
 assert.deepEqual(await consentCheckWithDeadline(async()=>{throw Error('network')},10),{ok:false});
 assert.deepEqual(await consentCheckWithDeadline(async()=>({ok:true,accepted:true}),10),{ok:true,accepted:true});
});
