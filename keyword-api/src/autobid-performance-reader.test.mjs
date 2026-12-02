import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createAutobidPerformanceReader,toHourlyObservations,toPerformanceCollectionRecord} from './autobid-performance-reader.mjs';
import {planHourlyCollection} from './autobid-hourly-collection-plan.mjs';
import {makeAdminHourlyReport} from '../../src/lib/admin-hourly-report.ts';

const NOW=Date.parse('2026-12-02T03:00:00Z');
const base={enabled:true,apiKey:'operator-test-key',secretKey:'operator-test-secret',customerId:'202',now:()=>NOW};
const binding={customerId:'202',targetId:'nad-fixture',date:'2026-12-01'};
const hourly=overrides=>({data:[{id:'nad-fixture',breakdowns:[{name:'00 hour ~ 01 hour',impCnt:10,clkCnt:2,salesAmt:110,purchaseCcnt:1,purchaseConvAmt:200.5,...overrides}]}],compTm:'202612020255',cycleBaseTm:'202612020200'});
const readerFor=(body,options={})=>createAutobidPerformanceReader({...base,fetcher:async()=>Response.json(body),...options});

test('performance reader defaults disabled and requires an explicit bounded transport when enabled',async()=>{
 const reader=createAutobidPerformanceReader();assert.deepEqual(await reader.readDaily({}),{status:'unavailable',reason:'disabled'});assert.deepEqual(await reader.readHourly({}),{status:'unavailable',reason:'disabled'});
 assert.throws(()=>createAutobidPerformanceReader({...base}),/invalid_configuration/);
 assert.throws(()=>readerFor({}, {timeoutMs:8001}),/invalid_configuration/);
});
test('daily summary signs a single target/customer/day GET and does not synthesize budget coverage or purchase revenue',async()=>{
 let seen;
 const reader=createAutobidPerformanceReader({...base,fetcher:async(url,options)=>{seen={url,options};return Response.json({data:[{id:'nad-fixture',impCnt:4,clkCnt:1,salesAmt:77,convAmt:99999,ccnt:8}],cycleBaseTm:'202612021100'});}});
 const result=await reader.readDaily({targetId:binding.targetId,date:binding.date});assert.equal(result.status,'observed');
 assert.equal(seen.url.origin,'https://api.searchad.naver.com');assert.equal(seen.url.pathname,'/stats');assert.equal(seen.options.method,'GET');assert.equal(seen.options.redirect,'error');assert.equal(seen.options.cache,'no-store');assert.ok(seen.options.signal instanceof AbortSignal);
 assert.equal(seen.options.headers['X-Customer'],'202');assert.equal(seen.options.headers['X-API-KEY'],base.apiKey);assert.equal(seen.options.headers['X-Signature'],createHmac('sha256',base.secretKey).update(`${NOW}.GET./stats`).digest('base64'));
 assert.equal(seen.url.searchParams.get('ids'),'nad-fixture');assert.deepEqual(JSON.parse(seen.url.searchParams.get('fields')),['impCnt','clkCnt','salesAmt','ccnt','convAmt']);assert.deepEqual(JSON.parse(seen.url.searchParams.get('timeRange')),{since:binding.date,until:binding.date});assert.equal(seen.url.searchParams.get('timeIncrement'),'allDays');assert.equal(seen.url.searchParams.has('breakdown'),false);
 assert.deepEqual(result.allConversions,{count:8,revenue:99999});
 assert.deepEqual(result.binding,binding);assert.deepEqual(result.metrics,{impressions:4,clicks:1,spendWon:77});assert.equal(result.vatIncluded,true);assert.equal(result.revenue,null);assert.equal(result.conversionType,'unknown');assert.equal(result.coverage,'unverified');assert.equal(result.dataThroughMs,null);assert.equal(result.budgetEligible,false);assert.equal(result.observedAtMs,NOW);
 assert.equal(Object.isFrozen(result.metrics),true);assert.equal(Object.isFrozen(result.binding),true);
});
test('hourly purchase fields are explicit observations; generic conversion fields never become purchase revenue',async()=>{
 let params;
 const reader=readerFor(hourly(),{fetcher:async url=>{params=url.searchParams;return Response.json(hourly());}});
 const result=await reader.readHourly({targetId:binding.targetId,date:binding.date});assert.equal(result.status,'observed');assert.equal(params.get('breakdown'),'hh24');assert.deepEqual(JSON.parse(params.get('fields')),['impCnt','clkCnt','salesAmt','purchaseCcnt','purchaseConvAmt']);
 assert.deepEqual(result.hours,[{hour:0,impressions:10,clicks:2,spendWon:110,purchases:1,purchaseRevenue:200.5,conversionType:'purchase'}]);
 const missing=await readerFor(hourly({purchaseCcnt:undefined,purchaseConvAmt:undefined,ccnt:7,convAmt:99999})).readHourly({targetId:binding.targetId,date:binding.date});
 assert.equal(missing.hours[0].purchaseRevenue,null);assert.equal(missing.hours[0].purchases,null);assert.equal(missing.hours[0].conversionType,'unknown');
});
test('hourly observations fit the existing report and collection plan while every missing hour remains unknown',async()=>{
 const result=await readerFor(hourly()).readHourly({targetId:binding.targetId,date:binding.date});
 const observations=toHourlyObservations(result,binding);assert.deepEqual(observations,[{date:binding.date,hour:0,cost:110,revenue:200.5,conversionType:'purchase'}]);
 const report=makeAdminHourlyReport({since:binding.date,until:binding.date,observations});assert.equal(report.total.observedHours,1);assert.equal(report.total.expectedHours,24);assert.equal(report.total.cost,null);assert.equal(report.total.purchaseRevenue,null);assert.equal(report.slots[1].observed,false);assert.equal(report.slots[1].cost,null);
 const record=toPerformanceCollectionRecord({result,expectedBinding:binding,attemptedAtMs:NOW});assert.deepEqual(record,{date:binding.date,status:'observed',lastAttemptMs:NOW,lastSuccessMs:NOW});
 const plan=planHourlyCollection({enabled:true,nowMs:NOW,since:binding.date,records:[record]});assert.equal(plan.status,'ready');assert.equal(plan.tasks.some(x=>x.date===binding.date),false);
 assert.equal(result.dataThroughMs,null);assert.equal(result.budgetEligible,false);
 for(const wrong of [{...binding,customerId:'203'},{...binding,targetId:'nad-other'},{...binding,date:'2026-11-30'}])assert.equal(toHourlyObservations(result,wrong),null);
});
test('canonical dates, target types and conservative provider horizons reject before any request',async()=>{
 let requests=0;const reader=readerFor({}, {fetcher:async()=>{requests++;throw Error('unexpected')}});
 for(const query of [{targetId:'cmp-fixture',date:binding.date},{targetId:binding.targetId,date:'2026-02-30'},{targetId:binding.targetId,date:'2026-12-03'},{targetId:binding.targetId,date:'2026-11-25'},{targetId:binding.targetId,date:binding.date,customerId:'203'}])assert.equal((await reader.readHourly(query)).status,'unavailable');
 assert.equal(requests,0);
 const earliest=await readerFor(hourly()).readHourly({targetId:binding.targetId,date:'2026-11-26'});assert.equal(earliest.status,'observed');
});
test('empty data and future-hour placeholders never become zero spend or complete coverage',async()=>{
 const empty=await readerFor({data:[]}).readHourly({targetId:binding.targetId,date:binding.date});assert.equal(empty.status,'no_data');assert.deepEqual(toHourlyObservations(empty,binding),[]);assert.equal(empty.budgetEligible,false);
 const current=await readerFor({data:[{id:binding.targetId,breakdowns:[{name:'12',salesAmt:0},{name:'13',salesAmt:0}]}]}).readHourly({targetId:binding.targetId,date:'2026-12-02'});
 assert.deepEqual(current.hours.map(x=>x.hour),[12]);assert.equal(current.coverage,'unverified');assert.equal(current.dataThroughMs,null);
 const all24=await readerFor({data:[{id:binding.targetId,breakdowns:Array.from({length:24},(_,hour)=>({name:String(hour),salesAmt:0}))}]}).readHourly({targetId:binding.targetId,date:binding.date});assert.equal(all24.hours.length,24);assert.equal(all24.coverage,'unverified');assert.equal(all24.budgetEligible,false);
});
test('wrong customer/target/date, duplicates, malformed labels and unsafe numeric values fail closed',async()=>{
 const invalids=[{data:[{id:'nad-other',salesAmt:5}]},{customerId:'203',data:[{id:binding.targetId,salesAmt:5}]},{data:[{id:binding.targetId,dateStart:'2026-11-30',salesAmt:5}]},hourly({name:'24'}),hourly({name:'00 hour ~ 02 hour'}),hourly({salesAmt:-1}),hourly({salesAmt:'110'}),hourly({purchaseCcnt:1.5}),hourly({purchaseConvAmt:-1}),hourly({impCnt:Number.MAX_SAFE_INTEGER+1}),{data:[{id:binding.targetId,breakdowns:[{name:'0',salesAmt:1},{name:'00',salesAmt:2}]}]}];
 for(const body of invalids){const result=await readerFor(body).readHourly({targetId:binding.targetId,date:binding.date});assert.equal(result.status,'unavailable');assert.equal(result.reason,'invalid_response');}
});
test('body size, bad UTF8 and schema failures never disclose raw provider text or secret exceptions',async()=>{
 for(const fetcher of [async()=>new Response('DO-NOT-LOG '+('x'.repeat(131073))),async()=>new Response(new Uint8Array([0xff])),async()=>Response.json({data:'DO-NOT-LOG'}),async()=>{throw Error('DO-NOT-LOG '+base.secretKey)}]){
  const result=await createAutobidPerformanceReader({...base,fetcher}).readHourly({targetId:binding.targetId,date:binding.date});assert.equal(result.status,'unavailable');assert.equal(JSON.stringify(result).includes('DO-NOT-LOG'),false);assert.equal(JSON.stringify(result).includes(base.secretKey),false);
 }
 for(const [status,reason] of [[401,'access_denied'],[403,'access_denied'],[429,'rate_limited'],[500,'upstream_error'],[302,'upstream_error']])assert.deepEqual(await readerFor({}, {fetcher:async()=>new Response('DO-NOT-LOG',{status})}).readDaily({targetId:binding.targetId,date:binding.date}),{status:'unavailable',reason});
});
test('the deadline bounds fetch and body stalls; caller cancellation returns a fixed reason',async()=>{
 const hung=readerFor({}, {timeoutMs:20,fetcher:async()=>new Promise(()=>{})});assert.deepEqual(await hung.readDaily({targetId:binding.targetId,date:binding.date}),{status:'unavailable',reason:'timeout'});
 let cancelled=false;const bodyReader=readerFor({}, {timeoutMs:20,fetcher:async()=>new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"data":'));},cancel(){cancelled=true;}}))});
 assert.equal((await bodyReader.readDaily({targetId:binding.targetId,date:binding.date})).reason,'timeout');assert.equal(cancelled,true);
 const signal=new AbortController();signal.abort('DO-NOT-LOG');assert.deepEqual(await readerFor({}).readHourly({targetId:binding.targetId,date:binding.date,signal:signal.signal}),{status:'unavailable',reason:'cancelled'});
});
test('input mutation during an asynchronous provider response cannot switch the signed account, target or day',async()=>{
 let finish,seen;
 const reader=readerFor({}, {fetcher:(url,options)=>{seen={url,options};return new Promise(resolve=>{finish=resolve;});}});
 const input={targetId:binding.targetId,date:binding.date};const pending=reader.readHourly(input);
 input.targetId='nad-other';input.date='2026-12-02';finish(Response.json(hourly()));
 const result=await pending;assert.deepEqual(result.binding,binding);assert.equal(seen.options.headers['X-Customer'],binding.customerId);assert.equal(seen.url.searchParams.get('ids'),binding.targetId);assert.equal(JSON.parse(seen.url.searchParams.get('timeRange')).since,binding.date);
 assert.equal(toHourlyObservations({...result,binding:{...binding,customerId:'999'}},binding),null);
});
