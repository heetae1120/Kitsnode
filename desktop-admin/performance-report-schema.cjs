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
function validGenerateInput(value){if(!exact(value,['connectionId','productId','since','until'])||!uuid(value.connectionId)||!product(value.productId)||!date(value.since)||!date(value.until))return false;const days=(Date.parse(value.until+'T00:00:00Z')-Date.parse(value.since+'T00:00:00Z'))/DAY+1;return Number.isInteger(days)&&days>=1&&days<=7;}
/** All renderer-bound fields are allowlisted and independently recalculated.
 * The report hash is an integrity check, not authority or a spend proof. */
function validatePerformanceReport(report,input,status){
 try{
  if(!validGenerateInput(input)||!exact(report,['version','scope','generatedAtMs','metrics','sources','budgetEligible','coverage','delivery','warnings','id'])||report.version!==1||!stamp(report.generatedAtMs)||!digest(report.id)||report.budgetEligible!==false||report.coverage!=='unverified'||report.delivery!=='manual_review')return false;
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
module.exports={validGenerateInput,validatePerformanceReport,renderPerformanceReportHtml:renderAutobidPerformanceReportHtml};
