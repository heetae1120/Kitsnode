import {createActiveSessionVerifier} from '../../supabase/functions/kitsnode-ad-api/src/invite-active-session.mjs';
import {createOperatorAllowlist} from '../../supabase/functions/kitsnode-ad-api/src/operator-evidence.mjs';
import {readStrictRequestJson} from './advertiser-request-json.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const cursor=x=>x===null||uuid(x);
const suffix=x=>x===null||(typeof x==='string'&&/^\d{4}$/.test(x));
function validPage(page,after,limit){
 if(!exact(page,['ok','items','nextCursor'])||page.ok!==true||!Array.isArray(page.items)||page.items.length>limit||!cursor(page.nextCursor)||page.items.some(x=>!exact(x,['connectionId','accountSuffix'])||!uuid(x.connectionId)||!suffix(x.accountSuffix)))return false;
 const ids=page.items.map(x=>x.connectionId.toLowerCase());
 if(ids.some((id,i)=>i>0&&ids[i-1]>=id)||after!==null&&ids.some(id=>id<=after.toLowerCase())||page.nextCursor!==null&&(after!==null&&page.nextCursor.toLowerCase()<=after.toLowerCase()||ids.some(id=>id>page.nextCursor.toLowerCase())))return false;
 return true;
}
/**
 * Unmounted, default-OFF list endpoint. Existing active-session Auth and
 * operator allowlist are server-only. The fixed candidate RPC must lock and
 * recheck real operator registry, session, active advertiser connection and
 * verified delegation per row in one transaction. The current candidate SQL
 * explicitly denies all until a real delegation source is implemented.
 * Cursor paging is not a snapshot; an explicit refresh is needed for changes.
 */
export function createAdvertiserAccountListCandidate({enabled=false,origin,authClient,serviceClient,operatorIds,allowRequest,pageSize=25}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin)}catch{throw TypeError('invalid_configuration')}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||typeof authClient?.auth?.getUser!=='function'||typeof serviceClient?.rpc!=='function'||typeof operatorIds!=='string'||!operatorIds.trim()||typeof allowRequest!=='function'||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>50)throw TypeError('invalid_configuration');
 const verifyOperator=createOperatorAllowlist(operatorIds),operators=Object.freeze(operatorIds.split(',').map(s=>s.trim().toLowerCase()));
 const rpc=async(name,args)=>{const r=await serviceClient.rpc(name,args);if(!r||r.error)throw Error('rpc_unavailable');return r.data};
 const verifySession=createActiveSessionVerifier({authClient,isActive:async({userId,sessionId})=>(await rpc('kits_invite_active_session',{p_user:userId,p_session:sessionId}))===true});
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(code,body)=>new Response(JSON.stringify(body),{status:code,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  let target;try{target=new URL(req.url)}catch{return reply(404,{ok:false})}if(target.pathname!=='/api/advertiser-accounts'||target.search||target.hash)return reply(404,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')||''))return reply(400,{ok:false});
  let body;try{body=await readStrictRequestJson(req,2048)}catch{return reply(400,{ok:false})}
  if(!exact(body,['action','cursor'])||body.action!=='list'||!cursor(body.cursor))return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor?.sessionId))return reply(401,{ok:false});
   if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});
   if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   const args={p_actor:actor.id,p_session:actor.sessionId,p_operators:[...operators],p_cursor:body.cursor,p_limit:pageSize};
   const result=await rpc('kits_advertiser_accounts_list_candidate',args);if(!validPage(result,body.cursor,pageSize))return reply(409,{ok:false});
   const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
   const latest=await rpc('kits_advertiser_accounts_list_candidate',args);if(!validPage(latest,body.cursor,pageSize)||JSON.stringify(latest)!==JSON.stringify(result))return reply(409,{ok:false});
   return reply(200,{ok:true,items:result.items,nextCursor:result.nextCursor});
  }catch{return reply(503,{ok:false})}
 };
}
