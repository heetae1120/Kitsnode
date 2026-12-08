import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createAutobidDailySpendReader,createBoundDailySpendReaderFactory} from './autobid-daily-spend-reader.mjs';
const NOW=Date.parse('2026-12-02T03:00:00Z'),targetId='nad-budget';
const credentials={apiKey:'operator-fixture',secretKey:'PRIVATE-OPERATOR-SECRET',principalCustomerId:'101'};
const base={enabled:true,...credentials,customerId:'202',now:()=>NOW};
const stats=(cost=110)=>({data:[{id:targetId,salesAmt:cost}],summary:{dateStart:'2026-12-02',dateEnd:'2026-12-02'},compTm:'202612021200',cycleBaseTm:'202612021100'});
const reader=(body,options={})=>createAutobidDailySpendReader({...base,fetcher:async()=>Response.json(body),...options});
const binding={ownerId:'11111111-1111-4111-8111-111111111111',connectionId:'22222222-2222-4222-8222-222222222222',productId:targetId,campaignId:'cmp-budget',groupId:'grp-budget',customerId:'202',adAccountId:'303',connectionRevision:1,delegationGeneration:'33333333-3333-4333-8333-333333333333',authorityGeneration:'44444444-4444-4444-8444-444444444444'};
const actor={id:'55555555-5555-4555-8555-555555555555',sessionId:'66666666-6666-4666-8666-666666666666',expiresAtMs:NOW+3600000};
const account=(customerId=202,roleName='READ_ONLY')=>Response.json({content:[{adAccountNo:303,roleName,adAccount:{masterCustomerId:customerId}}],last:true});
const factory=(options={})=>createBoundDailySpendReaderFactory({enabled:true,resolveTarget:async()=>({...binding}),getOperatorCredentials:async()=>credentials,now:()=>NOW,fetcher:async url=>url.pathname==='/ad-accounts'?account():Response.json(stats()),...options});

test('daily reported cost stays inert by default and requires explicit valid dependencies',async()=>{
 assert.deepEqual(await createAutobidDailySpendReader().readToday({targetId}),{status:'unavailable',reason:'disabled'});
 assert.equal(await createBoundDailySpendReaderFactory()(),null);
 assert.throws(()=>createAutobidDailySpendReader({...base}),/invalid_configuration/);
 assert.throws(()=>reader(stats(),{timeoutMs:8001}),/invalid_configuration/);
 let calls=0;const value=reader(stats(),{fetcher:async()=>{calls++;return Response.json(stats());}});
 for(const input of [{targetId:'cmp-budget'},{targetId,date:'2026-12-02'},{targetId,customerId:'202'},[],{targetId,signal:{}}])assert.equal((await value.readToday(input)).reason,'invalid_input');
 assert.equal(calls,0);
});
test('one signed current KST-day summary reads VAT-inclusive reported spend without inventing coverage',async()=>{
 let seen;const value=reader(stats(),{fetcher:async(url,options)=>{seen={url,options};return Response.json(stats());}});
 const result=await value.readToday({targetId});assert.equal(result.status,'observed');
 assert.equal(seen.url.href.startsWith('https://api.searchad.naver.com/stats?'),true);assert.equal(seen.options.method,'GET');assert.equal(seen.options.redirect,'error');
 assert.equal(seen.options.headers['X-Customer'],'202');assert.equal(seen.options.headers['X-Signature'],createHmac('sha256',credentials.secretKey).update(`${NOW}.GET./stats`).digest('base64'));
 assert.deepEqual(JSON.parse(seen.url.searchParams.get('timeRange')),{since:'2026-12-02',until:'2026-12-02'});assert.deepEqual(JSON.parse(seen.url.searchParams.get('fields')),['impCnt','clkCnt','salesAmt']);assert.equal(seen.url.searchParams.get('timeIncrement'),'allDays');assert.equal(seen.url.searchParams.has('breakdown'),false);
 assert.deepEqual(result,{status:'observed',source:'naver_searchad_daily_reported',basis:'reported_cumulative',coverage:'unverified',binding:{customerId:'202',targetId,date:'2026-12-02'},spendWon:110,observedAtMs:NOW,currency:'KRW',vatIncluded:true,dataThroughMs:null,budgetEligible:false,mayBeDelayed:true,sourceTimes:{compTm:'202612021200',cycleBaseTm:'202612021100'}});
 assert.equal(Object.isFrozen(result),true);assert.equal(Object.isFrozen(result.binding),true);assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
});
test('missing rows and spend stay unknown while an explicit reported zero remains zero',async()=>{
 assert.equal((await reader({data:[]}).readToday({targetId})).reason,'no_data');
 for(const salesAmt of [undefined,null])assert.equal((await reader({data:[{id:targetId,salesAmt}]}).readToday({targetId})).reason,'spend_missing');
 const zero=await reader(stats(0)).readToday({targetId});assert.equal(zero.status,'observed');assert.equal(zero.spendWon,0);assert.equal(zero.coverage,'unverified');
 const keyword=await reader({data:[{id:'nkw-budget',salesAmt:3}]}).readToday({targetId:'nkw-budget'});assert.equal(keyword.status,'observed');
});

test('requests impressions and clicks with cost so an explicit zero-cost report is not omitted by a cost-only response',async()=>{
 let calls=0;
 const daily=reader(null,{fetcher:async(url,options)=>{
  calls++;assert.equal(options.method,'GET');assert.equal(url.searchParams.get('ids'),targetId);assert.equal(options.headers['X-Customer'],'202');
  const fields=JSON.parse(url.searchParams.get('fields'));
  return Response.json(fields.length===1&&fields[0]==='salesAmt'?{data:[]}:{data:[{id:targetId,impCnt:10,clkCnt:0,salesAmt:0}]});
 }});
 const zero=await daily.readToday({targetId});assert.equal(calls,1);assert.equal(zero.status,'observed');assert.equal(zero.spendWon,0);assert.equal(zero.coverage,'unverified');assert.equal(zero.dataThroughMs,null);
 const missing=await reader({data:[{id:targetId,impCnt:10,clkCnt:1}]}).readToday({targetId});assert.deepEqual(missing,{status:'unavailable',reason:'spend_missing'});
});
test('foreign customer/target/day and unsafe costs are rejected before any evidence is returned',async()=>{
 const bodies=[{...stats(),customerId:'203'},{data:[{id:'nad-other',salesAmt:2}]},{data:[{id:targetId,customerId:203,salesAmt:2}]},{data:[{id:targetId,dateStart:'2026-12-01',salesAmt:2}]},{...stats(),summary:{dateEnd:'2026-12-01'}},{...stats(),summary:[]},...[-1,1.5,'110',Number.MAX_SAFE_INTEGER+1].map(cost=>stats(cost)),{data:[{id:targetId,salesAmt:1},{id:targetId,salesAmt:2}]}];
 for(const body of bodies)assert.equal((await reader(body).readToday({targetId})).reason,'invalid_response');
});
test('KST midnight crossing or a reversed clock discards yesterday’s observation',async()=>{
 const before=Date.parse('2026-12-02T14:59:59.999Z');let time=before;
 const daily=createAutobidDailySpendReader({...base,now:()=>time,fetcher:async()=>{time=before+1;return Response.json(stats());}});
 assert.equal((await daily.readToday({targetId})).reason,'day_changed');
 let reversed=NOW;const bad=reader(stats(),{now:()=>reversed,fetcher:async()=>{reversed--;return Response.json(stats());}});assert.equal((await bad.readToday({targetId})).reason,'invalid_clock');
});
test('timeouts cancel streaming bodies and malformed/oversized/redirected payloads never escape',async()=>{
 let cancelled=0;const stalled=new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array([123]));},cancel(){cancelled++;}}));
 assert.equal((await reader({}, {timeoutMs:5,fetcher:async()=>stalled}).readToday({targetId})).reason,'timeout');assert.equal(cancelled,1);
 for(const response of [new Response('x'.repeat(131073)),new Response(new Uint8Array([255])),new Response('not-json')])assert.equal((await reader({}, {fetcher:async()=>response}).readToday({targetId})).reason,'invalid_response');
 const redirected=Response.json(stats());Object.defineProperty(redirected,'redirected',{value:true});assert.equal((await reader({}, {fetcher:async()=>redirected}).readToday({targetId})).reason,'invalid_response');
});
test('provider error classification, cancellation and thrown secrets remain bounded and sanitized',async()=>{
 for(const [status,reason]of [[401,'access_denied'],[403,'access_denied'],[429,'rate_limited'],[503,'upstream_error']])assert.deepEqual(await reader({}, {fetcher:async()=>new Response('PRIVATE',{status})}).readToday({targetId}),{status:'unavailable',reason});
 const controller=new AbortController();controller.abort();let calls=0;assert.equal((await reader({}, {fetcher:async()=>{calls++;}}).readToday({targetId,signal:controller.signal})).reason,'cancelled');assert.equal(calls,0);
 const result=await reader({}, {fetcher:async()=>{throw Error('PRIVATE-OPERATOR-SECRET');}}).readToday({targetId});assert.equal(result.reason,'network_error');assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
});
test('bound reader uses the operator for mapping and exactly the authorized advertiser for cost',async()=>{
 const seen=[],read=await factory({fetcher:async(url,options)=>{seen.push([url.pathname,options.headers['X-Customer']]);return url.pathname==='/ad-accounts'?account():Response.json(stats());}})(binding,{actor});
 const result=await read.readToday({targetId});assert.equal(result.spendWon,110);assert.deepEqual(seen,[['/ad-accounts','101'],['/stats','202']]);assert.equal(result.budgetEligible,false);
 assert.equal(await factory()({...binding,productId:'nkw-budget'},{actor}),null);
});
test('revocation or remapping before and after provider reads discards cost and prevents dependent calls',async()=>{
 for(const mode of ['credential_revoke','mapping_revoke','stats_revoke','wrong_account','wrong_role']){
  let current={...binding},statsReads=0,mappingReads=0;
  const read=await factory({resolveTarget:async()=>current,getOperatorCredentials:async()=>{if(mode==='credential_revoke')current=null;return credentials;},fetcher:async url=>{if(url.pathname==='/ad-accounts'){mappingReads++;if(mode==='mapping_revoke')current=null;return account(mode==='wrong_account'?999:202,mode==='wrong_role'?'NONE':'READ_ONLY');}statsReads++;if(mode==='stats_revoke')current=null;return Response.json(stats());}})(binding,{actor});
  assert.equal((await read.readToday({targetId})).reason,'access_denied');assert.equal(statsReads,mode==='stats_revoke'?1:0);if(mode==='credential_revoke')assert.equal(mappingReads,0);
 }
});
test('whole bound chain times out during credential loading and never starts a late mapping',async()=>{
 let resolveCredentials,calls=0;const pending=new Promise(resolve=>resolveCredentials=resolve);
 const read=await factory({timeoutMs:5,getOperatorCredentials:()=>pending,fetcher:async()=>{calls++;return account();}})(binding,{actor});
 assert.equal((await read.readToday({targetId})).reason,'timeout');resolveCredentials(credentials);await new Promise(resolve=>setTimeout(resolve,0));assert.equal(calls,0);
});
test('mutable inputs are snapshotted and session expiry after a local lookup blocks all network',async()=>{
 let time=NOW,lookups=0,calls=0;
 const read=await factory({now:()=>time,resolveTarget:async()=>{lookups++;time=actor.expiresAtMs;return binding;},fetcher:async()=>{calls++;return account();}})(binding,{actor});
 assert.equal((await read.readToday({targetId})).reason,'access_denied');assert.equal(lookups,1);assert.equal(calls,0);
 const mutable={...binding};const captured=await factory()(mutable,{actor});mutable.customerId='999';mutable.productId='nad-other';assert.equal((await captured.readToday({targetId})).spendWon,110);
});
test('mapping pagination and body sizes are bounded and cancellation prevents subsequent pages',async()=>{
 let pages=0;const read=await factory({fetcher:async()=>{pages++;return Response.json({content:[],last:false});}})(binding,{actor});assert.equal((await read.readToday({targetId})).reason,'access_denied');assert.equal(pages,10);
 const large=await factory({fetcher:async()=>new Response('x'.repeat(131073))})(binding,{actor});assert.equal((await large.readToday({targetId})).reason,'invalid_response');
 const controller=new AbortController();let count=0;const aborted=await factory({fetcher:async()=>{count++;controller.abort();return account();}})(binding,{actor,signal:controller.signal});assert.equal((await aborted.readToday({targetId})).reason,'cancelled');assert.equal(count,1);
 const unsafe=await factory({resolveTarget:async()=>({...binding,adAccountId:'9007199254740992'}),fetcher:async()=>Response.json({content:[{adAccountNo:9007199254740992,roleName:'READ_ONLY',adAccount:{masterCustomerId:202}}],last:true})})({...binding,adAccountId:'9007199254740992'},{actor});assert.equal((await unsafe.readToday({targetId})).reason,'access_denied');
});

test('processed current-day empty reports mean no reported spend; missing, foreign-day or future processing evidence stays unknown',async()=>{
 const body={data:[],compTm:'202612021130',cycleBaseTm:'202612021100'};
 const value=await reader(body).readToday({targetId});assert.equal(value.status,'observed');assert.equal(value.spendWon,0);assert.equal(value.emptyReport,true);assert.equal(value.mayBeDelayed,true);assert.equal(value.coverage,'unverified');
 for(const changed of [{compTm:undefined},{cycleBaseTm:undefined},{compTm:'202612011130'},{cycleBaseTm:'202612011100'},{compTm:'202612021230'},{cycleBaseTm:'202612021140'}])assert.equal((await reader({...body,...changed}).readToday({targetId})).reason,'no_data');
});
