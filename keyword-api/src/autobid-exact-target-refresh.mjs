import {isDeepStrictEqual} from 'node:util';
import {createAutobidRegisteredProductObservation} from './autobid-registered-product-observation.mjs';
import {readStrictRequestJson} from './advertiser-request-json.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const valid=x=>x&&Object.keys(x).length===4&&uuid(x.connectionId)&&['campaignId','groupId','productId'].every((k,i)=>typeof x[k]==='string'&&new RegExp('^'+['cmp','grp','nad'][i]+'-[A-Za-z0-9-]{1,100}$').test(x[k]));
const bindingKeys=['ownerId','connectionId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration','connectionGeneration','campaignId','groupId','productId','readAllowed'];
const binding=x=>Object.fromEntries(bindingKeys.map(k=>[k,x?.[k]]));
/** Explicit proof refresh, separate from the read-only reporting observer. A
 * registered row supplies IDs only. All three exact signed GETs and current
 * authority must succeed before the existing transactional proof writer runs. */
export function createAutobidExactTargetRefresh({resolveTarget,resolveFreshTarget,recordCatalogTargets,getOperatorCredentials,fetcher,now=Date.now}={}){
 if(![resolveTarget,resolveFreshTarget,recordCatalogTargets,getOperatorCredentials,fetcher,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 const observer=createAutobidRegisteredProductObservation({enabled:true,resolveTarget,getOperatorCredentials,fetcher,now});
 return async ({actor,...scope},{signal}={})=>{
  if(!valid(scope)||signal?.aborted)return false;
  const request={actor,connectionId:scope.connectionId,productId:scope.productId};
  try{
   const initial=await resolveTarget(request);if(!initial||scopeKeys.some(k=>initial[k]!==scope[k]))return false;
   const expected=binding(initial),observed=await observer.read(request,{signal});
   if(signal?.aborted||observed?.ok!==true||scopeKeys.some(k=>observed[k]!==scope[k]))return false;
   const after=await resolveTarget(request);if(signal?.aborted||!isDeepStrictEqual(binding(after),expected))return false;
   if(await recordCatalogTargets({actor,binding:after,campaignId:scope.campaignId,groupId:scope.groupId,productIds:[scope.productId],verifiedUntil:new Date(now()+300000).toISOString()})!==true)return false;
   const final=await resolveFreshTarget(request);return !signal?.aborted&&isDeepStrictEqual(binding(final),expected);
  }catch{return false;}
 };
}
export function createAutobidExactTargetRefreshHttp({origin,verifySession,verifyOperator,allowRequest,refresh,now=Date.now}={}){
 if(![verifySession,verifyOperator,allowRequest,refresh,now].every(x=>typeof x==='function')||new URL(origin).origin!==origin||!origin.startsWith('https://'))throw TypeError('invalid_dependencies');
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','vary':'Origin','x-content-type-options':'nosniff'},reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  const url=new URL(req.url);if(url.pathname!=='/api/autobid-target-refresh'||url.search||url.hash)return reply(404,{ok:false});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});headers['access-control-allow-origin']=origin;
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')??'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')??''))return reply(400,{ok:false});
  try{
   const scope=await readStrictRequestJson(req,2048);if(!valid(scope))return reply(400,{ok:false});
   const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor.sessionId)||!Number.isSafeInteger(actor.expiresAtMs)||actor.expiresAtMs<=now())return reply(401,{ok:false});
   if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   const ok=await refresh({actor,...scope},{signal:req.signal});
   const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||after?.expiresAtMs!==actor.expiresAtMs||after?.generation!==actor.generation||actor.expiresAtMs<=now()||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
   return ok?reply(200,{ok:true,...scope}):reply(409,{ok:false});
  }catch{return reply(503,{ok:false});}
 };
}
