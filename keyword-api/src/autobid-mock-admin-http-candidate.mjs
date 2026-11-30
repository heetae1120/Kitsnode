import {readLimitedJson} from './limited-json.mjs';

// Unmounted, mock-only HTTP boundary. The injected operations must verify
// administrator authority themselves; the precheck below is only for rate
// limiting and must not replace their server and DB authorization checks.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function createMockAdminHttp({enabled=false,origin,verifySession,allowRequest,readStatus,setControl,readLatest}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404});
 if(origin!=='https://heetae1120.github.io'||![verifySession,allowRequest,readStatus,setControl].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async req=>{
  const headers={'cache-control':'no-store','content-type':'application/json','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];
  if(!token)return reply(401,{ok:false});
  if(Number(req.headers.get('content-length')||0)>1024)return reply(413,{ok:false});
  let body;try{body=await readLimitedJson(req,1024)}catch{return reply(400,{ok:false})}
  const isStatus=exact(body,['action'])&&body.action==='status';
  const isLatest=exact(body,['action'])&&body.action==='latest';
  const isControl=exact(body,['action','operationId','running'])&&body.action==='control'&&uuid(body.operationId)&&typeof body.running==='boolean';
  if(!isStatus&&!isControl&&!isLatest)return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!uuid(actor?.id))return reply(401,{ok:false});
   if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   const result=isStatus?await readStatus({token}):isLatest?(typeof readLatest==='function'?await readLatest({token}):null):await setControl({token,operationId:body.operationId,running:body.running});
   if(result?.ok!==true||result.mode!=='shadow'||result.execution!=='disabled')return reply(result?.reason==='unauthorized'?403:409,{ok:false});
   // Explicit response allowlist prevents leaking identifiers or internals.
   if(isControl)return reply(200,{ok:true,mode:'shadow',execution:'disabled',replayed:result.replayed===true});
   if(isLatest){
    const x=result.latest,allowed=new Set(['invalid_rule','clock_unavailable','rank_estimate_unavailable','rank_target_above_cap','current_outside_bounds','source_unavailable','atomic_update_unavailable','write_permission_unverified','campaign_status_unverified','provider_strategy_unverified','snapshot_invalid','snapshot_stale','desired_bid_invalid','target_changed_during_read','adgroup_inactive','adgroup_lock_unverified','target_inactive','product_lock_unverified','individual_bid_conversion_required','current_bid_unavailable']);
    const bid=n=>n===null||(Number.isSafeInteger(n)&&n>=50&&n<=1000&&n%10===0);
    if(x!==null&&(!x||!Number.isSafeInteger(x.tickMs)||x.tickMs<0||x.tickMs>8640000000000000||x.tickMs%60000!==0||!bid(x.currentBid)||!bid(x.proposedBid)||!Array.isArray(x.blockers)||x.blockers.length>16||x.blockers.some(v=>!allowed.has(v))))return reply(503,{ok:false});
    return reply(200,{ok:true,mode:'shadow',execution:'disabled',latest:x===null?null:{tickMs:x.tickMs,currentBid:x.currentBid,proposedBid:x.proposedBid,blockers:x.blockers}});
   }
   const reasons=new Set(['observation_unavailable','missing_ticks','unfinished_ticks','execution_failures']);
   if(!['enabled','stopped'].includes(result.control)||!['healthy','attention'].includes(result.status)||!Array.isArray(result.reasons)||result.reasons.some(x=>!reasons.has(x)))return reply(503,{ok:false});
   return reply(200,{ok:true,mode:'shadow',execution:'disabled',control:result.control,status:result.status,reasons:result.reasons});
  }catch{return reply(503,{ok:false})}
 };
}
