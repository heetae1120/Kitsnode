import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAutobidGroupAdvertisingHttp} from './autobid-group-advertising-http.mjs';
test('group ad HTTP authenticates exact scope, strips private provider fields and reports only observed eligibility',async()=>{
 const origin='https://admin.example.invalid',now=Date.now(),actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:now+60000},scope={connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'};let reads=0,changes=0;
 const value={ok:true,status:'observed',...scope,groupEnabled:true,groupStatus:'ELIGIBLE',campaignEnabled:true,campaignStatus:'CAMPAIGN_PERIOD_END',adEnabled:true,adStatus:'ELIGIBLE',servingEligible:false,automationRunning:false,inFlight:false,fetchedAtMs:now,fingerprint:'a'.repeat(64),writeEnabled:true,secretKey:'DO_NOT_RETURN'};
 const handle=createAutobidGroupAdvertisingHttp({enabled:true,origin,now:()=>now,verifySession:async()=>actor,verifyOperator:async()=>true,allowRequest:async()=>true,prepareTarget:async()=>true,provider:{read:async input=>{reads++;assert.equal(input.actor.id,actor.id);return value;},change:async()=>{changes++;return {ok:false,status:'blocked',reason:'automation_stop_required'};}}});
 const send=(body,auth=true)=>handle(new Request(origin+'/api/autobid-group-advertising',{method:'POST',headers:{origin,'content-type':'application/json',...(auth?{authorization:'Bearer synthetic'}:{})},body:JSON.stringify(body)}));
 assert.equal((await send({action:'read',...scope},false)).status,401);assert.equal((await send({action:'read',...scope,binding:{}})).status,400);assert.equal(reads,0);
 const response=await send({action:'read',...scope});assert.equal(response.status,200);const data=await response.json();assert.equal(data.servingEligible,false);assert.equal(JSON.stringify(data).includes('DO_NOT_RETURN'),false);assert.equal(Object.hasOwn(data,'secretKey'),false);
 const blocked=await send({action:'update',...scope,operationId:randomUUID(),expectedEnabled:true,expectedFingerprint:data.fingerprint,enabled:false});assert.equal(blocked.status,409);assert.equal((await blocked.json()).reason,'automation_stop_required');assert.equal(changes,1);
});

test('HTTP accepts only an explicit ad target and forwards it through authenticated scope',async()=>{
 const {validGroupAdvertisingInput}=await import('./autobid-group-advertising-http.mjs');
 const input={action:'update',connectionId:randomUUID(),campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one',operationId:randomUUID(),expectedEnabled:false,expectedFingerprint:'a'.repeat(64),enabled:true,target:'ad'};
 assert.equal(validGroupAdvertisingInput(input),true);for(const target of ['campaign','group','all',null])assert.equal(validGroupAdvertisingInput({...input,target}),false);assert.equal(validGroupAdvertisingInput({...input,apiKey:'injected'}),false);
 const origin='https://admin.example.invalid',now=Date.now(),actor={id:randomUUID(),sessionId:randomUUID(),expiresAtMs:now+60000};let received;
 const handle=createAutobidGroupAdvertisingHttp({enabled:true,origin,now:()=>now,verifySession:async()=>actor,verifyOperator:async()=>true,allowRequest:async()=>true,provider:{read:async()=>null,change:async x=>{received=x;return {ok:false,status:'blocked',reason:'automation_stop_required'};}}});
 const response=await handle(new Request(origin+'/api/autobid-group-advertising',{method:'POST',headers:{origin,'content-type':'application/json',authorization:'Bearer synthetic'},body:JSON.stringify(input)}));assert.equal(response.status,409);assert.equal(received.target,'ad');assert.equal(received.productId,'nad-one');assert.equal(received.actor.id,actor.id);
});
