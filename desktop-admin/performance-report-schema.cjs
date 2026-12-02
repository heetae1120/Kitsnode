'use strict';
const {createHash}=require('node:crypto');
const DAY=86400000,MAX_TIME=8640000000000000-32400000;
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const product=value=>typeof value==='string'&&/^nad-[A-Za-z0-9-]{1,100}$/.test(value);
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value.slice(0,4)>='2000'&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const stamp=value=>Number.isSafeInteger(value)&&value>=0&&value<=MAX_TIME;
const money=value=>value===null||typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=Number.MAX_SAFE_INTEGER;
const roas=(cost,revenue)=>{if(cost===null||cost<=0||revenue===null)return null;const value=revenue/cost*100;return Number.isFinite(value)?value:null;};
const count=value=>Number.isSafeInteger(value)&&value>=0&&value<=168;
const summaryKeys=['expectedHours','observedHours','cost','purchaseRevenue','roas'];
function summarize(rows){const sum=field=>{if(rows.some(row=>row[field]===null))return null;const value=rows.reduce((total,row)=>total+row[field],0);return Number.isFinite(value)&&value<=Number.MAX_SAFE_INTEGER?value:null;};const cost=sum('cost'),purchaseRevenue=sum('purchaseRevenue');return {expectedHours:rows.length,observedHours:rows.filter(row=>row.observed).length,cost,purchaseRevenue,roas:roas(cost,purchaseRevenue)};}
function summaryMatches(value,expected,withHour=false){return exact(value,withHour?['hour',...summaryKeys]:summaryKeys)&&count(value.expectedHours)&&count(value.observedHours)&&money(value.cost)&&money(value.purchaseRevenue)&&(value.roas===null||typeof value.roas==='number'&&Number.isFinite(value.roas)&&value.roas>=0)&&summaryKeys.every(key=>value[key]===expected[key]);}
const sourceTime=value=>value===null||typeof value==='string'&&/^\d{12}$/.test(value)&&date(`${value.slice(0,4)}-${value.slice(4,6)}-${value.slice(6,8)}`)&&Number(value.slice(8,10))<24&&Number(value.slice(10,12))<60;
const warningValues=['provider_data_may_change','missing_values_are_unknown','purchase_revenue_requires_explicit_purchase_fields'];
const dailyValues=['impressions','clicks','cost','conversions','conversionRevenue'];
const dailyRatios=['ctr','cpc','cvr','cpa','roas'];
const ratio=(a,b,multiplier=1)=>a===null||b===null||b<=0?null:Number.isFinite(a/b*multiplier)?a/b*multiplier:null;
function dailyCalculated(value){return {...value,ctr:ratio(value.clicks,value.impressions,100),cpc:ratio(value.cost,value.clicks),cvr:ratio(value.conversions,value.clicks,100),cpa:ratio(value.cost,value.conversions),roas:ratio(value.conversionRevenue,value.cost,100)};}
function makeDailyPerformanceRow(input){
 if(!date(input?.date)||!['observed','no_data','unavailable'].includes(input.status))return null;
 const observed=input.status==='observed',values=Object.fromEntries(dailyValues.map(key=>[key,observed?input[key]??null:null]));
 if(!dailyValues.every(key=>money(values[key]))||['impressions','clicks','conversions'].some(key=>values[key]!==null&&!Number.isSafeInteger(values[key])))return null;
 if(observed&&dailyValues.every(key=>values[key]===null))return null;
 if(input.status!=='unavailable'&&!stamp(input.observedAtMs))return null;
 return dailyCalculated({date:input.date,status:input.status,observedAtMs:input.status==='unavailable'?null:input.observedAtMs,...values,reason:input.status==='unavailable'?input.reason??'unavailable':null});
}
function makeDailyPerformance(rows){
 const values=Object.fromEntries(dailyValues.map(key=>{const sum=rows.some(row=>row.status!=='observed'||row[key]===null)?null:rows.reduce((total,row)=>total+row[key],0);return [key,Number.isFinite(sum)&&sum<=Number.MAX_SAFE_INTEGER?sum:null];}));
 const total=dailyCalculated({expectedDays:rows.length,observedDays:rows.filter(row=>row.status==='observed').length,...values});
 const feedback=[];
 if(total.observedDays<total.expectedDays)feedback.push('일부 날짜의 자료가 없어 기간 합계와 효율을 확정할 수 없습니다. 자료 없음은 0이 아닙니다.');
 if(total.clicks===0)feedback.push('조회 기간의 클릭이 0건입니다. 노출·소재·검색 수요를 먼저 확인하세요.');
 if(total.clicks>0&&total.conversions===0)feedback.push('클릭은 발생했지만 보고된 전체 전환은 0건입니다. 상품 페이지·가격·배송 조건과 전환 추적을 점검하세요.');
 if(total.conversions===null)feedback.push('전체 전환 자료가 확인되지 않아 전환율과 전환당 비용을 판단할 수 없습니다.');
 if(total.roas!==null)feedback.push('ROAS는 전체 전환 매출 기준입니다. 구매 매출과 구분하며 목표 ROAS·상품 마진을 확인한 뒤 효율을 판단하세요.');
 feedback.push('최근 7일 이전의 시간별 기록이 없으면 시간대별 성과를 복원하거나 입찰 시간대를 추천하지 않습니다.');
 return {source:'naver_searchad_stats',grain:'day',conversionScope:'all_conversions',currency:'KRW',vatIncluded:true,rows,total,feedback};
}
function validateDailyPerformance(daily,input,generatedAtMs){
 if(!exact(daily,['source','grain','conversionScope','currency','vatIncluded','rows','total','feedback'])||daily.source!=='naver_searchad_stats'||daily.grain!=='day'||daily.conversionScope!=='all_conversions'||daily.currency!=='KRW'||daily.vatIncluded!==true||!Array.isArray(daily.rows))return false;
 const days=(Date.parse(input.until)-Date.parse(input.since))/DAY+1;if(daily.rows.length!==days)return false;
 for(let i=0;i<days;i++){
  const row=daily.rows[i],expected=new Date(Date.parse(input.since)+i*DAY).toISOString().slice(0,10);
  if(!exact(row,['date','status','observedAtMs',...dailyValues,'reason',...dailyRatios])||row.date!==expected||row.observedAtMs!==null&&row.observedAtMs>generatedAtMs||row.status==='unavailable'&&!['network_error','rate_limited','upstream_error','outside_horizon','unavailable'].includes(row.reason))return false;
  const calculated=makeDailyPerformanceRow(row);if(!calculated||Object.keys(calculated).some(key=>calculated[key]!==row[key]))return false;
 }
 const expected=makeDailyPerformance(daily.rows);return JSON.stringify(daily)===JSON.stringify(expected);
}
function validGenerateInput(value){if(!exact(value,['connectionId','productId','since','until'])||!uuid(value.connectionId)||!product(value.productId)||!date(value.since)||!date(value.until))return false;const days=(Date.parse(value.until+'T00:00:00Z')-Date.parse(value.since+'T00:00:00Z'))/DAY+1;return Number.isInteger(days)&&days>=1&&days<=7;}
/** All renderer-bound fields are allowlisted and independently recalculated.
 * The report hash is an integrity check, not authority or a spend proof. */
function validatePerformanceReport(report,input,status){
 try{
  const reportKeys=['version','scope','generatedAtMs','metrics','sources','budgetEligible','coverage','delivery','warnings','id'];if(Object.hasOwn(report??{},'daily'))reportKeys.push('daily');
  if(!validGenerateInput(input)||!exact(report,reportKeys)||report.version!==1||!stamp(report.generatedAtMs)||!digest(report.id)||report.budgetEligible!==false||report.coverage!=='unverified'||report.delivery!=='manual_review'||Object.hasOwn(report,'daily')&&!validateDailyPerformance(report.daily,input,report.generatedAtMs))return false;
  if(!exact(report.scope,['connectionId','productId','accountSuffix','bindingFingerprint'])||report.scope.connectionId!==input.connectionId||report.scope.productId!==input.productId||!/^\d{4}$/.test(report.scope.accountSuffix)||!digest(report.scope.bindingFingerprint))return false;
  const metrics=report.metrics,days=(Date.parse(input.until+'T00:00:00Z')-Date.parse(input.since+'T00:00:00Z'))/DAY+1;
  const today=new Date(report.generatedAtMs+32400000).toISOString().slice(0,10),cutoff=new Date(Date.parse(today+'T00:00:00Z')-364*DAY).toISOString().slice(0,10);
  if(input.since<cutoff||input.until>today)return false;
  if(!exact(metrics,['since','until','timezone','slots','total','byHour'])||metrics.since!==input.since||metrics.until!==input.until||metrics.timezone!=='Asia/Seoul'||!Array.isArray(metrics.slots)||metrics.slots.length!==days*24||!Array.isArray(metrics.byHour)||metrics.byHour.length!==24)return false;
  const start=Date.parse(input.since+'T00:00:00Z');
  if(!metrics.slots.every((row,index)=>exact(row,['date','hour','observed','cost','purchaseRevenue','roas'])&&row.date===new Date(start+Math.floor(index/24)*DAY).toISOString().slice(0,10)&&row.hour===index%24&&typeof row.observed==='boolean'&&money(row.cost)&&money(row.purchaseRevenue)&&row.roas===roas(row.cost,row.purchaseRevenue)&&(row.observed||row.cost===null&&row.purchaseRevenue===null&&row.roas===null)))return false;
  if(!summaryMatches(metrics.total,summarize(metrics.slots))||!metrics.byHour.every((row,hour)=>row.hour===hour&&summaryMatches(row,summarize(metrics.slots.filter(slot=>slot.hour===hour)),true)))return false;
  if(!Array.isArray(report.sources)||report.sources.length!==days||!report.sources.every((row,index)=>{
   const expectedDate=new Date(start+index*DAY).toISOString().slice(0,10),observed=metrics.slots.some(slot=>slot.date===expectedDate&&slot.observed);
   if(row?.date!==expectedDate)return false;
   if(row.status==='unavailable')return !observed&&exact(row,['date','status','reason'])&&['collection_deferred','network_error','rate_limited','upstream_error','invalid_response','unavailable','history_not_collected'].includes(row.reason);
   const keys=['date','status','observedAtMs','source','currency','vatIncluded','coverage','dataThroughMs','sourceTimes'];if(Object.hasOwn(row,'storage'))keys.push('storage');
   return exact(row,keys)&&(!Object.hasOwn(row,'storage')||['history','live'].includes(row.storage))&&['observed','no_data'].includes(row.status)&&(row.status==='observed')===observed&&stamp(row.observedAtMs)&&row.observedAtMs<=report.generatedAtMs&&row.source==='naver_searchad_stats'&&row.currency==='KRW'&&row.vatIncluded===true&&row.coverage==='unverified'&&row.dataThroughMs===null&&exact(row.sourceTimes,['compTm','cycleBaseTm'])&&sourceTime(row.sourceTimes.compTm)&&sourceTime(row.sourceTimes.cycleBaseTm);
  }))return false;
  if(!Array.isArray(report.warnings)||![warningValues.length,warningValues.length+1].includes(report.warnings.length)||!warningValues.every((warning,index)=>report.warnings[index]===warning)||report.warnings.length===4&&report.warnings[3]!=='history_available_since_collection_only')return false;
  if(report.sources.some(row=>Object.hasOwn(row,'storage')||row.reason==='history_not_collected')&&report.warnings.length!==4)return false;
  const expectedStatus=report.sources.some(row=>row.status==='unavailable')?'partial':metrics.total.observedHours===0?'no_data':metrics.total.observedHours<metrics.total.expectedHours?'partial':'observed';
  if(status!==expectedStatus)return false;
  const {id,...material}=report;return createHash('sha256').update(JSON.stringify(material)).digest('hex')===id;
 }catch{return false;}
}

const {renderAutobidPerformanceReportHtml}=require('./report-html.cjs');
module.exports={validGenerateInput,validatePerformanceReport,makeDailyPerformanceRow,makeDailyPerformance,validateDailyPerformance,renderPerformanceReportHtml:renderAutobidPerformanceReportHtml};
