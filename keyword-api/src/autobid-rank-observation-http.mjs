import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {validRankSourceIssue} from './autobid-rank-observation-store.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export function createAutobidRankObservationHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,store}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_configuration');}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,store?.issue,store?.ingest].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,vary:'Origin','x-content-type-options':'nosniff'},reply=(s,b)=>new Response(JSON.stringify(b),{status:s,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});let target;try{target=new URL(request.url);}catch{return reply(404,{ok:false});}if(target.pathname!=='/api/autobid-rank-observations'||target.search||target.hash)return reply(404,{ok:false});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  let input;try{input=await readStrictRequestJson(request,131072);}catch{return reply(400,{ok:false});}
  const issue=input?.action==='issue'&&validRankSourceIssue(Object.fromEntries(Object.entries(input).filter(([k])=>k!=='action'))),ingest=input?.action==='ingest'&&exact(input,['action','challenge','capture','signature']);if(!issue&&!ingest)return reply(400,{ok:false});
  try{const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor.sessionId)||!Number.isSafeInteger(actor.expiresAtMs))return reply(401,{ok:false});if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   const value=issue?await store.issue({actor,input:Object.fromEntries(Object.entries(input).filter(([k])=>k!=='action'))}):await store.ingest({actor,challenge:input.challenge,capture:input.capture,signature:input.signature});
   const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
   if(value?.ok!==true)return reply(409,{ok:false,reason:['rule_not_prepared','rule_profile_mismatch','collector_rate_limit','challenge_unavailable'].includes(value?.reason)?value.reason:'source_unavailable'});
   return reply(200,{...value,execution:'disabled'});
  }catch{return reply(503,{ok:false});}
 };
}
