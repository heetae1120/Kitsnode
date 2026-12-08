import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {validCampaignBudget} from './autobid-campaign-budget-provider.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const campaign=x=>typeof x==='string'&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export function validCampaignBudgetInput(b){
 if(!uuid(b?.connectionId)||!campaign(b?.campaignId))return false;
 if(b.action==='read')return exact(b,['action','connectionId','campaignId']);
 return b.action==='update'&&exact(b,['action','connectionId','campaignId','operationId','expectedBudget','expectedFingerprint','useDailyBudget','dailyBudget'])&&uuid(b.operationId)&&validCampaignBudget(b.expectedBudget)&&typeof b.expectedFingerprint==='string'&&/^[a-f0-9]{64}$/.test(b.expectedFingerprint)&&validCampaignBudget({useDailyBudget:b.useDailyBudget,dailyBudget:b.dailyBudget});
}
const reasons=new Set(['disabled','invalid_input','writes_disabled','write_not_authorized','authorization_changed','version_conflict','journal_unavailable','operation_already_recorded','write_result_unknown','pre_send_failed','cancelled','provider_unavailable']);
const outcomes=new Set(['reserved','sending','applied','unknown','blocked']);
/** Authenticated same-origin boundary. Provider receives server actor only and
 * owns independent authorization plus durable mutation journal. No credentials
 * or client-supplied provider binding are accepted. */
export function createAutobidCampaignBudgetHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,provider,now=Date.now}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,provider?.read,provider?.change,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'},reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});headers['access-control-allow-origin']=origin;
  let target;try{target=new URL(request.url);}catch{return reply(404,{ok:false});}if(target.pathname!=='/api/autobid-campaign-budget'||target.search||target.hash)return reply(404,{ok:false});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  try{
   const body=await readStrictRequestJson(request,16384);if(!validCampaignBudgetInput(body))return reply(400,{ok:false});
   const supplied=await verifySession(token);if(!uuid(supplied?.id)||!uuid(supplied?.sessionId)||supplied.expiresAtMs!==undefined&&(!Number.isSafeInteger(supplied.expiresAtMs)||now()>=supplied.expiresAtMs))return reply(401,{ok:false});
   const actor={id:supplied.id,sessionId:supplied.sessionId,...(supplied.expiresAtMs!==undefined?{expiresAtMs:supplied.expiresAtMs}:{})};
   if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   if(request.signal.aborted)return reply(503,{ok:false});
   const {action,...input}=body,result=await provider[action==='read'?'read':'change']({...input,actor},{signal:request.signal});
   const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||after?.expiresAtMs!==actor.expiresAtMs||after?.generation!==supplied.generation||actor.expiresAtMs!==undefined&&now()>=actor.expiresAtMs||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
   if(result?.ok===true){
    if(result.connectionId!==body.connectionId||result.campaignId!==body.campaignId||!validCampaignBudget(result.budget)||!Number.isSafeInteger(result.fetchedAtMs)||result.fetchedAtMs<0||result.fetchedAtMs>now()||!/^[a-f0-9]{64}$/.test(result.fingerprint)||typeof result.writeEnabled!=='boolean'||result.budgetEnforced!==false||result.status!==(action==='read'?'observed':'observed_applied')||action==='update'&&result.operationId!==body.operationId)return reply(503,{ok:false});
    return reply(200,{ok:true,status:result.status,connectionId:result.connectionId,campaignId:result.campaignId,...(action==='update'?{operationId:result.operationId}:{}),budget:{useDailyBudget:result.budget.useDailyBudget,dailyBudget:result.budget.dailyBudget},fetchedAtMs:result.fetchedAtMs,fingerprint:result.fingerprint,writeEnabled:result.writeEnabled,budgetEnforced:false});
   }
   if(result?.ok!==false||!reasons.has(result.reason)||!['blocked','recorded','unconfirmed','unavailable'].includes(result.status))return reply(503,{ok:false});
   return reply(result.status==='unavailable'?503:409,{ok:false,status:result.status,reason:result.reason,...(result.status==='recorded'&&outcomes.has(result.outcome)?{outcome:result.outcome,operationId:body.operationId}:{})});
  }catch{return reply(503,{ok:false});}
 };
}
