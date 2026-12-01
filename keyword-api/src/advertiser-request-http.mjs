import {readStrictRequestJson} from './advertiser-request-json.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const revision=x=>Number.isSafeInteger(x)&&x>=0;
const writableRevision=x=>revision(x)&&x<Number.MAX_SAFE_INTEGER;
const money=x=>x===null||Number.isSafeInteger(x)&&x>=0&&x<=1000000000;
export function validAdvertiserPreferences(p){
 return exact(p,['days','startMinute','endMinute','minBid','maxBid','dailyBudget','notes'])&&Array.isArray(p.days)&&p.days.length>0&&p.days.length<=7&&p.days.every(d=>Number.isInteger(d)&&d>=0&&d<=6)&&new Set(p.days).size===p.days.length&&Number.isInteger(p.startMinute)&&p.startMinute>=0&&p.startMinute<1440&&Number.isInteger(p.endMinute)&&p.endMinute>p.startMinute&&p.endMinute<=1440&&money(p.minBid)&&money(p.maxBid)&&money(p.dailyBudget)&&(p.minBid===null||p.maxBid===null||p.minBid<=p.maxBid)&&typeof p.notes==='string'&&p.notes.length<=1000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(p.notes);
}
/**
 * Unmounted review-only HTTP handler. Must use a real server-verified active
 * session and trusted operator source. Each store operation MUST independently
 * lock/revalidate the server actor, session and scope connection/delegation in
 * its same DB transaction. The application policy permits every KITSNODE admin
 * to access every delegated advertiser; individual assignment is not required. Browser IDs identify a target only; they never authorize it.
 * No direct DB clients, network listener, provider requests or credentials.
 */
export function createAdvertiserRequestHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,store}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin)}catch{throw TypeError('invalid_configuration')}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,store?.read,store?.save].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  let u;try{u=new URL(req.url)}catch{return reply(404,{ok:false})}if(u.pathname!=='/api/advertiser-requests'||u.search||u.hash)return reply(404,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')||''))return reply(400,{ok:false});
  let b;try{b=await readStrictRequestJson(req,16384)}catch{return reply(400,{ok:false})}
  const read=exact(b,['action','scopeId'])&&b.action==='read';
  const save=exact(b,['action','scopeId','operationId','expectedRevision','generation','preferences'])&&b.action==='save';
  if((!read&&!save)||!uuid(b.scopeId)||(save&&(!uuid(b.operationId)||!uuid(b.generation)||!writableRevision(b.expectedRevision)||!validAdvertiserPreferences(b.preferences))))return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor?.sessionId))return reply(401,{ok:false});
   const identity={id:actor.id,sessionId:actor.sessionId,...(Number.isSafeInteger(actor.expiresAtMs)?{expiresAtMs:actor.expiresAtMs}:{})};
   if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});
   if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   if(read){
    const result=await store.read({actor:identity,scopeId:b.scopeId});
    if(!result||result.ok!==true||!revision(result.revision)||!uuid(result.generation)||(result.preferences!==null&&!validAdvertiserPreferences(result.preferences)))return reply(409,{ok:false});
    const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
    const latest=await store.read({actor:identity,scopeId:b.scopeId});
    if(!latest||latest.ok!==true||latest.revision!==result.revision||latest.generation!==result.generation||JSON.stringify(latest.preferences)!==JSON.stringify(result.preferences))return reply(409,{ok:false});
    return reply(200,{ok:true,revision:result.revision,generation:result.generation,preferences:result.preferences});
   }
   const result=await store.save({actor:identity,scopeId:b.scopeId,operationId:b.operationId,expectedRevision:b.expectedRevision,generation:b.generation,preferences:b.preferences});
   if(result?.ok===false&&result.reason==='version_conflict')return reply(409,{ok:false,reason:'version_conflict'});
   if(result?.ok!==true||!revision(result.revision)||result.revision!==b.expectedRevision+1||typeof result.replayed!=='boolean')return reply(409,{ok:false});
   return reply(200,{ok:true,revision:result.revision,replayed:result.replayed});
  }catch{return reply(503,{ok:false})}
 };
}
