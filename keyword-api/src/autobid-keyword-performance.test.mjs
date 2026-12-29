import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createKeywordPerformanceHttp,parseKeywordPerformance} from './autobid-keyword-performance.mjs';
import {openPerformanceCache} from './autobid-performance-cache.mjs';
const {installKeywordPerformanceBridge}=createRequire(import.meta.url)('../../desktop-admin/keyword-performance-bridge.cjs');
const at=Date.now(),actor={id:'11111111-1111-4111-8111-111111111111',sessionId:'22222222-2222-4222-8222-222222222222',expiresAtMs:at+60000},scope={connectionId:'33333333-3333-4333-8333-333333333333',campaignId:'cmp-one',groupId:'grp-one',productId:'nad-one'},generation='44444444-4444-4444-8444-444444444444';
const binding={ownerId:generation,...scope,customerId:'123',adAccountId:'456',connectionRevision:1,delegationGeneration:generation,authorityGeneration:generation};
const sample=[{schKeyword:'두 번째',impCnt:20,clkCnt:3,salesAmt:900,drtCrto:25},{schKeyword:'첫 번째',impCnt:50,clkCnt:0,salesAmt:0,drtCrto:null}];
function fixture(extra={}){
 const calls=[];let lookups=0;
 const options={enabled:true,origin:'https://review.invalid',verifySession:async()=>actor,verifyOperator:async()=>true,allowRequest:async()=>true,prepareTarget:async()=>true,resolveTarget:async()=>{lookups++;return binding;},getOperatorCredentials:async()=>({apiKey:'SYNTHETIC_KEY',secretKey:'SYNTHETIC_SECRET',principalCustomerId:'999'}),now:()=>at,fetcher:async(url,init)=>{calls.push({url:new URL(url),init});return new URL(url).pathname==='/ad-accounts'?Response.json({content:[{adAccountNo:456,roleName:'OWNER',adAccount:{masterCustomerId:123}}],last:true}):Response.json(sample);},...extra};
 const http=createKeywordPerformanceHttp(options),send=(input=scope,headers={})=>http(new Request('https://review.invalid/api/autobid-keyword-performance',{method:'POST',headers:{origin:options.origin,'content-type':'application/json',authorization:'Bearer synthetic',...headers},body:JSON.stringify(input)}));
 return {options,http,send,calls,get lookups(){return lookups;}};
}
test('sorts product search terms by impressions, preserves missing conversion rate and rejects ambiguous rows',()=>{
 const rows=parseKeywordPerformance(sample);assert.equal(rows[0].keyword,'첫 번째');assert.equal(rows[0].directConversionRate,null);assert.equal(rows[1].directConversionRate,25);
 for(const rows of [[...sample,sample[0]],[{...sample[0],impCnt:-1}],[{...sample[0],drtCrto:'25'}],[{schKeyword:'missing metrics'}]])assert.throws(()=>parseKeywordPerformance(rows));
});
test('actual main bridge and HTTP service compose with exact target binding; provider calls are GET only',async()=>{
 const f=fixture(),handlers=new Map(),listeners=new Set(),frame={url:'kitsadmin://ui/index.html'},webContents={mainFrame:frame,isDestroyed:()=>false},identity={actorId:actor.id,sessionId:actor.sessionId,expiresAtMs:actor.expiresAtMs,token:'synthetic'};
 const dispose=installKeywordPerformanceBridge({enabled:true,ipcMain:{handle:(k,fn)=>handlers.set(k,fn),removeHandler:k=>handlers.delete(k)},webContents,getSession:async()=>identity,subscribeSession:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},transport:(url,init)=>f.http(new Request(url,init)),now:()=>at});
 const value=await handlers.get('advertising-profiles:keywords')({sender:webContents,senderFrame:frame},scope);
 assert.equal(value.status,'ready');assert.equal(value.rows[0].keyword,'첫 번째');assert.equal(value.period,'last30days');assert.equal(value.actorId,actor.id);assert.equal(f.calls.length,2);assert.ok(f.calls.every(x=>x.init.method==='GET'));
 assert.equal(f.calls[1].url.searchParams.get('id'),'nad-one');assert.equal(f.calls[1].url.searchParams.get('statType'),'NPLA_SCH_KEYWORD');assert.equal(f.calls[1].init.headers['X-Customer'],'123');assert.doesNotMatch(JSON.stringify(value),/SYNTHETIC|token|signature|secret/i);dispose();assert.equal(handlers.size,0);assert.equal(listeners.size,0);
});
test('rejects foreign hierarchy, renderer-supplied customer and unauthenticated reads before provider access',async()=>{
 const f=fixture();assert.equal((await f.send({...scope,groupId:'grp-other'})).status,403);assert.equal(f.calls.length,0);
 assert.equal((await f.send({...scope,customerId:'999'})).status,400);assert.equal((await f.send(scope,{authorization:''})).status,401);assert.equal(f.calls.length,0);
});
test('rechecks account binding and session after provider access and discards changed authority',async()=>{
 let count=0;const f=fixture({resolveTarget:async()=>++count===3?{...binding,connectionRevision:2}:binding});assert.equal((await f.send()).status,403);
 let sessions=0;const g=fixture({verifySession:async()=>++sessions===1?actor:{...actor,sessionId:generation}});assert.equal((await g.send()).status,403);
});
test('empty provider report is a verified empty result; rate limit remains an error',async()=>{
 const empty=fixture();empty.options.fetcher;const f=fixture({fetcher:async(url)=>new URL(url).pathname==='/ad-accounts'?Response.json({content:[{adAccountNo:456,roleName:'READ_ONLY',adAccount:{masterCustomerId:123}}],last:true}):Response.json([])});
 const response=await f.send();assert.equal(response.status,200);assert.deepEqual((await response.json()).rows,[]);
 const limited=fixture({allowRequest:async()=>false});assert.equal((await limited.send()).status,429);assert.equal(limited.calls.length,0);
});

test('saved search terms survive restart while provider account access is rechecked',async t=>{
 const directory=mkdtempSync(path.join(tmpdir(),'keyword-cache-'));
 const filename=path.join(directory,'terms.sqlite');
 const start=Date.parse('2026-12-23T01:00:00Z');
 let clock=start;
 const options={now:()=>clock,verifySession:async()=>({...actor,expiresAtMs:start+3600000})};
 let cache=openPerformanceCache(filename);
 try{
  const first=fixture({...options,cache});
  assert.equal((await first.send()).status,200);
  assert.equal(first.calls.filter(call=>call.url.pathname==='/stats').length,1);
 }finally{cache.close();}
 cache=openPerformanceCache(filename);t.after(()=>{cache.close();rmSync(directory,{recursive:true,force:true});});
 clock+=5*60000;
 const repeat=fixture({...options,cache});
 const cached=await repeat.send();
 assert.equal(cached.status,200);
 assert.equal((await cached.json()).observedAtMs,start);
 assert.deepEqual(repeat.calls.map(call=>call.url.pathname),['/ad-accounts']);
 const revoked=fixture({...options,cache,resolveTarget:async()=>null});
 assert.equal((await revoked.send()).status,403);
 clock=start+15*60000;
 assert.equal((await repeat.send()).status,200);
 assert.equal(repeat.calls.filter(call=>call.url.pathname==='/stats').length,1);
});
