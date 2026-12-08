import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const product=x=>typeof x==='string'&&/^nad-[A-Za-z0-9-]{1,100}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const rev=x=>Number.isSafeInteger(x)&&x>=0;
const bid=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
const step=x=>Number.isSafeInteger(x)&&x>=10&&x<=100000&&x%10===0;
const budget=x=>x===null||(Number.isSafeInteger(x)&&x>=0&&x<=1000000000);
export function validProductDraft(x){
 return exact(x,['minBid','maxBid','maxChange','windows','dailyBudget'])&&bid(x.minBid)&&bid(x.maxBid)&&x.minBid<=x.maxBid&&step(x.maxChange)&&validTimeWindows(x.windows,x.minBid,x.maxBid)&&budget(x.dailyBudget);
}
/**
 * Unmounted/default-OFF manager DRAFT boundary. No start, timer, provider call
 * or actual budget enforcement exists here. In particular dailyBudget is a
 * reference value; delayed/partial provider spend must not be used as a hard cap.
 * A trusted store must transactionally revalidate authenticated active session,
 * operator registry, delegation, connection lifecycle generation, target
 * ownership/proof, revision, and operation ID on every read/save. A submitted
 * connection/product/generation is an identifier or stale-write fence, NEVER
 * authority. All active KITSNODE admins may manage all valid delegated accounts.
 */
export function createAutobidProductDraftHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,store}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin)}catch{throw TypeError('invalid_configuration')}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,store?.read,store?.save].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(code,body)=>new Response(JSON.stringify(body),{status:code,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  let target;try{target=new URL(req.url)}catch{return reply(404,{ok:false})}if(target.pathname!=='/api/autobid-product-drafts'||target.search||target.hash)return reply(404,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')||''))return reply(400,{ok:false});
  let b;try{b=await readStrictRequestJson(req,16384)}catch{return reply(400,{ok:false})}
  const list=exact(b,['action','connectionId'])&&b.action==='list';
  const read=exact(b,['action','connectionId','productId'])&&b.action==='read';
  const save=exact(b,['action','connectionId','productId','generation','operationId','expectedRevision','settings'])&&b.action==='save';
  if((!read&&!save&&!list)||!uuid(b.connectionId)||!list&&!product(b.productId)||(save&&(!uuid(b.generation)||!uuid(b.operationId)||!rev(b.expectedRevision)||b.expectedRevision>=Number.MAX_SAFE_INTEGER||!validProductDraft(b.settings))))return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor?.sessionId))return reply(401,{ok:false});
   if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   if(list){
    if(typeof store.list!=='function')return reply(503,{ok:false});
    const identity={actor:{id:actor.id,sessionId:actor.sessionId,...(Number.isSafeInteger(actor.expiresAtMs)?{expiresAtMs:actor.expiresAtMs}:{})},connectionId:b.connectionId};
    const row=await store.list(identity);if(!row||row.ok!==true||!Array.isArray(row.items)||row.items.length>1000||row.items.some(x=>!exact(x,['productId','campaignId','groupId','settings'])||!product(x.productId)||!(x.campaignId===null||typeof x.campaignId==='string'&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(x.campaignId))||!(x.groupId===null||typeof x.groupId==='string'&&/^grp-[A-Za-z0-9-]{1,100}$/.test(x.groupId))||!(x.settings===null||validProductDraft(x.settings)))||new Set(row.items.map(x=>x.productId)).size!==row.items.length)return reply(409,{ok:false});
    const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
    const latest=await store.list(identity);if(!latest||JSON.stringify(latest)!==JSON.stringify(row))return reply(409,{ok:false});
    return reply(200,{ok:true,items:row.items});
   }
   const identity={actor:{id:actor.id,sessionId:actor.sessionId,...(Number.isSafeInteger(actor.expiresAtMs)?{expiresAtMs:actor.expiresAtMs}:{})},connectionId:b.connectionId,productId:b.productId};
   if(read){
    const row=await store.read(identity);if(!row||row.ok!==true||!uuid(row.generation)||!rev(row.revision)||(row.settings!==null&&!validProductDraft(row.settings)))return reply(409,{ok:false});
    const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
    const latest=await store.read(identity);if(!latest||latest.ok!==true||latest.generation!==row.generation||latest.revision!==row.revision||JSON.stringify(latest.settings)!==JSON.stringify(row.settings))return reply(409,{ok:false});
    return reply(200,{ok:true,mode:'draft_only',execution:'disabled',budgetEnforced:false,generation:row.generation,revision:row.revision,settings:row.settings});
   }
   const row=await store.save({...identity,generation:b.generation,operationId:b.operationId,expectedRevision:b.expectedRevision,settings:b.settings});
   if(row?.ok===false&&row.reason==='version_conflict')return reply(409,{ok:false,reason:'version_conflict'});
   if(row?.ok!==true||row.revision!==b.expectedRevision+1||!rev(row.revision)||typeof row.replayed!=='boolean')return reply(409,{ok:false});
   return reply(200,{ok:true,mode:'draft_only',execution:'disabled',budgetEnforced:false,revision:row.revision,replayed:row.replayed});
  }catch{return reply(503,{ok:false})}
 };
}
