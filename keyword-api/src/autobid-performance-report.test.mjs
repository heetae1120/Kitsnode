import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import desktopReportSchema from '../../desktop-admin/performance-report-schema.cjs';
import {createAutobidPerformanceReportService,renderAutobidPerformanceReportHtml} from './autobid-performance-report.mjs';
const now=Date.parse('2026-12-02T03:00:00Z'),date='2026-12-01';
const connectionId='11111111-1111-4111-8111-111111111111',ownerId='22222222-2222-4222-8222-222222222222',generation='33333333-3333-4333-8333-333333333333';
const binding={ownerId,connectionId,productId:'nad-one',campaignId:'cmp-one',groupId:'grp-one',customerId:'101',adAccountId:'202',connectionRevision:1,delegationGeneration:generation,authorityGeneration:generation};
const input={actor:{id:ownerId,sessionId:generation,expiresAtMs:now+60000},connectionId,productId:'nad-one',since:date,until:date};
const observed=(day=date)=>({status:'observed',source:'naver_searchad_stats',kind:'hourly',binding:{customerId:'101',targetId:'nad-one',date:day},observedAtMs:now,currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,sourceTimes:{compTm:'202612021200',cycleBaseTm:'202612021100'},hours:[{hour:10,impressions:5,clicks:1,spendWon:100,purchases:1,purchaseRevenue:300,conversionType:'purchase'}]});
const service=(extra={})=>createAutobidPerformanceReportService({enabled:true,resolveTarget:async()=>({...binding}),readerForTarget:async()=>({readHourly:async()=>observed()}),now:()=>now,...extra});

test('old uncollected shopping days are read as daily statistics without synthesizing hourly history',async()=>{
 const requested=[],range={...input,since:'2026-11-17',until:'2026-11-19'};
 const daily=day=>({source:'naver_searchad_stats',kind:'daily',binding:{customerId:'101',targetId:'nad-one',date:day},observedAtMs:now,currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,status:day==='2026-11-18'?'observed':'no_data',metrics:day==='2026-11-18'?{impressions:500,clicks:10,spendWon:5000}:null,allConversions:{count:2,revenue:60000}});
 const generate=service({dailyReportsEnabled:true,readerForTarget:async()=>({readHourly:async()=>{throw Error('past seven days must not call hourly')},readDaily:async query=>{requested.push(query.date);return daily(query.date)}})});
 const result=await generate(range);assert.equal(result.ok,true);assert.equal(result.status,'partial');assert.deepEqual(requested,['2026-11-17','2026-11-18','2026-11-19']);
 const report=result.report;assert.equal(report.metrics.total.observedHours,0);assert.equal(report.metrics.total.cost,null);assert.equal(report.daily.rows[0].cost,null);assert.equal(report.daily.rows[1].cpc,500);assert.equal(report.daily.rows[1].cvr,20);assert.equal(report.daily.total.cost,null);assert.equal(report.daily.conversionScope,'all_conversions');
 assert.equal(desktopReportSchema.validatePerformanceReport(report,{connectionId,productId:input.productId,since:range.since,until:range.until},result.status),true);const html=renderAutobidPerformanceReportHtml(report);assert.match(html,/일별 광고 분석/);assert.match(html,/5,000/);assert.match(html,/계정·캠페인 전체 합계가 아닙니다/);
 const forged=structuredClone(report);forged.daily.rows[1].roas=100;delete forged.id;forged.id=createHash('sha256').update(JSON.stringify(forged)).digest('hex');assert.equal(desktopReportSchema.validatePerformanceReport(forged,{connectionId,productId:input.productId,since:range.since,until:range.until},result.status),false);
});

test('daily analysis preserves explicit zero, never claims purchase revenue and fences live authority changes',async()=>{
 const day='2026-11-18',range={...input,since:day,until:day};let current={...binding};
 const daily={source:'naver_searchad_stats',kind:'daily',binding:{customerId:'101',targetId:'nad-one',date:day},observedAtMs:now,currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,status:'observed',metrics:{impressions:500,clicks:10,spendWon:5000},allConversions:{count:0,revenue:0}};
 const generate=service({dailyReportsEnabled:true,resolveTarget:async()=>current,readerForTarget:async()=>({readHourly:async()=>{throw Error('not available')},readDaily:async()=>daily})});
 const result=await generate(range);assert.equal(result.report.daily.total.conversions,0);assert.equal(result.report.daily.total.roas,0);assert.equal(result.report.daily.total.cpa,null);assert.equal(result.report.metrics.total.purchaseRevenue,null);assert.match(result.report.daily.feedback.join(' '),/全体|전체 전환은 0건/);
 const revoked=service({dailyReportsEnabled:true,resolveTarget:async()=>current,readerForTarget:async()=>({readHourly:async()=>null,readDaily:async()=>{current=null;return daily}})});assert.equal((await revoked(range)).reason,'access_denied');
});

test('reuse settled daily observations but fetch yesterday and reject revoked cached access',async()=>{
 const entries=new Map(),dailyCache={read:key=>entries.get(JSON.stringify(key)),save:(key,value)=>entries.set(JSON.stringify(key),value)};
 const dates=[],older='2026-11-18';
 let access=true,reads=0;
 const generate=service({dailyReportsEnabled:true,dailyCache,readerForTarget:async()=>({
  readHourly:async()=>observed(),
  verifyCachedRead:async()=>{reads++;return access?{status:'ready'}:{status:'unavailable',reason:'access_denied'};},
  readDaily:async({date})=>{
   dates.push(date);
   return {...observed(date),kind:'daily',metrics:{impressions:5,clicks:1,spendWon:100},allConversions:{count:0,revenue:0}};
  }
 })});
 const old={...input,since:older,until:older};
 assert.equal((await generate(old)).report.daily.total.impressions,5);
 assert.equal((await generate(old)).report.daily.total.impressions,5);
 assert.equal(reads,1);
 assert.equal((await generate(input)).ok,true);
 assert.equal((await generate(input)).ok,true);
 assert.deepEqual(dates,[older,date,date]);
 access=false;
 assert.equal((await generate(old)).reason,'access_denied');
});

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

test('historical reports use preserved observations without creating a live reader or fabricating absent history',async()=>{
 const old='2026-06-01',original=Date.parse('2026-06-02T03:00:00Z');let reads=0,live=0;
 const history={readDays:async value=>{reads++;assert.equal(value.since,old);assert.equal(value.until,'2026-06-02');assert.deepEqual(value.binding,binding);assert.equal(value.actor.id,ownerId);return {ok:true,days:[{...observed(old),observedAtMs:original}]}},saveDay:async()=>{throw Error('historical read must not save')}};
 const result=await service({history,readerForTarget:async()=>{live++;throw Error('must not create live reader')}})({...input,since:old,until:'2026-06-02'});
 assert.equal(result.ok,true);assert.equal(result.status,'partial');assert.equal(reads,1);assert.equal(live,0);assert.equal(result.report.metrics.slots[10].roas,300);assert.equal(result.report.metrics.slots[34].cost,null);
 assert.equal(result.report.sources[0].observedAtMs,original);assert.equal(result.report.sources[0].storage,'history');assert.deepEqual(result.report.sources[1],{date:'2026-06-02',status:'unavailable',reason:'history_not_collected'});
 assert.equal(result.report.warnings.at(-1),'history_available_since_collection_only');assert.equal(JSON.stringify(result).includes('customerId'),false);
 assert.equal(desktopReportSchema.validatePerformanceReport(result.report,{connectionId,productId:'nad-one',since:old,until:'2026-06-02'},result.status),true);
});

test('history opt-in admits exactly 365 KST dates, still bounds one report to seven days, and never reaches old provider dates',async()=>{
 let reads=0;const history={readDays:async()=>{reads++;return {ok:true,days:[]}},saveDay:async()=>({ok:true,stored:true})};
 const generate=service({history,readerForTarget:async()=>{throw Error('must not create old reader')}});
 assert.equal((await generate({...input,since:'2025-12-03',until:'2025-12-03'})).ok,true);assert.equal(reads,1);
 for(const range of [{since:'2025-12-02',until:'2025-12-02'},{since:'2026-05-01',until:'2026-05-08'},{since:'2026-12-03',until:'2026-12-03'}])assert.equal((await generate({...input,...range})).reason,'unsupported_period');
 assert.equal(reads,1);assert.equal((await service()({...input,since:'2026-06-01',until:'2026-06-01'})).reason,'unsupported_period');
});

test('fresh results are scoped and validated before persistence; failed reads cannot overwrite stored observations',async()=>{
 const saves=[],history={readDays:async()=>{throw Error('recent range must not read old history')},saveDay:async value=>{saves.push(value);return {ok:true,stored:true}}};
 const result=await service({history})(input);assert.equal(result.ok,true);assert.equal(saves.length,1);assert.deepEqual(saves[0].binding,binding);assert.equal(saves[0].result.observedAtMs,now);assert.equal(result.report.sources[0].storage,'live');
 for(const value of [{...observed(),binding:{customerId:'999',targetId:'nad-one',date}},{status:'unavailable',reason:'rate_limited'}]){
  const before=saves.length;await service({history,readerForTarget:async()=>({readHourly:async()=>value})})(input);assert.equal(saves.length,before);
 }
 let current={...binding};const revoked=await service({history,resolveTarget:async()=>current,readerForTarget:async()=>({readHourly:async()=>{current=null;return observed()}})})(input);assert.equal(revoked.reason,'access_denied');assert.equal(saves.length,1);
});

test('invalid or inaccessible persisted results fail closed and do not disguise DB failures as missing history',async()=>{
 const old='2026-06-01',range={...input,since:old,until:old},stored={...observed(old),observedAtMs:Date.parse('2026-06-02T03:00:00Z')};
 for(const reply of [null,{ok:false,days:[]},{ok:true,days:null}]){
  const result=await service({history:{readDays:async()=>reply,saveDay:async()=>({ok:true,stored:true})}})(range);assert.equal(result.reason,'history_unavailable');assert.equal('report'in result,false);
 }
 for(const days of [[stored,stored],[{...stored,binding:{...stored.binding,date:'2026-05-31'}}],[{...stored,binding:{...stored.binding,customerId:'999'}}],[{...stored,observedAtMs:now+1}],[{...stored,observedAtMs:Date.parse(old+'T00:00:00Z')-32400001}],[{...stored,budgetEligible:true}]]){
  const result=await service({history:{readDays:async()=>({ok:true,days}),saveDay:async()=>({ok:true,stored:true})}})(range);assert.equal(result.reason,'invalid_response');assert.equal('report'in result,false);
 }
});

test('storage failures, revocation and stalled history operations cannot return a report',async()=>{
 const old='2026-06-01',range={...input,since:old,until:old};
 for(const reply of [null,{ok:false,stored:false},{ok:true,stored:'yes'}])assert.equal((await service({history:{readDays:async()=>({ok:true,days:[]}),saveDay:async()=>reply}})(input)).reason,'history_unavailable');
 let current={...binding};const revoked=await service({resolveTarget:async()=>current,history:{readDays:async()=>{current=null;return {ok:true,days:[]}},saveDay:async()=>({ok:true,stored:true})}})(range);assert.equal(revoked.reason,'access_denied');
 let signal;const stalled=await service({timeoutMs:20,history:{readDays:async value=>{signal=value.signal;return new Promise(()=>{})},saveDay:async()=>({ok:true,stored:true})}})(range);assert.equal(stalled.reason,'timeout');assert.equal(signal.aborted,true);
 current={...binding};const changed=await service({resolveTarget:async()=>current,history:{readDays:async()=>({ok:true,days:[]}),saveDay:async()=>{current=null;return {ok:true,stored:true}}}})(input);assert.equal(changed.reason,'access_denied');
});

test('a mixed historical/live range only collects the recent portion and keeps each collection time',async()=>{
 const old='2026-11-25',fresh='2026-11-26',calls=[];
 const result=await service({history:{readDays:async value=>{assert.equal(value.until,old);return {ok:true,days:[{...observed(old),observedAtMs:now-5*86400000}]}},saveDay:async value=>{calls.push(['save',value.result.binding.date]);return {ok:true,stored:true}}},readerForTarget:async()=>({readHourly:async value=>{calls.push(['read',value.date]);return observed(value.date)}})})({...input,since:old,until:fresh});
 assert.equal(result.ok,true);assert.deepEqual(calls,[['read',fresh],['save',fresh]]);assert.deepEqual(result.report.sources.map(row=>row.storage),['history','live']);assert.equal(result.report.sources[0].observedAtMs,now-5*86400000);
});
