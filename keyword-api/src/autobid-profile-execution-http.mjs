import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {validProfileExecutionInput} from './autobid-profile-execution.mjs';
import {validExecutionControlState} from './autobid-execution-control-store.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export function createAutobidProfileExecutionHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,start,now=Date.now}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_configuration');}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,start,now].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,vary:'Origin','x-content-type-options':'nosniff'},reply=(s,b)=>new Response(JSON.stringify(b),{status:s,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});let target;try{target=new URL(request.url);}catch{return reply(404,{ok:false});}if(target.pathname!=='/api/autobid-profile-execution'||target.search||target.hash)return reply(404,{ok:false});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  let input;try{input=await readStrictRequestJson(request,4096);}catch{return reply(400,{ok:false});}if(!validProfileExecutionInput(input))return reply(400,{ok:false});
  try{const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor.sessionId)||!Number.isSafeInteger(actor.expiresAtMs))return reply(401,{ok:false});if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   const value=await start({actor,input,token,signal:request.signal});const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
   if(value?.ok!==true)return reply(409,{ok:false,reason:['disabled','group_busy','rank_source_not_ready','target_unavailable','profile_changed','profile_not_applied','control_unavailable','control_changed','resume_not_ready','cross_exclusion_not_ready','reservation_time_passed','start_unconfirmed'].includes(value?.reason)?value.reason:'start_unconfirmed'});
   if(value.profileId!==input.profileId||value.profileRevision!==input.expectedProfileRevision||!validExecutionControlState(value.state,now())||!(value.automationState==='awaiting_observations'&&value.state.running===true||input.action==='start'&&value.automationState==='reserved'&&value.state.running===false&&!value.state.inFlight)||value.advertisingChanged!==false)return reply(409,{ok:false,reason:'start_unconfirmed'});
   return reply(200,value);
  }catch{return reply(503,{ok:false});}
 };
}
