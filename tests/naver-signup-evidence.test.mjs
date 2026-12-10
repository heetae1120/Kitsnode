import test from 'node:test';
import assert from 'node:assert/strict';
import {signupEvidenceCodes,verifyNaverSignupEvidence} from '../supabase/functions/_shared/naver-signup-evidence.mjs';

const config={enabled:true,terms:'terms',privacyNotice:'privacy',collection:'collection',age:'age'};
const setup=(items=['terms','privacy','collection','age'])=>({providerToken:'example-token',expectedSubject:'subject',expectedClientId:'client',config,fetchImpl:async url=>Response.json(url.endsWith('/me')?{resultcode:'00',response:{id:'subject'}}:{result:'success',agreementInfos:items.map(termCode=>({termCode,clientId:'client',agreeDate:'10:30:00.000 AM 11/23/2026'}))})});

test('requires explicit enabled flag and four distinct server configured codes',()=>{
 assert.equal(signupEvidenceCodes({...config,enabled:false}),null);
 assert.equal(signupEvidenceCodes({...config,age:''}),null);
 assert.equal(signupEvidenceCodes({...config,age:'collection'}),null);
 assert.equal(signupEvidenceCodes({...config,age:' age'}),null);
 assert.deepEqual(signupEvidenceCodes(config),['terms','privacy','collection','age']);
});
test('requires separate collection and age agreement evidence',async()=>{
 for(const codes of [['terms','privacy'],['terms','privacy','collection'],['terms','privacy','age']]) {
  assert.equal((await verifyNaverSignupEvidence(setup(codes))).code,'missing_agreement');
 }
 const result=await verifyNaverSignupEvidence(setup());
 assert.equal(result.ok,true);assert.deepEqual(result.agreements.map(x=>x.termCode),['terms','privacy','collection','age']);
 assert.equal(JSON.stringify(result).includes('example-token'),false);
});
test('wrong identity, disabled configuration and upstream failures fail closed',async()=>{
 assert.equal((await verifyNaverSignupEvidence({...setup(),config:{...config,enabled:false}})).code,'configuration_unavailable');
 assert.equal((await verifyNaverSignupEvidence({...setup(),expectedSubject:'other'})).code,'identity_mismatch');
 assert.equal((await verifyNaverSignupEvidence({...setup(),fetchImpl:async()=>{throw Error('secret')}})).code,'unavailable');
});
