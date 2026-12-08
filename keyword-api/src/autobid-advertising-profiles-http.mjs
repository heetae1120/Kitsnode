import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {profileUuid,validAdvertisingProfileData,validAdvertisingProfileRequest,validAdvertisingProfileScope} from './autobid-advertising-profiles.mjs';

const validItem=x=>x&&profileUuid(x.id)&&Number.isSafeInteger(x.revision)&&x.revision>0&&typeof x.selected==='boolean'&&typeof x.createdAt==='string'&&Number.isFinite(Date.parse(x.createdAt))&&typeof x.updatedAt==='string'&&Number.isFinite(Date.parse(x.updatedAt))&&validAdvertisingProfileData(Object.fromEntries(['name','settings','representativeKeyword','searchSurface','device','schedule'].map(k=>[k,x[k]])));
export function createAutobidAdvertisingProfilesHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,store}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_configuration');}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,store?.call].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,vary:'Origin','x-content-type-options':'nosniff'};
  const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});
  let target;try{target=new URL(request.url);}catch{return reply(404,{ok:false});}
  if(target.pathname!=='/api/autobid-advertising-profiles'||target.search||target.hash)return reply(404,{ok:false});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  let input;try{input=await readStrictRequestJson(request,32768);}catch{return reply(400,{ok:false});}
  if(!validAdvertisingProfileRequest(input))return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!profileUuid(actor?.id)||!profileUuid(actor?.sessionId)||!Number.isSafeInteger(actor.expiresAtMs))return reply(401,{ok:false});
   if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});
   if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   const result=await store.call({actor:{id:actor.id,sessionId:actor.sessionId,expiresAtMs:actor.expiresAtMs},input});
   if(result?.ok===false)return reply(409,{ok:false,reason:['version_conflict','group_running','group_unresolved','not_found','profile_limit','operation_conflict'].includes(result.reason)?result.reason:'unavailable'});
   if(result?.ok!==true||!profileUuid(result.generation))return reply(409,{ok:false});
   const latest=await verifySession(token);if(latest?.id!==actor.id||latest?.sessionId!==actor.sessionId||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
   if(input.action==='overview'){
    if(!Array.isArray(result.items)||result.items.length>500||result.items.some(x=>!validItem(x)||!validAdvertisingProfileScope({...x,connectionId:input.connectionId}))||new Set(result.items.map(x=>x.id)).size!==result.items.length||Object.hasOwn(result,'selectedProfileId'))return reply(409,{ok:false});
   }else if(input.action==='list'){
    if(!Array.isArray(result.items)||result.items.length>100||result.items.some(x=>!validItem(x))||new Set(result.items.map(x=>x.id)).size!==result.items.length||!(result.selectedProfileId===null||profileUuid(result.selectedProfileId))||result.items.filter(x=>x.selected).length>1||result.items.find(x=>x.selected)?.id!==(result.selectedProfileId??undefined))return reply(409,{ok:false});
   }else if(input.action==='delete'?result.item!==null:!validItem(result.item))return reply(409,{ok:false});
   return reply(200,{...result,mode:'saved_profiles',execution:'disabled',...(input.action==='select'?{reason:'actual_rank_verification_required'}:{})});
  }catch{return reply(503,{ok:false});}
 };
}
