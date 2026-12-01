import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createAutobidPerformanceReportService,renderAutobidPerformanceReportHtml} from './autobid-performance-report.mjs';
const now=Date.parse('2026-12-02T03:00:00Z'),date='2026-12-01';
const connectionId='11111111-1111-4111-8111-111111111111',ownerId='22222222-2222-4222-8222-222222222222',generation='33333333-3333-4333-8333-333333333333';
const binding={ownerId,connectionId,productId:'nad-one',campaignId:'cmp-one',groupId:'grp-one',customerId:'101',adAccountId:'202',connectionRevision:1,delegationGeneration:generation,authorityGeneration:generation};
const input={actor:{id:ownerId,sessionId:generation,expiresAtMs:now+60000},connectionId,productId:'nad-one',since:date,until:date};
const observed=(day=date)=>({status:'observed',source:'naver_searchad_stats',kind:'hourly',binding:{customerId:'101',targetId:'nad-one',date:day},observedAtMs:now,currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,sourceTimes:{compTm:'202612021200',cycleBaseTm:'202612021100'},hours:[{hour:10,impressions:5,clicks:1,spendWon:100,purchases:1,purchaseRevenue:300,conversionType:'purchase'}]});
const service=(extra={})=>createAutobidPerformanceReportService({enabled:true,resolveTarget:async()=>({...binding}),readerForTarget:async()=>({readHourly:async()=>observed()}),now:()=>now,...extra});

test('report stays disabled without touching dependencies; bounded dates reject before reads',async()=>{
 assert.deepEqual(await createAutobidPerformanceReportService()(input),{ok:false,status:'disabled'});
 let calls=0;const generate=service({resolveTarget:async()=>{calls++;throw Error('must not call')}});
 for(const extra of [{since:'2026-11-25'},{until:'2026-12-03'},{since:'2026-02-30'},{productId:'nkw-one'}])assert.equal((await generate({...input,...extra})).ok,false);
 assert.equal(calls,0);assert.equal((await service({now:()=>NaN})(input)).reason,'invalid_clock');
});
test('one observed hour remains partial, exact purchase values permit only per-hour ROAS, missing totals stay unknown',async()=>{
 const result=await service()(input);assert.equal(result.status,'partial');assert.equal(result.ok,true);
 const {report}=result;assert.equal(report.metrics.slots.length,24);assert.equal(report.metrics.total.observedHours,1);assert.equal(report.metrics.total.cost,null);assert.equal(report.metrics.total.purchaseRevenue,null);assert.equal(report.metrics.total.roas,null);
 assert.equal(report.metrics.slots[10].roas,300);assert.equal(report.metrics.slots[9].cost,null);assert.equal(report.budgetEligible,false);assert.equal(report.coverage,'unverified');
 assert.equal(JSON.stringify(result).includes(ownerId),false);assert.equal(JSON.stringify(result).includes('customerId'),false);
 const html=renderAutobidPerformanceReportHtml(report);assert.match(html,/default-src 'none'/);assert.match(html,/資料|자료 없음/);assert.match(html,/확인 불가/);assert.match(html,/수동 전달/);assert.equal(html.includes(ownerId),false);
 const tampered=structuredClone(report);tampered.metrics.slots[10].cost=999;assert.throws(()=>renderAutobidPerformanceReportHtml(tampered),/invalid_report/);
});
test('provider no-data and generic conversions never become zero or purchase revenue',async()=>{
 const empty={...observed(),status:'no_data',hours:[]};
 const result=await service({readerForTarget:async()=>({readHourly:async()=>empty})})(input);assert.equal(result.status,'no_data');assert.equal(result.report.metrics.total.cost,null);
 const generic=observed();generic.hours[0]={...generic.hours[0],purchaseRevenue:null,conversionType:'unknown',convAmt:10000};
 const unknown=await service({readerForTarget:async()=>({readHourly:async()=>generic})})(input);assert.equal(unknown.report.metrics.slots[10].purchaseRevenue,null);assert.equal(unknown.report.metrics.slots[10].roas,null);
});
test('revocation or changed target hierarchy during provider read discards the entire report',async()=>{
 for(const changed of [null,{...binding,groupId:'grp-other'},{...binding,connectionRevision:2},{...binding,authorityGeneration:ownerId}]){
  let current={...binding};const generate=service({resolveTarget:async()=>current,readerForTarget:async()=>({readHourly:async()=>{current=changed;return observed()}})});
  const result=await generate(input);assert.equal(result.ok,false);assert.equal(result.reason,'access_denied');assert.equal('report' in result,false);
 }
});
test('wrong provider binding and forged coverage fail closed; denial discards and throttling stops further collection',async()=>{
 for(const result of [{...observed(),binding:{customerId:'999',targetId:'nad-one',date}},{...observed(),dataThroughMs:now},{...observed(),budgetEligible:true}])assert.equal((await service({readerForTarget:async()=>({readHourly:async()=>result})})(input)).reason,'invalid_response');
 let calls=0;const throttled=await service({readerForTarget:async()=>({readHourly:async()=>{calls++;return {status:'unavailable',reason:'rate_limited'}}})})({...input,since:'2026-11-30'});
 assert.equal(calls,1);assert.equal(throttled.status,'partial');assert.equal(throttled.report.sources[1].reason,'collection_deferred');
 assert.equal((await service({readerForTarget:async()=>({readHourly:async()=>({status:'unavailable',reason:'access_denied'})})})(input)).ok,false);
});
test('report deadline aborts the reader and does not retain a late result',async()=>{
 let signal;const generate=service({timeoutMs:20,readerForTarget:async(_binding,context)=>{signal=context.signal;return {readHourly:()=>new Promise(()=>{})}}});
 const result=await generate(input);assert.equal(result.reason,'timeout');assert.equal(signal.aborted,true);assert.equal('report' in result,false);
});
test('offline HTML escapes metadata even when a trusted snapshot contains unusual source text',async()=>{
 const result=await service()(input),material=structuredClone(result.report);delete material.id;
 material.sources[0].sourceTimes.compTm='<img src=x onerror=alert(1)>';
 const report={...material,id:createHash('sha256').update(JSON.stringify(material)).digest('hex')};
 const html=renderAutobidPerformanceReportHtml(report);assert.equal(html.includes('<img'),false);assert.match(html,/&lt;img/);assert.equal(html.includes('<script'),false);
});

test('report identity includes the exact authority generation and final expiry/cancellation discard output',async()=>{
 const first=await service()(input),second=await service({resolveTarget:async()=>({...binding,connectionRevision:2})})(input);
 assert.notEqual(first.report.id,second.report.id);assert.notEqual(first.report.scope.bindingFingerprint,second.report.scope.bindingFingerprint);
 let clock=0;const expired=await service({now:()=>++clock>=3?now+60000:now})(input);assert.equal(expired.reason,'access_denied');assert.equal('report' in expired,false);
 const controller=new AbortController();let entered;const started=new Promise(resolve=>entered=resolve);
 const pending=service({readerForTarget:async()=>({readHourly:()=>{entered();return new Promise(()=>{})}})})({...input,signal:controller.signal});
 await started;controller.abort();assert.equal((await pending).reason,'cancelled');
});
