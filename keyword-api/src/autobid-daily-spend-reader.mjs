import {createHmac} from 'node:crypto';

const KST=32400000,MAX_TIME=8640000000000000-KST,MAX_BODY=131072;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const accountText=x=>numeric(x)?x:Number.isSafeInteger(x)&&x>0?String(x):null;
const target=x=>typeof x==='string'&&/^(?:nad|nkw)-[A-Za-z0-9-]{1,100}$/.test(x);
const secret=x=>typeof x==='string'&&x.length>0&&x.length<=8192&&/^[\x21-\x7e]+$/.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=MAX_TIME;
const day=t=>new Date(t+KST).toISOString().slice(0,10);
const unavailable=reason=>({status:'unavailable',reason});
const bindingKeys=['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration'];
const bindingOK=x=>x&&['ownerId','connectionId','delegationGeneration','authorityGeneration'].every(k=>uuid(x[k]))&&/^nad-[A-Za-z0-9-]{1,100}$/.test(x.productId)&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(x.campaignId)&&/^grp-[A-Za-z0-9-]{1,100}$/.test(x.groupId)&&numeric(x.customerId)&&numeric(x.adAccountId)&&Number.isSafeInteger(x.connectionRevision)&&x.connectionRevision>=1;
const freeze=x=>{if(x&&typeof x==='object'){for(const v of Object.values(x))freeze(v);Object.freeze(x);}return x;};
function metadata(value){
 if(typeof value!=='string'||!/^\d{12}$/.test(value))return null;
 const date=`${value.slice(0,4)}-${value.slice(4,6)}-${value.slice(6,8)}`,parsed=Date.parse(date+'T00:00:00Z');
 return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===date&&Number(value.slice(8,10))<24&&Number(value.slice(10,12))<60?value:null;
}
async function boundedJson(response,signal){
 const reader=response.body?.getReader();if(!reader)throw Error('invalid_response');
 const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};
 signal.addEventListener('abort',cancel,{once:true});const chunks=[];let size=0;
 try{
  for(;;){if(signal.aborted)throw Error('cancelled');const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY)throw Error('invalid_response');chunks.push(value);}
  if(signal.aborted)throw Error('cancelled');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 }finally{signal.removeEventListener('abort',cancel);cancel();try{reader.releaseLock();}catch{}}
}
function createTransport({apiKey,secretKey,fetcher,now}){
 return async(url,customerId,signal)=>{
  const time=now();if(!stamp(time))return {ok:false,reason:'invalid_clock'};
  let response;
  try{response=await fetcher(url,{method:'GET',headers:{'X-Timestamp':String(time),'X-API-KEY':apiKey,'X-Customer':customerId,'X-Signature':createHmac('sha256',secretKey).update(`${time}.GET.${url.pathname}`).digest('base64')},signal,redirect:'error',cache:'no-store'});}catch{return {ok:false,reason:signal.aborted?'cancelled':'network_error'};}
  if(signal.aborted)return {ok:false,reason:'cancelled'};
  if(response?.status!==200)return {ok:false,reason:response?.status===401||response?.status===403?'access_denied':response?.status===429?'rate_limited':'upstream_error'};
  if(response.redirected===true)return {ok:false,reason:'invalid_response'};
  if(response.url){let actual;try{actual=new URL(response.url);}catch{return {ok:false,reason:'invalid_response'};}if(actual.origin!==url.origin||actual.pathname!==url.pathname)return {ok:false,reason:'invalid_response'};}
  try{return {ok:true,body:await boundedJson(response,signal)};}catch{return {ok:false,reason:signal.aborted?'cancelled':'invalid_response'};}
 };
}
async function bounded({signal:external,timeoutMs},work){
 const controller=new AbortController();let timedOut=false;
 const relay=()=>controller.abort();external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();
 const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
 const cancelled=new Promise(resolve=>{const abort=()=>resolve(unavailable(timedOut?'timeout':'cancelled'));if(controller.signal.aborted)abort();else controller.signal.addEventListener('abort',abort,{once:true});});
 try{return await Promise.race([Promise.resolve().then(()=>controller.signal.aborted?unavailable('cancelled'):work(controller.signal)),cancelled]);}
 catch{return unavailable(controller.signal.aborted?(timedOut?'timeout':'cancelled'):'unavailable');}
 finally{controller.abort();clearTimeout(timer);external?.removeEventListener('abort',relay);}
}

/** Reported KST-today cost only. It is not complete coverage or a guarantee
 * that actual spend is below a budget. No persistence, timer or write API. */
export function createAutobidDailySpendReader({enabled=false,apiKey,secretKey,customerId,fetcher,now=Date.now,timeoutMs=8000}={}){
 if(enabled!==true)return Object.freeze({readToday:async()=>unavailable('disabled')});
 if(!secret(apiKey)||!secret(secretKey)||!numeric(customerId)||![fetcher,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>8000)throw TypeError('invalid_configuration');
 const get=createTransport({apiKey,secretKey,fetcher,now});
 return Object.freeze({readToday(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['targetId','signal'].includes(k))||!target(input.targetId)||input.signal!==undefined&&!(input.signal instanceof AbortSignal))return Promise.resolve(unavailable('invalid_input'));
  const targetId=input.targetId;let started;try{started=now();}catch{return Promise.resolve(unavailable('invalid_clock'));}if(!stamp(started))return Promise.resolve(unavailable('invalid_clock'));
  const date=day(started);
  return bounded({signal:input.signal,timeoutMs},async signal=>{
   const url=new URL('https://api.searchad.naver.com/stats');url.searchParams.set('ids',targetId);url.searchParams.set('fields',JSON.stringify(['impCnt','clkCnt','salesAmt']));url.searchParams.set('timeRange',JSON.stringify({since:date,until:date}));url.searchParams.set('timeIncrement','allDays');
   const response=await get(url,customerId,signal);if(!response.ok)return unavailable(response.reason);
   const body=response.body,observed=now();if(!stamp(observed)||observed<started)return unavailable('invalid_clock');if(day(observed)!==date)return unavailable('day_changed');
   if(!body||typeof body!=='object'||Array.isArray(body)||!Array.isArray(body.data)||body.data.length>1)return unavailable('invalid_response');
   const accountMatches=x=>(typeof x==='string'&&numeric(x)||Number.isSafeInteger(x)&&x>0)&&String(x)===customerId;
   if(body.customerId!==undefined&&!accountMatches(body.customerId)||body.summary!==undefined&&(!body.summary||typeof body.summary!=='object'||Array.isArray(body.summary)||['dateStart','dateEnd'].some(k=>body.summary[k]!==undefined&&body.summary[k]!==date)))return unavailable('invalid_response');
   const emptyReport=body.data.length===0,compTm=metadata(body.compTm),cycleBaseTm=metadata(body.cycleBaseTm);
   // A successful, processed report for today's exact requested entity can
   // contain no metric rows (new/unserved ads). Its reported cumulative cost
   // is zero; this makes no claim about unreported real-time spend. An empty
   // body without current processing metadata remains unknown.
   const localMinute=new Date(observed+KST).toISOString().slice(0,16).replace(/[-T:]/g,'');
   if(emptyReport&&(!compTm||!cycleBaseTm||compTm.slice(0,8)!==date.replaceAll('-','')||cycleBaseTm.slice(0,8)!==date.replaceAll('-','')||cycleBaseTm>compTm||compTm>localMinute))return unavailable('no_data');
   const row=emptyReport?{id:targetId,salesAmt:0}:body.data[0];if(!row||typeof row!=='object'||Array.isArray(row)||row.id!==targetId||row.customerId!==undefined&&!accountMatches(row.customerId)||['dateStart','dateEnd'].some(k=>row[k]!==undefined&&row[k]!==date))return unavailable('invalid_response');
   if(row.salesAmt===undefined||row.salesAmt===null)return unavailable('spend_missing');
   if(!Number.isSafeInteger(row.salesAmt)||row.salesAmt<0)return unavailable('invalid_response');
   return freeze({status:'observed',source:'naver_searchad_daily_reported',basis:'reported_cumulative',coverage:'unverified',binding:{customerId,targetId,date},spendWon:row.salesAmt,observedAtMs:observed,currency:'KRW',vatIncluded:true,dataThroughMs:null,budgetEligible:false,mayBeDelayed:true,...(emptyReport?{emptyReport:true}:{}),sourceTimes:{compTm,cycleBaseTm}});
  });
 }});
}

/** Only server-resolved shopping product bindings are supported here. Operator
 * read mapping is checked before stats and current local authority afterwards. */
export function createBoundDailySpendReaderFactory({enabled=false,resolveTarget,getOperatorCredentials,fetcher,now=Date.now,timeoutMs=8000}={}){
 if(enabled!==true)return async()=>null;
 if(![resolveTarget,getOperatorCredentials,fetcher,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>8000)throw TypeError('invalid_dependencies');
 return async(binding,{actor,signal:external}={})=>{
  if(!bindingOK(binding)||!uuid(actor?.id)||!uuid(actor?.sessionId)||!Number.isSafeInteger(actor?.expiresAtMs)||external!==undefined&&!(external instanceof AbortSignal))return null;
  const expected=freeze(Object.fromEntries(bindingKeys.map(k=>[k,binding[k]]))),trustedActor=freeze({...actor});
  return Object.freeze({readToday(input={}){
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['targetId','signal'].includes(k))||input.targetId!==expected.productId||input.signal!==undefined&&!(input.signal instanceof AbortSignal))return Promise.resolve(unavailable('invalid_input'));
   const combined=external&&input.signal?AbortSignal.any([external,input.signal]):external??input.signal;
   return bounded({signal:combined,timeoutMs},async signal=>{
    const current=async()=>{if(signal.aborted)return false;const time=now();if(!stamp(time)||time>=trustedActor.expiresAtMs)return false;const value=await resolveTarget({actor:trustedActor,connectionId:expected.connectionId,productId:expected.productId}),after=now();return !signal.aborted&&stamp(after)&&after>=time&&after<trustedActor.expiresAtMs&&value&&bindingKeys.every(k=>value[k]===expected[k]);};
    if(!await current())return unavailable('access_denied');
    const supplied=await getOperatorCredentials();if(signal.aborted)return unavailable('cancelled');
    const credentials={apiKey:supplied?.apiKey,secretKey:supplied?.secretKey,principalCustomerId:supplied?.principalCustomerId};if(!secret(credentials.apiKey)||!secret(credentials.secretKey)||!numeric(credentials.principalCustomerId))return unavailable('unavailable');
    if(!await current())return unavailable('access_denied');
    const get=createTransport({...credentials,fetcher,now});let mapped=false;
    for(let page=0;page<10;page++){
     const url=new URL('https://api.searchad.naver.com/ad-accounts');url.searchParams.set('page',String(page));url.searchParams.set('size','100');
     const response=await get(url,credentials.principalCustomerId,signal);if(!response.ok)return unavailable(response.reason);
     const data=response.body;if(!data||!Array.isArray(data.content)||data.content.length>100||typeof data.last!=='boolean')return unavailable('invalid_response');
     const rows=data.content.filter(row=>accountText(row?.adAccountNo)===expected.adAccountId);if(rows.length>1)return unavailable('invalid_response');
     if(rows.length===1){const row=rows[0];if(accountText(row.adAccount?.masterCustomerId)!==expected.customerId||!['OWNER','MASTER','READ_ONLY'].includes(row.roleName))return unavailable('access_denied');mapped=true;break;}
     if(data.last)break;
    }
    if(!mapped||!await current())return unavailable('access_denied');
    const result=await createAutobidDailySpendReader({enabled:true,...credentials,customerId:expected.customerId,fetcher,now,timeoutMs}).readToday({targetId:expected.productId,signal});
    if(!await current())return unavailable('access_denied');return result;
   });
  }});
 };
}
