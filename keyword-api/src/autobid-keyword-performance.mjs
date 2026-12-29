import {createHmac} from 'node:crypto';
import {createAccountResolver} from './naver-account-map.mjs';
import {readStrictRequestJson} from './advertiser-request-json.mjs';
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const bindingKeys=['ownerId',...scopeKeys,'customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration'];
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const validScope=x=>exact(x,scopeKeys)&&uuid(x.connectionId)&&['campaignId','groupId','productId'].every((k,i)=>typeof x[k]==='string'&&new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(x[k]));
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const secret=x=>typeof x==='string'&&/^[\x21-\x7e]{1,8192}$/.test(x);
const validBinding=x=>x&&uuid(x.ownerId)&&uuid(x.connectionId)&&uuid(x.delegationGeneration)&&uuid(x.authorityGeneration)&&numeric(x.customerId)&&numeric(x.adAccountId)&&Number.isSafeInteger(x.connectionRevision)&&x.connectionRevision>0;
const same=(a,b)=>a&&b&&bindingKeys.every(k=>a[k]===b[k]);
const failure=reason=>({ok:false,reason});
const keywordCacheMs=15*60*1000;
const koreanDay=at=>new Date(at+9*60*60*1000).toISOString().slice(0,10);

function savedKeywords(cache,key,at){
 const value=cache?.read(key,at);
 if(!value||!Number.isSafeInteger(value.observedAtMs)||value.observedAtMs>at||at-value.observedAtMs>=keywordCacheMs||
    !Array.isArray(value.rows)||value.rows.length>1000)return null;
 try{
  const rows=parseKeywordPerformance(value.rows.map(({keyword,impressions,clicks,cost,directConversionRate})=>
    ({schKeyword:keyword,impCnt:impressions,clkCnt:clicks,salesAmt:cost,drtCrto:directConversionRate})));
  return {rows,observedAtMs:value.observedAtMs};
 }catch{return null;}
}

/** Same fixed last-30-days product search-term endpoint as the provider UI.
 * drtCrto is a direct conversion RATE, never a count or inferred purchases. */
export function parseKeywordPerformance(data){
 if(!Array.isArray(data)||data.length>1000)throw Error('invalid_response');
 const seen=new Set();
 const rows=data.map(row=>{
  if(!row||typeof row.schKeyword!=='string'||!row.schKeyword.trim()||row.schKeyword.length>100||/[\u0000-\u001f\u007f]/.test(row.schKeyword)||seen.has(row.schKeyword)||!['impCnt','clkCnt','salesAmt'].every(k=>Number.isSafeInteger(row[k])&&row[k]>=0)||!(row.drtCrto===null||row.drtCrto===undefined||typeof row.drtCrto==='number'&&Number.isFinite(row.drtCrto)&&row.drtCrto>=0))throw Error('invalid_response');
  seen.add(row.schKeyword);return {keyword:row.schKeyword,impressions:row.impCnt,clicks:row.clkCnt,cost:row.salesAmt,directConversionRate:row.drtCrto??null};
 });
 return rows.sort((a,b)=>b.impressions-a.impressions||b.clicks-a.clicks||a.keyword.localeCompare(b.keyword,'ko'));
}
async function boundedJson(response){
 const reader=response?.body?.getReader();if(!reader)throw Error('invalid_response');const chunks=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>1048576)throw Error('oversize');chunks.push(part.value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
}
export async function readNaverKeywordPerformance({apiKey,secretKey,customerId,productId,fetcher,signal,now=Date.now}){
 if(!secret(apiKey)||!secret(secretKey)||!numeric(customerId)||!/^nad-[A-Za-z0-9-]{1,100}$/.test(productId))throw Error('invalid_configuration');
 const timestamp=String(now()),signature=createHmac('sha256',secretKey).update(`${timestamp}.GET./stats`).digest('base64');
 const response=await fetcher('https://api.searchad.naver.com/stats?'+new URLSearchParams({id:productId,statType:'NPLA_SCH_KEYWORD'}),{method:'GET',headers:{'X-API-KEY':apiKey,'X-Customer':customerId,'X-Timestamp':timestamp,'X-Signature':signature},signal,redirect:'error',credentials:'omit',cache:'no-store'});
 if(response.status!==200)throw Error(response.status===429?'rate_limited':'upstream_unavailable');
 return parseKeywordPerformance(await boundedJson(response));
}
export function createKeywordPerformanceHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,prepareTarget,resolveTarget,getOperatorCredentials,fetcher,now=Date.now,cache}={}){
 if(!enabled)return async()=>new Response(null,{status:404});
 if(![verifySession,verifyOperator,allowRequest,prepareTarget,resolveTarget,getOperatorCredentials,fetcher,now].every(x=>typeof x==='function')||new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('invalid_configuration');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,vary:'Origin','x-content-type-options':'nosniff'},reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(request.headers.get('origin')!==origin)return reply(403,failure('access_denied'));
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST'||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,failure('invalid_input'));
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,failure('access_denied'));
  const controller=new AbortController(),signal=AbortSignal.any([controller.signal,request.signal]),timer=setTimeout(()=>controller.abort(),35000);
  try{
   const input=await readStrictRequestJson(request,2048);if(!validScope(input))return reply(400,failure('invalid_input'));
   const original=await verifySession(token);if(!uuid(original?.id)||!uuid(original.sessionId)||!Number.isSafeInteger(original.expiresAtMs)||original.expiresAtMs<=now()||await verifyOperator(original.id)!==true)return reply(401,failure('access_denied'));
   const actor=Object.freeze({...original});if(await allowRequest(actor.id)!==true)return reply(429,failure('rate_limited'));
   if(!await prepareTarget({actor,token,...input,signal}))return reply(403,failure('access_denied'));
   const bound=await resolveTarget({actor,connectionId:input.connectionId,productId:input.productId});if(!validBinding(bound)||!scopeKeys.every(k=>bound[k]===input[k]))return reply(403,failure('access_denied'));
   const binding=Object.freeze(Object.fromEntries(bindingKeys.map(k=>[k,bound[k]]))),credentials=await getOperatorCredentials();
   const transport=(url,options)=>fetcher(url,{...options,signal});
   const mapped=await createAccountResolver({...credentials,fetcher:transport,now,includeManagerAccounts:true})(binding.adAccountId);
   if(!mapped?.ok||mapped.customerId!==binding.customerId||mapped.adAccountId!==binding.adAccountId||!['OWNER','MASTER','READ_ONLY'].includes(mapped.role)||!same(binding,await resolveTarget({actor,connectionId:input.connectionId,productId:input.productId})))return reply(403,failure('access_denied'));
   const readAt=now(), day=koreanDay(readAt), key=['keywords-v1',actor.id,...Object.values(binding),day];
   const saved=savedKeywords(cache,key,readAt);
   const rows=saved?.rows??await readNaverKeywordPerformance({...credentials,customerId:binding.customerId,productId:input.productId,fetcher:transport,signal,now});
   const observedAtMs=saved?.observedAtMs??now();
   const after=await verifySession(token),latest=await resolveTarget({actor,connectionId:input.connectionId,productId:input.productId});
   if(signal.aborted||!after||['id','sessionId','expiresAtMs'].some(k=>after[k]!==actor[k])||after.expiresAtMs<=now()||await verifyOperator(actor.id)!==true||!same(binding,latest))return reply(403,failure('access_denied'));
   if(!saved&&day===koreanDay(observedAtMs))cache?.save(key,{rows,observedAtMs},observedAtMs,keywordCacheMs);
   return reply(200,{ok:true,...input,period:'last30days',observedAtMs,limit:1000,truncated:rows.length===1000,rows});
  }catch(error){return reply(409,failure(signal.aborted?'timeout':['invalid_response','rate_limited'].includes(error?.message)?error.message:'unavailable'));}
  finally{clearTimeout(timer);controller.abort();}
 };
}
