import test from 'node:test';
import assert from 'node:assert/strict';
import {createReviewedWithdrawal,requestReviewedWithdrawal} from '../supabase/functions/kitsnode-member-withdraw/reviewed-service.mjs';
const uid='11111111-1111-4111-8111-111111111111';
test('only the reviewed RPC is called, with just the authorized subject',async()=>{
 const calls=[];const service=createReviewedWithdrawal({supabase:{rpc:async(...args)=>{calls.push(args);return {data:'complete'}}}});
 assert.deepEqual(await service(uid),{status:'complete'});
 assert.deepEqual(calls,[['kits_customer_withdraw_reviewed',{p_subject:uid}]]);
 assert.deepEqual(await service('invalid'),{status:'pending'});
 assert.equal(calls.length,1);
});
test('missing migration, missing review and uncertain result never call legacy deletion',async()=>{
 for(const response of [{error:{code:'PGRST202'}},{data:'retention_review_required'},{data:'configuration_unavailable'}]){
  const calls=[];const service=createReviewedWithdrawal({supabase:{rpc:async name=>{calls.push(name);return response;}}});
  assert.deepEqual(await service(uid),{status:'pending'});
  assert.deepEqual(calls,['kits_customer_withdraw_reviewed']);
 }
 assert.equal(await requestReviewedWithdrawal({rpc:async()=>{throw Error('transport')}},uid),'pending');
});
