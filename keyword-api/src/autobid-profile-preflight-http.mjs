import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {validAdvertisingProfileScope,profileUuid} from './autobid-advertising-profiles.mjs';
const validInput=x=>x&&Object.keys(x).length===6&&['connectionId','campaignId','groupId','productId','profileId','expectedProfileRevision'].every(k=>Object.hasOwn(x,k))&&validAdvertisingProfileScope(x)&&profileUuid(x.profileId)&&Number.isSafeInteger(x.expectedProfileRevision)&&x.expectedProfileRevision>0;

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export function createAutobidProfilePreflightHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,preflight,now=Date.now}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_configuration');}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,preflight,now].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,vary:'Origin','x-content-type-options':'nosniff'},reply=(s,b)=>new Response(JSON.stringify(b),{status:s,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});let target;try{target=new URL(request.url);}catch{return reply(404,{ok:false});}if(target.pathname!=='/api/autobid-profile-preflight'||target.search||target.hash)return reply(404,{ok:false});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  let input;try{input=await readStrictRequestJson(request,4096);}catch{return reply(400,{ok:false});}if(!validInput(input))return reply(400,{ok:false});
  try{const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor.sessionId)||(!Number.isSafeInteger(actor.expiresAtMs)||actor.expiresAtMs<=now()))return reply(401,{ok:false});if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   const value=await preflight({actor,input,signal:request.signal});const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||after?.expiresAtMs!==actor.expiresAtMs||after?.generation!==actor.generation||now()>=actor.expiresAtMs||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
   if(value?.ok!==true){const reasons=['disabled','group_busy','rank_source_not_ready','permission_required','target_unavailable','profile_changed','profile_not_applied','control_unavailable','control_changed','budget_reached','budget_unavailable','unresolved_attempt','execution_disabled','target_unverified','authority_changed','cancelled','clock_unavailable','preflight_unavailable'];return reply(409,{ok:false,reason:reasons.includes(value?.reason)?value.reason:'preflight_unavailable'});}
   if(value.mode!=='read_only'||value.profileId!==input.profileId||value.profileRevision!==input.expectedProfileRevision||!Number.isSafeInteger(value.checkedAtMs)||value.checkedAtMs<0||value.checkedAtMs>now()||typeof value.individualBidSetupRequired!=='boolean')return reply(503,{ok:false});
   return reply(200,{ok:true,mode:'read_only',profileId:value.profileId,profileRevision:value.profileRevision,checkedAtMs:value.checkedAtMs,individualBidSetupRequired:value.individualBidSetupRequired});
  }catch{return reply(503,{ok:false});}
 };
}
