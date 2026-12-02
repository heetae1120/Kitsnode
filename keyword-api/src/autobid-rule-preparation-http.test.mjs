import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidRulePreparationHttp,validRulePreparationInput} from './autobid-rule-preparation-http.mjs';
import {fullWeekWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
const origin='https://desktop.invalid',id='11111111-1111-4111-8111-111111111111',actor={id,sessionId:'22222222-2222-4222-8222-222222222222',expiresAtMs:Date.now()+300000,generation:'33333333-3333-4333-8333-333333333333'},body={action:'prepare',connectionId:id,productId:'nad-test'};
const state=()=>({preparationId:id,stage:'prepared',draftGeneration:id,draftRevision:1,expiresAtMs:Date.now()+100000,observedAtMs:Date.now(),currentBid:300,ruleId:id,ruleVersion:-1,controlVersion:-1,settingsFingerprint:'a'.repeat(64),settings:{minBid:50,maxBid:1000,maxChange:100,dailyBudgetWon:1000,windows:fullWeekWindows({pcRank:1,mobileRank:2,maxBid:900}),singleWriterAgreement:true},approvalExpiresAtMaxMs:Date.now()+300000,approvalExpiresAtMs:null,running:false});
const request=(value=body,headers={})=>new Request(origin+'/api/admin/rule-preparation',{method:'POST',headers:{origin,authorization:'Bearer synthetic-token','content-type':'application/json',...headers},body:JSON.stringify(value)});
function fixture(extra={}){return createAutobidRulePreparationHttp({enabled:true,origin,verifySession:async()=>actor,allowRequest:async()=>true,store:{call:async({action})=>action==='context'?{trusted:true}:state()},readObservation:async()=>({trustedObservation:true}),...extra});}
test('strict actions reject renderer settings, baseline, evidence in prepare and implicit agreement',async()=>{
 assert.equal(validRulePreparationInput(body),true);assert.equal(validRulePreparationInput({...body,currentBid:300}),false);assert.equal(validRulePreparationInput({...body,settings:{}}),false);
 assert.equal(validRulePreparationInput({...body,action:'save',operationId:id,preparationId:id,settingsFingerprint:'a'.repeat(64),singleWriterAgreement:false}),false);
 assert.equal((await fixture()(request())).status,200);
});
test('origin, auth, malformed body and missing server context cannot reach provider or mutate',async()=>{
 let calls=0;const readObservation=async()=>{calls++;throw Error('PRIVATE');};
 assert.equal((await fixture({readObservation})(request(body,{origin:'https://foreign.invalid'}))).status,403);assert.equal((await fixture({readObservation})(request(body,{authorization:''}))).status,401);assert.equal((await fixture({readObservation})(request({...body,bid:0}))).status,400);
 assert.equal((await fixture({readObservation,store:{call:async()=>null}})(request())).status,409);assert.equal(calls,0);
});
test('deadline covers context/provider and changed session never returns saved state or raw errors',async()=>{
 let signal;assert.equal((await fixture({timeoutMs:5,readObservation:async input=>{signal=input.signal;return new Promise(()=>{});}})(request())).status,503);assert.equal(signal.aborted,true);
 let count=0;assert.equal((await fixture({verifySession:async()=>++count===1?actor:{...actor,sessionId:id}})(request())).status,401);
 const response=await fixture({readObservation:async()=>{throw Error('PRIVATE-SECRET')}})(request());assert.deepEqual(await response.json(),{ok:false});
});
