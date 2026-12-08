import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createNaverCampaignBudgetProvider,validCampaignBudget} from './autobid-campaign-budget-provider.mjs';
const ids={actor:'00000000-0000-4000-8000-000000000001',session:'00000000-0000-4000-8000-000000000002',connection:'00000000-0000-4000-8000-000000000003',owner:'00000000-0000-4000-8000-000000000004',delegation:'00000000-0000-4000-8000-000000000005',authority:'00000000-0000-4000-8000-000000000006',operation:'00000000-0000-4000-8000-000000000007'};
const actor={id:ids.actor,sessionId:ids.session,expiresAtMs:1000000};
const input={actor,connectionId:ids.connection,campaignId:'cmp-budget'};
const credentials={apiKey:'test-key',secretKey:'test-secret',principalCustomerId:'123'};
function fixture(options={}){
 let binding={ownerId:ids.owner,connectionId:ids.connection,customerId:'456',adAccountId:'789',connectionRevision:1,delegationGeneration:ids.delegation,authorityGeneration:ids.authority,readAllowed:true,writeAllowed:true};
 let budget={useDailyBudget:true,dailyBudget:10000},role='MASTER',state=null,readCount=0,nowMs=100000;
 const calls=[],journalCalls=[];
 const journal={
  async reserve(q){journalCalls.push(['reserve',q]);if(state)return {ok:true,state,replayed:true};state='reserved';return {ok:true,state,replayed:false};},
  async consume(q){journalCalls.push(['consume',q]);if(state!=='reserved')return {ok:false};state='sending';if(options.consumeThrows)throw Error('db timeout');return {ok:true,consumed:true};},
  async finish(q){journalCalls.push(['finish',q]);state=q.outcome;return {ok:true};}
 };
 const fetcher=async(url,request)=>{
  calls.push({url:String(url),...request});
  const path=new URL(url).pathname;
  if(path==='/ad-accounts'){if(options.revokeOnMap)binding={...binding,writeAllowed:false,connectionRevision:binding.connectionRevision+1};return Response.json({content:[{adAccountNo:'789',roleName:role,adAccount:{masterCustomerId:'456'}}],last:true});}
  assert.equal(path,'/ncc/campaigns/cmp-budget');
  if(request.method==='PUT'){
   if(options.failPut)throw Error('secret raw error must not leak');
   assert.equal(new URL(url).searchParams.get('fields'),'budget');
   assert.equal(request.headers['X-Customer'],'456');
   assert.equal(request.headers['X-Signature'],createHmac('sha256',credentials.secretKey).update(`${nowMs}.PUT.${path}`).digest('base64'));
   const sent=JSON.parse(request.body);assert.deepEqual(Object.keys(sent).sort(),['dailyBudget','nccCampaignId','useDailyBudget']);budget={useDailyBudget:sent.useDailyBudget,dailyBudget:sent.dailyBudget};
  }else{readCount++;if(options.changeBeforeSend&&readCount===3)budget={useDailyBudget:true,dailyBudget:9000};}
  return Response.json({nccCampaignId:'cmp-budget',customerId:options.wrongCustomer?'999':'456',campaignTp:options.wrongType?'WEB_SITE':'SHOPPING',...budget});
 };
 const provider=createNaverCampaignBudgetProvider({enabled:true,writeEnabled:options.writeEnabled!==false,getOperatorCredentials:async()=>credentials,fetcher,now:()=>nowMs,resolveBinding:async()=>binding,journal,timeoutMs:1000});
 return {provider,calls,journalCalls,getState:()=>state,setBinding:b=>{binding={...binding,...b};},setRole:r=>{role=r;},setBudget:b=>{budget=b;},setNow:t=>{nowMs=t;},async review(){const read=await provider.read(input);assert.equal(read.ok,true);return {...input,operationId:ids.operation,expectedBudget:read.budget,expectedFingerprint:read.fingerprint,useDailyBudget:true,dailyBudget:20000};}};
}
test('transport and writes default OFF; read remains available when write disabled',async()=>{
 assert.equal((await createNaverCampaignBudgetProvider().read()).reason,'disabled');
 const f=fixture({writeEnabled:false}),q=await f.review();assert.equal((await f.provider.read(input)).writeEnabled,false);
 assert.equal((await f.provider.change(q)).reason,'writes_disabled');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
});
test('campaign budget read returns sanitized snapshot and bound fingerprint',async()=>{
 const f=fixture(),r=await f.provider.read(input);assert.equal(r.ok,true);assert.deepEqual(r.budget,{useDailyBudget:true,dailyBudget:10000});assert.match(r.fingerprint,/^[a-f0-9]{64}$/);assert.equal(r.budgetEnforced,false);assert.equal(JSON.stringify(r).includes('test-secret'),false);assert.equal(Object.hasOwn(r,'binding'),false);
});
test('signed PUT changes only budget, observes applied state and journals before write',async()=>{
 const f=fixture(),q=await f.review(),r=await f.provider.change(q);assert.equal(r.status,'observed_applied');assert.equal(r.budget.dailyBudget,20000);assert.equal(f.calls.filter(c=>c.method==='PUT').length,1);assert.deepEqual(f.journalCalls.map(c=>c[0]),['reserve','consume','finish']);assert.equal(f.getState(),'applied');
});
test('read-only delegated account can read but cannot PUT',async()=>{
 const f=fixture();f.setRole('READ_ONLY');assert.equal((await f.provider.read(input)).writeEnabled,false);const q=await f.review();const r=await f.provider.change(q);assert.equal(r.ok,false);assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);assert.equal(f.journalCalls.length,0);
});
test('revoked binding during remote account mapping is rechecked before any campaign read',async()=>{
 const f=fixture({revokeOnMap:true}),r=await f.provider.read(input);assert.equal(r.reason,'authorization_changed');assert.equal(f.calls.length,1);assert.equal(new URL(f.calls[0].url).pathname,'/ad-accounts');assert.equal(f.journalCalls.length,0);
});
test('authoritative write permission is independently required',async()=>{
 const f=fixture();f.setBinding({writeAllowed:false});const q=await f.review();assert.equal((await f.provider.change(q)).reason,'write_not_authorized');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
});
test('standing managed connection can have no personal owner under server authorization',async()=>{
 const f=fixture();f.setBinding({ownerId:null});const q=await f.review();assert.equal((await f.provider.change(q)).status,'observed_applied');
});
test('review fingerprint fences reconnection and expected amount fences external edits',async()=>{
 const f=fixture(),q=await f.review();f.setBinding({connectionRevision:2});assert.equal((await f.provider.change(q)).reason,'version_conflict');
 const g=fixture(),r=await g.review();g.setBudget({useDailyBudget:true,dailyBudget:15000});assert.equal((await g.provider.change(r)).reason,'version_conflict');
 assert.equal([...f.calls,...g.calls].filter(c=>c.method==='PUT').length,0);
});
test('last pre-send remote budget change blocks the reserved operation',async()=>{
 const f=fixture({changeBeforeSend:true}),q=await f.review();assert.equal((await f.provider.change(q)).reason,'version_conflict');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);assert.equal(f.getState(),'blocked');
});
test('ambiguous PUT is unknown and cannot replay even if old budget still matches',async()=>{
 const f=fixture({failPut:true}),q=await f.review();const first=await f.provider.change(q);assert.equal(first.status,'unconfirmed');assert.equal(f.getState(),'unknown');const second=await f.provider.change(q);assert.equal(second.status,'recorded');assert.equal(second.outcome,'unknown');assert.equal(f.calls.filter(c=>c.method==='PUT').length,1);assert.equal(JSON.stringify(first).includes('secret'),false);
});
test('ambiguous consume also fences as unknown without sending a PUT',async()=>{
 const f=fixture({consumeThrows:true}),q=await f.review();assert.equal((await f.provider.change(q)).status,'unconfirmed');assert.equal(f.getState(),'unknown');assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
});
test('wrong customer or non-shopping campaign is rejected',async()=>{
 assert.equal((await fixture({wrongCustomer:true}).provider.read(input)).ok,false);assert.equal((await fixture({wrongType:true}).provider.read(input)).ok,false);
});
test('expired session and clock reversal do not write',async()=>{
 const f=fixture(),q=await f.review();f.setNow(1000001);assert.equal((await f.provider.change(q)).ok,false);assert.equal(f.calls.filter(c=>c.method==='PUT').length,0);
 const g=fixture();await g.review();g.setNow(1);assert.equal((await g.provider.read(input)).ok,false);
});
test('budget validator rejects unsafe, extra and implicit disabled-budget input',()=>{
 for(const value of [{useDailyBudget:true,dailyBudget:0},{useDailyBudget:true,dailyBudget:1e10},{useDailyBudget:true,dailyBudget:'10000'},{useDailyBudget:true,dailyBudget:1,secret:'x'}])assert.equal(validCampaignBudget(value),false);
 assert.equal(validCampaignBudget({useDailyBudget:false,dailyBudget:0}),true);
});
