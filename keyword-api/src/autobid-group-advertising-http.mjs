import {readStrictRequestJson} from './advertiser-request-json.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export function validGroupAdvertisingInput(x){const common=['action','connectionId','campaignId','groupId','productId'];if(!uuid(x?.connectionId)||!id(x.campaignId,'cmp')||!id(x.groupId,'grp')||!id(x.productId,'nad'))return false;if(x.action==='read')return exact(x,common);return x.action==='update'&&exact(x,[...common,'operationId','expectedEnabled','expectedFingerprint','enabled'])&&uuid(x.operationId)&&typeof x.expectedEnabled==='boolean'&&typeof x.enabled==='boolean'&&typeof x.expectedFingerprint==='string'&&/^[a-f0-9]{64}$/.test(x.expectedFingerprint);}
const reasons=new Set(['disabled','invalid_input','writes_disabled','write_not_authorized','automation_stop_required','group_switch_unresolved','authorization_changed','version_conflict','journal_unavailable','operation_already_recorded','write_result_unknown','pre_send_failed','cancelled','provider_unavailable']);
/** Ad switch and automatic bid control are intentionally separate actions. */
export function createAutobidGroupAdvertisingHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,provider,prepareTarget=async()=>true,now=Date.now}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_configuration');}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,provider?.read,provider?.change,prepareTarget,now].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,vary:'Origin','x-content-type-options':'nosniff'},reply=(s,b)=>new Response(JSON.stringify(b),{status:s,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});let target;try{target=new URL(request.url);}catch{return reply(404,{ok:false});}if(target.pathname!=='/api/autobid-group-advertising'||target.search||target.hash)return reply(404,{ok:false});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  let input;try{input=await readStrictRequestJson(request,4096);}catch{return reply(400,{ok:false});}if(!validGroupAdvertisingInput(input))return reply(400,{ok:false});
  try{const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor.sessionId)||!Number.isSafeInteger(actor.expiresAtMs)||now()>=actor.expiresAtMs)return reply(401,{ok:false});if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   if(!await prepareTarget({actor,connectionId:input.connectionId,productId:input.productId,token,signal:request.signal}))return reply(409,{ok:false,status:'blocked',reason:'provider_unavailable'});
   const {action,...body}=input,result=await provider[action==='read'?'read':'change']({...body,actor},{signal:request.signal});
   const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||after?.expiresAtMs!==actor.expiresAtMs||after?.generation!==actor.generation||await verifyOperator(actor.id)!==true||now()>=actor.expiresAtMs)return reply(401,{ok:false});
   if(result?.ok===true){
    if(['connectionId','campaignId','groupId','productId'].some(k=>result[k]!==input[k])||!['groupEnabled','campaignEnabled','adEnabled','automationRunning','inFlight','writeEnabled'].every(k=>typeof result[k]==='boolean')||![true,false,null].includes(result.servingEligible)||!['groupStatus','campaignStatus','adStatus'].every(k=>typeof result[k]==='string'&&/^[A-Z0-9_]{1,100}$/.test(result[k]))||!Number.isSafeInteger(result.fetchedAtMs)||result.fetchedAtMs<0||result.fetchedAtMs>now()||typeof result.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(result.fingerprint)||result.status!==(action==='read'?'observed':'observed_applied')||action==='update'&&(result.operationId!==input.operationId||typeof result.changed!=='boolean'))return reply(503,{ok:false});
    return reply(200,Object.fromEntries(['ok','status','connectionId','campaignId','groupId','productId','groupEnabled','groupStatus','campaignEnabled','campaignStatus','adEnabled','adStatus','servingEligible','automationRunning','inFlight','fetchedAtMs','fingerprint','writeEnabled',...(action==='update'?['operationId','changed']:[])].map(k=>[k,result[k]])));
   }
   if(result?.ok!==false||!reasons.has(result.reason)||!['blocked','recorded','unconfirmed','unavailable'].includes(result.status))return reply(503,{ok:false});return reply(result.status==='unavailable'?503:409,{ok:false,status:result.status,reason:result.reason,...(result.status==='recorded'&&['reserved','sending','applied','unknown','blocked'].includes(result.outcome)?{outcome:result.outcome}:{})});
  }catch{return reply(503,{ok:false});}
 };
}
