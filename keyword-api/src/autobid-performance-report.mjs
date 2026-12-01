import {createHash} from 'node:crypto';
import reportHtml from '../../desktop-admin/report-html.cjs';
import {makeAdminHourlyReport} from '../../src/lib/admin-hourly-report.ts';
import {toHourlyObservations} from './autobid-performance-reader.mjs';

const DAY=86400000,KST=32400000;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const bindingKeys=['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration'];
const validBinding=x=>x&&uuid(x.ownerId)&&uuid(x.connectionId)&&/^nad-[A-Za-z0-9-]{1,100}$/.test(x.productId)&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(x.campaignId)&&/^grp-[A-Za-z0-9-]{1,100}$/.test(x.groupId)&&['customerId','adAccountId'].every(key=>typeof x[key]==='string'&&/^[1-9][0-9]{0,15}$/.test(x[key]))&&Number.isSafeInteger(x.connectionRevision)&&x.connectionRevision>=1&&uuid(x.delegationGeneration)&&uuid(x.authorityGeneration);
const snapshot=x=>Object.freeze(Object.fromEntries(bindingKeys.map(key=>[key,x[key]])));
const matches=(a,b)=>validBinding(a)&&bindingKeys.every(key=>a[key]===b[key]);
export function fingerprintPerformanceBinding(value){if(!validBinding(value))throw Error('invalid_binding');return createHash('sha256').update(JSON.stringify(snapshot(value))).digest('hex');}
const unavailable=reason=>({ok:false,status:'unavailable',reason});

/** One bounded report for a server-authorized shopping product. No scheduler,
 * storage, bidding, delivery or external call is created implicitly. */
export function createAutobidPerformanceReportService({enabled=false,resolveTarget,readerForTarget,history,now=Date.now,timeoutMs=30000}={}){
 if(enabled!==true)return async()=>({ok:false,status:'disabled'});
 if(![resolveTarget,readerForTarget,now].every(fn=>typeof fn==='function')||history!==undefined&&(!history||![history.readDays,history.saveDay].every(fn=>typeof fn==='function'))||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw TypeError('invalid_dependencies');
 return async input=>{
  const {connectionId,productId,since,until}=input||{},actor=Object.freeze({...input?.actor});
  if(input?.signal!==undefined&&!(input.signal instanceof AbortSignal))return unavailable('invalid_input');
  if(input?.signal?.aborted)return unavailable('cancelled');
  if(!uuid(connectionId)||typeof productId!=='string'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(productId)||!validDate(since)||!validDate(until)||since>until)return unavailable('invalid_input');
  let start;try{start=now();}catch{return unavailable('invalid_clock');}
  if(!Number.isSafeInteger(start)||start<0||start>8640000000000000-KST)return unavailable('invalid_clock');
  const today=new Date(start+KST).toISOString().slice(0,10),liveCutoff=new Date(Date.parse(today+'T00:00:00Z')-6*DAY).toISOString().slice(0,10),cutoff=new Date(Date.parse(today+'T00:00:00Z')-(history?364:6)*DAY).toISOString().slice(0,10);
  if(until>today||since<cutoff)return unavailable('unsupported_period');
  const count=(Date.parse(until+'T00:00:00Z')-Date.parse(since+'T00:00:00Z'))/DAY+1;
  if(!Number.isInteger(count)||count<1||count>7)return unavailable('unsupported_period');
  const request=Object.freeze({actor,connectionId,productId});
  let timedOut=false;
  const controller=new AbortController(),signal=controller.signal,timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  const cancelled=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('report_timeout')),{once:true}));
  const relay=()=>controller.abort();input?.signal?.addEventListener('abort',relay,{once:true});if(input?.signal?.aborted)controller.abort();
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('report_cancelled');return fn();}),cancelled]);
  try{
   const resolved=await call(()=>resolveTarget(request));
   if(!validBinding(resolved)||resolved.connectionId!==connectionId||resolved.productId!==productId)return unavailable('access_denied');
   const binding=snapshot(resolved),saved=new Map();let reader;
   if(history&&since<liveCutoff){
    const storedUntil=until<liveCutoff?until:new Date(Date.parse(liveCutoff+'T00:00:00Z')-DAY).toISOString().slice(0,10);
    const stored=await call(()=>history.readDays({actor,binding,since,until:storedUntil,signal}));
    if(stored?.ok!==true||!Array.isArray(stored.days))return unavailable('history_unavailable');
    if(stored.days.length>count)return unavailable('invalid_response');
    for(const result of stored.days){
     const date=result?.binding?.date;
     if(!validDate(date)||date<since||date>storedUntil||saved.has(date))return unavailable('invalid_response');
     saved.set(date,structuredClone(result));
    }
    if(!matches(await call(()=>resolveTarget(request)),binding))return unavailable('access_denied');
   }
   if(until>=liveCutoff){reader=await call(()=>readerForTarget(binding,{actor,signal}));if(typeof reader?.readHourly!=='function')return unavailable('unavailable');}
   const observations=[],sources=[];let halted=false,lastClock=start;
   for(let offset=0;offset<count;offset++){
    const date=new Date(Date.parse(since+'T00:00:00Z')+offset*DAY).toISOString().slice(0,10);
    if(!matches(await call(()=>resolveTarget(request)),binding))return unavailable('access_denied');
    const historical=Boolean(history&&date<liveCutoff);
    if(historical&&!saved.has(date)){sources.push({date,status:'unavailable',reason:'history_not_collected'});continue;}
    if(!historical&&halted){sources.push({date,status:'unavailable',reason:'collection_deferred'});continue;}
    let result;
    if(historical)result=saved.get(date);
    else try{result=await call(()=>reader.readHourly({targetId:productId,date}));}catch{if(signal.aborted)return unavailable(timedOut?'timeout':'cancelled');result={status:'unavailable',reason:'network_error'};}
    if(!matches(await call(()=>resolveTarget(request)),binding))return unavailable('access_denied');
    if(!historical&&result?.status==='unavailable'){
     if(result.reason==='access_denied')return unavailable('access_denied');
     sources.push({date,status:'unavailable',reason:['network_error','rate_limited','upstream_error','invalid_response'].includes(result.reason)?result.reason:'unavailable'});halted=true;continue;
    }
    const rows=toHourlyObservations(result,{customerId:binding.customerId,targetId:productId,date});
    const checked=now();
    if(!Number.isSafeInteger(checked)||checked<lastClock)return unavailable('invalid_clock');lastClock=checked;
    const minimumObservedAt=historical?Date.parse(date+'T00:00:00Z')-KST:start;
    if(rows===null||!Array.isArray(rows)||!Number.isSafeInteger(result.observedAtMs)||result.observedAtMs<minimumObservedAt||result.observedAtMs>checked||result.coverage!=='unverified'||result.budgetEligible!==false||result.dataThroughMs!==null||result.currency!=='KRW'||result.vatIncluded!==true)return unavailable('invalid_response');
    if(history&&!historical){
     const stored=await call(()=>history.saveDay({actor,binding,result:structuredClone(result),signal}));
     if(stored?.ok!==true||typeof stored.stored!=='boolean')return unavailable('history_unavailable');
     if(!matches(await call(()=>resolveTarget(request)),binding))return unavailable('access_denied');
    }
    observations.push(...rows.map(row=>({...row})));
    sources.push({date,status:result.status,observedAtMs:result.observedAtMs,source:'naver_searchad_stats',currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,sourceTimes:{compTm:typeof result.sourceTimes?.compTm==='string'?result.sourceTimes.compTm.slice(0,128):null,cycleBaseTm:typeof result.sourceTimes?.cycleBaseTm==='string'?result.sourceTimes.cycleBaseTm.slice(0,128):null},...(history?{storage:historical?'history':'live'}:{})});
   }
   if(!matches(await call(()=>resolveTarget(request)),binding))return unavailable('access_denied');
   const generatedAtMs=now();if(!Number.isSafeInteger(generatedAtMs)||generatedAtMs<lastClock)return unavailable('invalid_clock');
   if(Number.isSafeInteger(actor.expiresAtMs)&&generatedAtMs>=actor.expiresAtMs)return unavailable('access_denied');
   const metrics=makeAdminHourlyReport({since,until,observations});
   const report={version:1,scope:{connectionId,productId,accountSuffix:binding.adAccountId.padStart(4,'0').slice(-4),bindingFingerprint:fingerprintPerformanceBinding(binding)},generatedAtMs,metrics,sources,budgetEligible:false,coverage:'unverified',delivery:'manual_review',warnings:['provider_data_may_change','missing_values_are_unknown','purchase_revenue_requires_explicit_purchase_fields',...(history?['history_available_since_collection_only']:[])]};
   const id=createHash('sha256').update(JSON.stringify(report)).digest('hex');
   return {ok:true,status:sources.some(row=>row.status==='unavailable')?'partial':observations.length===0?'no_data':metrics.total.observedHours<metrics.total.expectedHours?'partial':'observed',report:{...report,id}};
  }catch{return unavailable(signal.aborted?(timedOut?'timeout':'cancelled'):'unavailable');}
  finally{clearTimeout(timer);input?.signal?.removeEventListener('abort',relay);}
 };
}

export const renderAutobidPerformanceReportHtml=reportHtml.renderAutobidPerformanceReportHtml;
