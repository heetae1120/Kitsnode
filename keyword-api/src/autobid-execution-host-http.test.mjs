import test from 'node:test';
import assert from 'node:assert/strict';
import {createAutobidExecutionHostHttp,validExecutionHostState} from './autobid-execution-host-http.mjs';
const origin='https://desktop.invalid',now=Date.parse('2026-12-02T03:00:00Z'),actor={id:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',generation:'33333333-3333-4333-8333-333333333333',expiresAtMs:now+10000};
const request=(body={},headers={})=>new Request(origin+'/api/admin/execution-host',{method:'POST',headers:{origin,authorization:'Bearer MAIN_ONLY','content-type':'application/json',...headers},body:JSON.stringify(body)});
const fixture=extra=>createAutobidExecutionHostHttp({enabled:true,origin,verifySession:async()=>actor,allowRequest:async()=>true,getStatus:()=>({enabled:false,state:'disabled'}),now:()=>now,...extra});
test('host status exposes only strict read-only state for a current authenticated administrator',async()=>{
 assert.equal((await createAutobidExecutionHostHttp()(request())).status,404);
 for(const state of [{enabled:false,state:'disabled'},...['idle','running','attention','stopped'].map(state=>({enabled:true,state}))]){assert.equal(validExecutionHostState(state),true);const response=await fixture({getStatus:()=>state})(request());assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true,state});assert.equal(response.headers.get('cache-control'),'no-store');}
});
test('origin, bearer, body, invalid identity and rate failure cannot read worker status',async()=>{
 let calls=0;const http=fixture({getStatus:()=>{calls++;return {enabled:true,state:'running'};}});
 assert.equal((await http(request({}, {origin:'https://other.invalid'}))).status,403);assert.equal((await http(request({}, {authorization:''}))).status,401);assert.equal((await http(request({action:'start'}))).status,400);
 assert.equal((await fixture({allowRequest:async()=>false,getStatus:()=>{calls++;}})(request())).status,429);assert.equal((await fixture({verifySession:async()=>({...actor,id:null}),getStatus:()=>{calls++;}})(request())).status,401);assert.equal(calls,0);
});
test('changed sessions, expired or reversed time, and arbitrary worker fields cannot be returned',async()=>{
 let reads=0;assert.equal((await fixture({verifySession:async()=>++reads===1?actor:{...actor,generation:actor.sessionId}})(request())).status,401);
 for(const state of [{enabled:true,state:'disabled'},{enabled:false,state:'running'},{enabled:true,state:'running',password:'PRIVATE'},{enabled:'true',state:'running'}])assert.equal((await fixture({getStatus:()=>state})(request())).status,409);
 let t=now;assert.equal((await fixture({now:()=>t,getStatus:()=>{t--;return {enabled:true,state:'running'};}})(request())).status,401);
});
test('the whole status deadline covers a pending status callback without exposing its error or retrying',async()=>{
 let signal,calls=0;const response=await fixture({timeoutMs:5,getStatus:input=>{signal=input.signal;calls++;return new Promise(()=>{});}})(request());assert.equal(response.status,503);assert.equal(signal.aborted,true);assert.equal(calls,1);assert.deepEqual(await response.json(),{ok:false});
});
