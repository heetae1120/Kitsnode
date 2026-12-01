'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {installDailyBudgetBridge,validDailyBudgetState}=require('../daily-budget-bridge.cjs');
const NOW=Date.parse('2026-12-02T03:00:00Z'),actorId='11111111-1111-4111-8111-111111111111',sessionId='22222222-2222-4222-8222-222222222222',connectionId='33333333-3333-4333-8333-333333333333',other='44444444-4444-4444-8444-444444444444';
const state=(extra={})=>({date:'2026-12-02',budgetWon:1000,spendWon:110,observedAtMs:NOW-1000,status:'under_budget',configuredRules:1,runningRules:1,stoppedRules:0,source:'cached',basis:'reported_cumulative',coverage:'unverified',dataThroughMs:null,mayBeDelayed:true,...extra});
const input={connectionId,productId:'nad-budget'};
function fixture(extra={}){
 const handlers=new Map(),mainFrame={url:'kitsadmin://ui/index.html'},webContents={mainFrame,isDestroyed:()=>false},event={sender:webContents,senderFrame:mainFrame},calls=[];let notify,session={actorId,sessionId,token:'MAIN-ONLY-SECRET',expiresAtMs:NOW+3600000};
 const options={enabled:true,ipcMain:{handle:(name,fn)=>{if(handlers.has(name))throw Error('duplicate');handlers.set(name,fn);},removeHandler:name=>handlers.delete(name)},webContents,getSession:()=>session,subscribeSession:fn=>{notify=fn;return()=>{};},serverOrigin:'https://server.invalid',requestOrigin:'https://desktop.invalid',now:()=>NOW,
  transport:async(url,init)=>{calls.push([url,init]);return Response.json({ok:true,state:state()});},...extra};
 const dispose=installDailyBudgetBridge(options);return {options,dispose,handlers,event,calls,notify:()=>notify(),setSession:s=>session=s,status:(value=input,e=event)=>handlers.get('daily-budget:status')(e,value)};
}
test('daily budget bridge is disabled by default and emits only sanitized count/status data',async()=>{
 assert.equal(typeof installDailyBudgetBridge(),'function');
 const f=fixture(),result=await f.status();assert.equal(result.status,'ready');assert.equal(result.actorId,actorId);assert.deepEqual(result.state,state());assert.equal(JSON.stringify(result).includes('MAIN-ONLY'),false);
 assert.equal(f.calls[0][0],'https://server.invalid/api/admin/daily-budget');assert.deepEqual(JSON.parse(f.calls[0][1].body),{action:'status',...input});assert.equal(f.calls[0][1].headers.authorization,'Bearer MAIN-ONLY-SECRET');assert.equal(f.calls[0][1].redirect,'error');f.dispose();assert.equal(f.handlers.size,0);
});
test('sender, top frame and exact target payload are rejected before transport',async()=>{
 const f=fixture();for(const [value,event]of [[input,{...f.event,sender:{}}],[input,{...f.event,senderFrame:{url:'kitsadmin://ui/index.html'}}],[{...input,spendWon:0},f.event],[{...input,productId:'cmp-other'},f.event],[{...input,connectionId:'bad'},f.event]])assert.deepEqual(await f.status(value,event),{status:'unavailable'});
 assert.equal(f.calls.length,0);f.dispose();
});
test('strict state preserves unknowns and rejects foreign days, incomplete source and exposed secrets',async()=>{
 assert.equal(validDailyBudgetState(state({spendWon:null,observedAtMs:null,status:'unavailable',source:'unavailable'}),NOW),true);
 assert.equal(validDailyBudgetState(state({budgetWon:null,spendWon:null,observedAtMs:null,status:'not_configured',configuredRules:0,runningRules:0,source:'unavailable'}),NOW),true);
 const invalid=[{date:'2026-12-01'},{spendWon:-1},{budgetWon:1.5},{observedAtMs:NOW+1},{observedAtMs:NOW-86400000},{coverage:'complete'},{dataThroughMs:NOW},{mayBeDelayed:false},{source:'unavailable'},{configuredRules:1001},{stoppedRules:2},{secretKey:'PRIVATE'}];
 for(const change of invalid){const f=fixture({transport:async()=>Response.json({ok:true,state:state(change)})});assert.deepEqual(await f.status(),{status:'unavailable'});f.dispose();}
 for(const data of [{ok:true,state:state(),secret:'PRIVATE'},{ok:true,state:{...state(),ownerId:actorId}}, {ok:false,state:state()}]){const f=fixture({transport:async()=>Response.json(data)});assert.deepEqual(await f.status(),{status:'unavailable'});f.dispose();}
});
test('logout, token changes and newer target requests discard earlier results',async()=>{
 let finish,signal;const f=fixture({transport:async(_url,init)=>{signal=init.signal;return new Promise(resolve=>finish=()=>resolve(Response.json({ok:true,state:state()})));}});
 const pending=f.status();await new Promise(resolve=>setImmediate(resolve));f.notify();assert.equal(signal.aborted,true);finish();assert.deepEqual(await pending,{status:'unavailable'});f.dispose();
 let replace;const changed=fixture({transport:async()=>{replace();return Response.json({ok:true,state:state()});}});replace=()=>changed.setSession({actorId,sessionId,token:'REPLACED',expiresAtMs:NOW+3600000});assert.deepEqual(await changed.status(),{status:'unavailable'});changed.dispose();
 const waiting=[];const latest=fixture({transport:async()=>new Promise(resolve=>waiting.push(resolve))});const one=latest.status();await new Promise(resolve=>setImmediate(resolve));const two=latest.status({connectionId:other,productId:'nad-new'});await new Promise(resolve=>setImmediate(resolve));waiting[1](Response.json({ok:true,state:state()}));assert.equal((await two).connectionId,other);waiting[0](Response.json({ok:true,state:state()}));assert.deepEqual(await one,{status:'unavailable'});latest.dispose();
});
test('the whole request deadline covers stalled session lookups and streaming bodies',async()=>{
 const lookup=fixture({timeoutMs:5,getSession:()=>new Promise(()=>{})});assert.deepEqual(await lookup.status(),{status:'unavailable'});assert.equal(lookup.calls.length,0);lookup.dispose();
 let cancelled=0;const streamed=fixture({timeoutMs:5,transport:async()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([123]));},cancel(){cancelled++;}}))});assert.deepEqual(await streamed.status(),{status:'unavailable'});assert.equal(cancelled,1);streamed.dispose();
});
test('oversized or malformed bodies and expired/reversed clocks fail without raw error text',async()=>{
 for(const response of [new Response('x'.repeat(16385)),new Response(new Uint8Array([255])),new Response('PRIVATE',{status:503})]){const f=fixture({transport:async()=>response});assert.deepEqual(await f.status(),{status:'unavailable'});f.dispose();}
 const f=fixture();f.setSession({actorId,sessionId,token:'MAIN',expiresAtMs:NOW});assert.deepEqual(await f.status(),{status:'unavailable'});assert.equal(f.calls.length,0);f.dispose();
 let time=NOW;const reverse=fixture({now:()=>time,transport:async()=>{time--;return Response.json({ok:true,state:state()});}});assert.deepEqual(await reverse.status(),{status:'unavailable'});reverse.dispose();
 const error=fixture({transport:async()=>{throw Error('PRIVATE password');}});assert.deepEqual(await error.status(),{status:'unavailable'});error.dispose();
});
