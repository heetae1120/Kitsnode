import {validProductDraft} from './autobid-product-draft-http.mjs';
import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {validExecutionControlState} from './autobid-execution-control-store.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function validExecutionControlInput(body){
 if(!uuid(body?.connectionId)||!/^nad-[A-Za-z0-9-]{1,100}$/.test(body?.productId))return false;
 if(body.action==='status')return exact(body,['action','connectionId','productId']);
 if(body.action==='start_saved')return exact(body,['action','connectionId','productId','operationId','expectedRevision','settings'])&&uuid(body.operationId)&&Number.isSafeInteger(body.expectedRevision)&&body.expectedRevision>0&&validProductDraft(body.settings)&&body.settings.dailyBudget>0;
 if(body.action==='stop')return (exact(body,['action','connectionId','productId','operationId','ruleId'])||exact(body,['action','connectionId','productId','operationId','ruleId','expectedRuleVersion','expectedControlVersion'])&&['expectedRuleVersion','expectedControlVersion'].every(k=>Number.isSafeInteger(body[k])&&body[k]>=0))&&uuid(body.operationId)&&uuid(body.ruleId);
 return body.action==='start'&&exact(body,['action','connectionId','productId','operationId','review'])&&uuid(body.operationId)
  &&exact(body.review,['ruleId','ruleVersion','controlVersion','settingsFingerprint','date','spendWon','observedAtMs'])&&uuid(body.review.ruleId)
  &&['ruleVersion','controlVersion','spendWon','observedAtMs'].every(k=>Number.isSafeInteger(body.review[k])&&body.review[k]>=0)
  &&/^[a-f0-9]{64}$/.test(body.review.settingsFingerprint)&&/^\d{4}-\d{2}-\d{2}$/.test(body.review.date);
}
/** Request controls one existing approved rule; never creates approval or starts a host. */
export function createAutobidExecutionControlHttp({enabled=false,origin,verifySession,allowRequest,store,now=Date.now,timeoutMs=10000}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(url.protocol!=='https:'||url.origin!==origin||![verifySession,allowRequest,store?.control,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>45000)throw TypeError('invalid_dependencies');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'},reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});headers['access-control-allow-origin']=origin;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  const controller=new AbortController(),signal=controller.signal,relay=()=>controller.abort(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  request.signal.addEventListener('abort',relay,{once:true});if(request.signal.aborted)controller.abort();
  const aborted=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return fn();}),aborted]);
  try{
   const body=await call(()=>readStrictRequestJson(request,16384));if(!validExecutionControlInput(body))return reply(400,{ok:false});
   const actor=await call(()=>verifySession(token));if(!actor)return reply(401,{ok:false});
   if(await call(()=>allowRequest(actor.id))!==true)return reply(429,{ok:false});
   const state=await call(()=>store.control({...body,actor:{...actor},signal,...(body.action==='start_saved'?{token}:{})}));
   const after=await call(()=>verifySession(token));if(!after||!['id','sessionId','expiresAtMs','generation'].every(k=>after[k]===actor[k]))return reply(401,{ok:false});
   if(body.action==='start_saved'&&['individual_bid_setup_unavailable','product_observation_unavailable','individual_bid_setup_unconfirmed','current_bid_outside_bounds'].includes(state?.error))return reply(409,{ok:false,reason:state.error});
   if(!validExecutionControlState(state,now())||now()>=actor.expiresAtMs)return reply(409,{ok:false});
   return reply(200,{ok:true,state});
  }catch{return reply(503,{ok:false});}
  finally{controller.abort();clearTimeout(timer);request.signal.removeEventListener('abort',relay);}
 };
}
