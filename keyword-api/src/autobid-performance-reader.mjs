import {createHmac} from 'node:crypto';

const DAY=86400000,KST=32400000,MAX_BODY=131072;
const numeric=value=>typeof value==='string'&&/^[1-9][0-9]{0,15}$/.test(value);
const target=value=>typeof value==='string'&&/^(?:nad|nkw)-[A-Za-z0-9-]{1,100}$/.test(value);
const secret=value=>typeof value==='string'&&value.length>0&&value.length<=8192&&/^[\x21-\x7e]+$/.test(value);
const stamp=value=>Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000-KST;
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value.slice(0,4)>='2000'
 &&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const amount=value=>value===null||typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=Number.MAX_SAFE_INTEGER;
const count=value=>value===null||Number.isSafeInteger(value)&&value>=0;
const unavailable=reason=>({status:'unavailable',reason});
function metadata(value){
 if(typeof value!=='string'||!/^\d{12}$/.test(value))return null;
 return date(`${value.slice(0,4)}-${value.slice(4,6)}-${value.slice(6,8)}`)&&Number(value.slice(8,10))<24&&Number(value.slice(10,12))<60?value:null;
}
function hourOf(value){
 if(typeof value!=='string')return null;
 if(/^(?:[01]?\d|2[0-3])$/.test(value))return Number(value);
 const match=/^(\d{1,2})(?: hour ~ (\d{1,2}) hour|시\s*~\s*(\d{1,2})시)$/.exec(value);
 if(!match)return null;
 const from=Number(match[1]),until=Number(match[2]??match[3]);return from<24&&until===from+1?from:null;
}
function metrics(row,{purchase=false}={}){
 const read=key=>row[key]===undefined||row[key]===null?null:row[key];
 const values={impressions:read('impCnt'),clicks:read('clkCnt'),spendWon:read('salesAmt')};
 if(!Object.values(values).every(count))return null;
 if(purchase){
  values.purchases=read('purchaseCcnt');values.purchaseRevenue=read('purchaseConvAmt');
  if(!count(values.purchases)||!amount(values.purchaseRevenue))return null;
  values.conversionType=values.purchaseRevenue===null?'unknown':'purchase';
 }
 if([values.impressions,values.clicks,values.spendWon,...(purchase?[values.purchases,values.purchaseRevenue]:[])].every(value=>value===null))return null;
 return values;
}
async function boundedJson(response,signal){
 const reader=response.body?.getReader();if(!reader)throw Error('invalid_response');
 const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};
 signal.addEventListener('abort',cancel,{once:true});
 const chunks=[];let size=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY)throw Error('invalid_response');chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }finally{signal.removeEventListener('abort',cancel);cancel();try{reader.releaseLock();}catch{}}
}
const freeze=value=>{if(value&&typeof value==='object'){for(const item of Object.values(value))freeze(item);Object.freeze(value);}return value;};
const bindingOK=value=>value&&numeric(value.customerId)&&target(value.targetId)&&date(value.date);

/** Server-only read transport. A separate authenticated service must resolve
 * delegated customer/target authority before and after every call. No timer,
 * persistence, bid capability or implicit global fetch is created here. */
export function createAutobidPerformanceReader({enabled=false,apiKey,secretKey,customerId,fetcher,now=Date.now,timeoutMs=8000}={}){
 if(enabled!==true)return Object.freeze({readDaily:async()=>unavailable('disabled'),readHourly:async()=>unavailable('disabled')});
 if(!secret(apiKey)||!secret(secretKey)||!numeric(customerId)||typeof fetcher!=='function'||typeof now!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>8000)throw TypeError('invalid_configuration');
 const read=async(kind,input={})=>{
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['targetId','date','signal'].includes(key))||!target(input.targetId)||!date(input.date)||input.signal!==undefined&&!(input.signal instanceof AbortSignal))return unavailable('invalid_input');
  const targetId=input.targetId,day=input.date,externalSignal=input.signal;
  let started;try{started=now();}catch{return unavailable('invalid_clock');}if(!stamp(started))return unavailable('invalid_clock');
  const today=new Date(started+KST).toISOString().slice(0,10),age=(Date.parse(today)-Date.parse(day))/DAY;
  if(!Number.isInteger(age)||age<0||age>(kind==='hourly'?6:729))return unavailable('outside_horizon');
  if(externalSignal?.aborted)return unavailable('cancelled');
  const url=new URL('https://api.searchad.naver.com/stats');
  url.searchParams.set('ids',targetId);url.searchParams.set('fields',JSON.stringify(['impCnt','clkCnt','salesAmt',...(kind==='hourly'?['purchaseCcnt','purchaseConvAmt']:['ccnt','convAmt'])]));
  url.searchParams.set('timeRange',JSON.stringify({since:day,until:day}));url.searchParams.set('timeIncrement','allDays');if(kind==='hourly')url.searchParams.set('breakdown','hh24');
  const controller=new AbortController();let timedOut=false,response;
  const abort=()=>controller.abort();externalSignal?.addEventListener('abort',abort,{once:true});
  if(externalSignal?.aborted)controller.abort();
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  const cancelled=new Promise(resolve=>{const done=()=>resolve(unavailable(timedOut?'timeout':'cancelled'));if(controller.signal.aborted)done();else controller.signal.addEventListener('abort',done,{once:true});});
  try{
   const work=(async()=>{
    try{response=await fetcher(url,{method:'GET',headers:{'X-Timestamp':String(started),'X-API-KEY':apiKey,'X-Customer':customerId,
     'X-Signature':createHmac('sha256',secretKey).update(`${started}.GET./stats`).digest('base64')},signal:controller.signal,redirect:'error',cache:'no-store'});}
    catch{return unavailable('network_error');}
    if(controller.signal.aborted)return unavailable(timedOut?'timeout':'cancelled');
    if(response?.status!==200)return unavailable(response?.status===401||response?.status===403?'access_denied':response?.status===429?'rate_limited':'upstream_error');
    if(response.redirected===true)return unavailable('invalid_response');
    if(response.url){let actual;try{actual=new URL(response.url);}catch{return unavailable('invalid_response');}if(actual.origin!==url.origin||actual.pathname!==url.pathname)return unavailable('invalid_response');}
    let body;try{body=await boundedJson(response,controller.signal);}catch{return unavailable('invalid_response');}
    let observed;try{observed=now();}catch{return unavailable('invalid_clock');}if(!stamp(observed)||observed<started)return unavailable('invalid_clock');
    if(!body||typeof body!=='object'||Array.isArray(body)||!Array.isArray(body.data)||body.data.length>1)return unavailable('invalid_response');
    const accountMatches=value=>(typeof value==='string'&&numeric(value)||Number.isSafeInteger(value)&&value>0)&&String(value)===customerId;
    if(body.customerId!==undefined&&!accountMatches(body.customerId))return unavailable('invalid_response');
    const base={source:'naver_searchad_stats',kind,binding:{customerId,targetId,date:day},observedAtMs:observed,currency:'KRW',vatIncluded:true,
     coverage:'unverified',dataThroughMs:null,budgetEligible:false,sourceTimes:{compTm:metadata(body.compTm),cycleBaseTm:metadata(body.cycleBaseTm)}};
    if(body.data.length===0)return freeze({...base,status:'no_data',...(kind==='hourly'?{hours:[]}:{metrics:null,revenue:null,conversionType:'unknown'})});
    const row=body.data[0];if(!row||typeof row!=='object'||Array.isArray(row)||row.id!==targetId||row.customerId!==undefined&&!accountMatches(row.customerId)
     ||['dateStart','dateEnd'].some(key=>row[key]!==undefined&&row[key]!==day))return unavailable('invalid_response');
    if(kind==='daily'){
     const values=metrics(row),conversions=row.ccnt??null,conversionRevenue=row.convAmt??null;
     if(!values||!count(conversions)||!amount(conversionRevenue))return unavailable('invalid_response');
     return freeze({...base,status:'observed',metrics:values,revenue:null,conversionType:'unknown',allConversions:{count:conversions,revenue:conversionRevenue}});
    }
    if(!Array.isArray(row.breakdowns)||row.breakdowns.length>24)return unavailable('invalid_response');
    const hours=[];for(const item of row.breakdowns){
     if(!item||typeof item!=='object'||Array.isArray(item))return unavailable('invalid_response');
     const hour=hourOf(item.name),values=metrics(item,{purchase:true});if(hour===null||!values||hours.some(existing=>existing.hour===hour))return unavailable('invalid_response');
     hours.push({hour,...values});
    }
    const observedDay=new Date(observed+KST).toISOString().slice(0,10),observedHour=new Date(observed+KST).getUTCHours();
    // Future hours emitted as provider placeholders are not observations yet.
    const visible=hours.filter(item=>day!==observedDay||item.hour<=observedHour).sort((a,b)=>a.hour-b.hour);
    return freeze({...base,status:visible.length?'observed':'no_data',hours:visible});
   })();
   return await Promise.race([work,cancelled]);
  }catch{return unavailable('invalid_response');}
  finally{clearTimeout(timer);externalSignal?.removeEventListener('abort',abort);}
 };
 return Object.freeze({readDaily:input=>read('daily',input),readHourly:input=>read('hourly',input)});
}

/** Convert only explicitly bound provider hours. No report totals, missing
 * slots, budget coverage or generic conversion attribution are synthesized. */
export function toHourlyObservations(result,expectedBinding){
 if(!bindingOK(expectedBinding)||!bindingOK(result?.binding)||Object.keys(expectedBinding).some(key=>!['customerId','targetId','date'].includes(key))
  ||['customerId','targetId','date'].some(key=>expectedBinding[key]!==result.binding[key])||result.kind!=='hourly'||result.source!=='naver_searchad_stats'
  ||!['observed','no_data'].includes(result.status)||result.coverage!=='unverified'||result.dataThroughMs!==null||result.budgetEligible!==false||result.currency!=='KRW'||result.vatIncluded!==true
  ||!stamp(result.observedAtMs)||!Array.isArray(result.hours)||result.hours.length>24||result.status==='no_data'&&result.hours.length!==0||result.status==='observed'&&result.hours.length===0)return null;
 const observedDay=new Date(result.observedAtMs+KST).toISOString().slice(0,10),observedHour=new Date(result.observedAtMs+KST).getUTCHours();
 if(expectedBinding.date>observedDay)return null;
 const hours=new Set(),observations=[];
 for(const row of result.hours){
  if(!row||!Number.isInteger(row.hour)||row.hour<0||row.hour>23||hours.has(row.hour)||expectedBinding.date===observedDay&&row.hour>observedHour||!count(row.impressions)||!count(row.clicks)||!count(row.spendWon)||!count(row.purchases)||!amount(row.purchaseRevenue)
   ||row.conversionType!==(row.purchaseRevenue===null?'unknown':'purchase'))return null;
  hours.add(row.hour);observations.push({date:expectedBinding.date,hour:row.hour,cost:row.spendWon,revenue:row.purchaseRevenue,conversionType:row.conversionType});
 }
 return observations;
}

/** Metadata accepted by planHourlyCollection; 'observed' means a snapshot was
 * captured, not that all hours or attributed conversions have become final. */
export function toPerformanceCollectionRecord({result,expectedBinding,attemptedAtMs}={}){
 if(!stamp(attemptedAtMs)||!bindingOK(expectedBinding))return null;
 if(result?.status==='unavailable')return {date:expectedBinding.date,status:'unavailable',lastAttemptMs:attemptedAtMs,lastSuccessMs:null};
 if(toHourlyObservations(result,expectedBinding)===null||result.observedAtMs<attemptedAtMs)return null;
 return {date:expectedBinding.date,status:result.status==='no_data'?'no_data':'observed',lastAttemptMs:result.observedAtMs,lastSuccessMs:result.observedAtMs};
}
