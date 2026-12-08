import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAutobidExecutionControlHttp,validExecutionControlInput} from './autobid-execution-control-http.mjs';
const origin='https://desktop.invalid',connectionId=randomUUID(),productId='nad-test',actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:Date.now()+100000,generation:'fixture'};
const state={ruleId:null,ruleVersion:null,controlVersion:null,running:false,stopReason:null,startAllowed:false,blockReason:'not_configured',settingsFingerprint:null,date:new Date(Date.now()+32400000).toISOString().slice(0,10),spendWon:null,observedAtMs:null,dailyBudgetWon:null,inFlight:false,settings:null};
const body={action:'status',connectionId,productId};
const request=(value=body,headers={})=>new Request(origin+'/api/admin/execution-control',{method:'POST',headers:{origin,authorization:'Bearer fixture','content-type':'application/json',...headers},body:JSON.stringify(value)});
const fixture=(overrides={})=>createAutobidExecutionControlHttp({enabled:true,origin,verifySession:async()=>actor,allowRequest:async()=>true,store:{control:async()=>state},...overrides});
test('execution control is off by default and accepts only exact product scoped commands',async()=>{
 assert.equal((await createAutobidExecutionControlHttp()(request())).status,404);
 assert.equal(validExecutionControlInput({...body,spendWon:0}),false);assert.equal(validExecutionControlInput({...body,action:'approve'}),false);
 assert.equal(validExecutionControlInput({action:'stop',connectionId,productId,operationId:randomUUID(),ruleId:randomUUID()}),true);
 assert.equal((await fixture()(request())).status,200);
});
test('scheduled stop requires both exact nonnegative version fences while legacy stop remains supported',()=>{
 const base={action:'stop',connectionId,productId,operationId:randomUUID(),ruleId:randomUUID()};
 assert.equal(validExecutionControlInput({...base,expectedRuleVersion:2,expectedControlVersion:4}),true);
 for(const extra of [{expectedRuleVersion:2},{expectedControlVersion:4},{expectedRuleVersion:-1,expectedControlVersion:4},{expectedRuleVersion:2,expectedControlVersion:'4'},{expectedRuleVersion:2,expectedControlVersion:4,force:true}])assert.equal(validExecutionControlInput({...base,...extra}),false);
});
test('origin, bearer, rate and malformed body fail before a control operation',async()=>{
 let calls=0;const http=fixture({store:{control:async()=>{calls++;return state;}}});
 assert.equal((await http(request(body,{origin:'https://other.invalid'}))).status,403);
 assert.equal((await http(request(body,{authorization:''}))).status,401);
 assert.equal((await http(request({...body,extra:true}))).status,400);
 assert.equal((await fixture({allowRequest:async()=>false})(request())).status,429);assert.equal(calls,0);
});
test('changed session or invalid server state is not returned to a caller',async()=>{
 let calls=0;assert.equal((await fixture({verifySession:async()=>++calls===1?actor:{...actor,sessionId:randomUUID()}})(request())).status,401);
 assert.equal((await fixture({store:{control:async()=>({...state,startAllowed:true})}})(request())).status,409);
 assert.equal((await fixture({store:{control:async()=>({...state,token:'never'})}})(request())).status,409);
});
test('deadline aborts a pending control operation and returns no raw error',async()=>{
 let signal;const response=await fixture({timeoutMs:5,store:{control:async input=>{signal=input.signal;return new Promise(()=>{});}}})(request());
 assert.equal(response.status,503);assert.equal(signal.aborted,true);assert.deepEqual(await response.json(),{ok:false});
});
