import {readLimitedJson} from './limited-json.mjs';
import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';

const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const revision=v=>Number.isSafeInteger(v)&&v>=0;
const amount=v=>Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const change=v=>Number.isSafeInteger(v)&&v>=10&&v<=100000&&v%10===0;
const name=v=>typeof v==='string'&&v.trim().length>0&&v.length<=100&&!/[\u0000-\u001f\u007f]/.test(v);
const ruleOK=r=>exact(r,['revision','minBid','maxBid','maxChange','windows'])&&revision(r.revision)&&amount(r.minBid)&&amount(r.maxBid)&&r.minBid<=r.maxBid&&change(r.maxChange)&&validTimeWindows(r.windows,r.minBid,r.maxBid);
const resultOK=x=>x===null||(exact(x,['at','currentBid','proposedBid','outcome','reason','afterStop','attemptRuleRevision','attemptControlVersion','attemptProduct','matchesCurrentRule'])&&Number.isSafeInteger(x.at)&&x.at>=0&&x.at<=8640000000000000&&(x.currentBid===null||amount(x.currentBid))&&(x.proposedBid===null||amount(x.proposedBid))&&['calculated','blocked','uncertain','applied'].includes(x.outcome)&&typeof x.reason==='string'&&x.reason.length<=300&&!/[\u0000-\u001f\u007f]/.test(x.reason)&&(x.afterStop===null||typeof x.afterStop==='boolean')&&revision(x.attemptRuleRevision)&&revision(x.attemptControlVersion)&&name(x.attemptProduct)&&typeof x.matchesCurrentRule==='boolean');
const dashboardOK=(d,id,isolated)=>d&&d.ok===true&&d.mode==='review'&&d.execution==='disabled'&&typeof d.canStart==='boolean'&&(!d.canStart||(isolated&&d.status==='stopped'&&!d.inFlight))&&revision(d.controlVersion)&&typeof d.running==='boolean'&&typeof d.inFlight==='boolean'&&['stopped','running','attention'].includes(d.status)&&(d.status==='running')===d.running&&(!d.inFlight||d.status!=='stopped')&&exact(d.product,['id','account','campaign','group','product'])&&d.product.id===id&&[d.product.account,d.product.campaign,d.product.group,d.product.product].every(name)&&ruleOK(d.rule)&&resultOK(d.result);
const responseOK=d=>d?.ok===true&&d.mode==='review'&&d.execution==='disabled';

/**
 * Unmounted review boundary; there is no writer or scheduler. Isolated control
 * is an explicit test-only opt-in and requires independently guarded callbacks.
 * verifySession
 * must validate the token and the server-side active session. Each store method
 * must independently revalidate identity, access, session and all relevant
 * state within its DB transaction; a browser productId is never authority.
 * save is version-checked and idempotent. stop is idempotent and never depends
 * on a client revision. Its store result must recheck current in-flight work.
 */
export function createAutobidCoreHttp({enabled=false,origin,verifySession,allowRequest,store,allowIsolatedControl=false}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let parsed;try{parsed=new URL(origin)}catch{throw Error('invalid_configuration')}
 if(parsed.protocol!=='https:'||parsed.origin!==origin||typeof verifySession!=='function'||typeof allowRequest!=='function'||!store||!['view','save','stop'].every(k=>typeof store[k]==='function')||(allowIsolatedControl===true&&typeof store.start!=='function'))throw Error('invalid_configuration');
 return async req=>{
  const headers={'content-type':'application/json','cache-control':'no-store','access-control-allow-origin':origin,'vary':'Origin','x-content-type-options':'nosniff'};
  const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers});
  if(req.headers.get('origin')!==origin)return reply(403,{ok:false});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(req.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(req.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  let b;try{b=await readLimitedJson(req,16384)}catch{return reply(400,{ok:false})}
  const view=exact(b,['action','productId'])&&b.action==='view';
  const common=['action','productId','operationId','expectedRevision'];
  const start=exact(b,[...common,'expectedControlVersion'])&&b.action==='start'&&revision(b.expectedControlVersion);
  const stop=exact(b,['action','productId','operationId'])&&b.action==='stop';
  const save=exact(b,[...common,'rule'])&&b.action==='save';
  if((!view&&!start&&!stop&&!save)||!uuid(b.productId)||(!view&&!uuid(b.operationId))||((start||save)&&!revision(b.expectedRevision))||(save&&(!ruleOK(b.rule)||b.rule.revision!==b.expectedRevision)))return reply(400,{ok:false});
  try{
   const actor=await verifySession(token);if(!uuid(actor?.id)||!uuid(actor?.sessionId))return reply(401,{ok:false});
   if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});
   // Only an explicitly injected isolated test server may invoke start.
   if(start&&allowIsolatedControl!==true)return reply(409,{ok:false});
   if(view){
    const d=await store.view({actor:{id:actor.id,sessionId:actor.sessionId},productId:b.productId});
    if(!dashboardOK(d,b.productId,allowIsolatedControl===true))return reply(409,{ok:false});
    const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId)return reply(401,{ok:false});
    return reply(200,{ok:true,mode:'review',execution:'disabled',product:d.product,rule:d.rule,controlVersion:d.controlVersion,status:d.status,running:d.running,inFlight:d.inFlight,testControls:allowIsolatedControl===true,canStart:allowIsolatedControl===true&&d.canStart,result:d.result});
   }
   const identity={actor:{id:actor.id,sessionId:actor.sessionId},productId:b.productId,operationId:b.operationId};
   const d=save?await store.save({...identity,expectedRevision:b.expectedRevision,rule:b.rule}):start?await store.start({...identity,expectedRevision:b.expectedRevision,expectedControlVersion:b.expectedControlVersion}):await store.stop(identity);
   if(!responseOK(d)||(stop&&typeof d.inFlight!=='boolean'))return reply(409,{ok:false});
   return reply(200,{ok:true,mode:'review',execution:'disabled',...(stop?{inFlight:d.inFlight}:{})});
  }catch{return reply(503,{ok:false})}
 };
}
