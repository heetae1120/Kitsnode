import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {fingerprintPerformanceBinding} from './autobid-performance-report.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const keys=['date','budgetWon','spendWon','observedAtMs','status','configuredRules','runningRules','stoppedRules','source','basis','coverage','dataThroughMs','mayBeDelayed'];
export function publicDailyBudgetState(value,now){
 if(value?.ok!==true||!Number.isSafeInteger(now)||now<0||value.date!==new Date(now+32400000).toISOString().slice(0,10)
  ||!['under_budget','reached','unavailable','not_configured'].includes(value.status)||!['cached','fresh','unavailable'].includes(value.source)
  ||value.basis!=='reported_cumulative'||value.coverage!=='unverified'||value.dataThroughMs!==null||value.mayBeDelayed!==true
  ||!['configuredRules','runningRules','stoppedRules'].every(k=>Number.isSafeInteger(value[k])&&value[k]>=0&&value[k]<=1000)
  ||value.runningRules+value.stoppedRules>value.configuredRules||value.budgetWon!==null&&(!Number.isSafeInteger(value.budgetWon)||value.budgetWon<0||value.budgetWon>1000000000)
  ||value.spendWon!==null&&(!Number.isSafeInteger(value.spendWon)||value.spendWon<0)
  ||value.observedAtMs!==null&&(!Number.isSafeInteger(value.observedAtMs)||value.observedAtMs<0||value.observedAtMs>now||new Date(value.observedAtMs+32400000).toISOString().slice(0,10)!==value.date)
  ||(value.spendWon===null)!==(value.observedAtMs===null)||value.source==='unavailable'&&value.spendWon!==null||value.source!=='unavailable'&&value.spendWon===null)return null;
 return Object.fromEntries(keys.map(k=>[k,value[k]]));
}
/** Status is DB-only. A caller can never supply a spend amount or start a bid. */
export function createAutobidDailyBudgetHttp({enabled=false,origin,verifySession,allowRequest,resolveTarget,store,now=Date.now,timeoutMs=10000}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(url.protocol!=='https:'||url.origin!==origin||![verifySession,allowRequest,resolveTarget,store?.readState,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw TypeError('invalid_dependencies');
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
   const body=await call(()=>readStrictRequestJson(request,512));
   if(!body||Array.isArray(body)||Object.keys(body).length!==3||body.action!=='status'||!uuid(body.connectionId)||!/^nad-[A-Za-z0-9-]{1,100}$/.test(body.productId))return reply(400,{ok:false});
   const actor=await call(()=>verifySession(token));if(!actor)return reply(401,{ok:false});
   if(await call(()=>allowRequest(actor.id))!==true)return reply(429,{ok:false});
   const query={actor:{...actor},connectionId:body.connectionId,productId:body.productId};
   const binding=await call(()=>resolveTarget(query));if(!binding)return reply(403,{ok:false});
   const value=await call(()=>store.readState({actor:query.actor,binding,signal}));
   const after=await call(()=>verifySession(token));if(!after||!['id','sessionId','expiresAtMs','generation'].every(k=>after[k]===actor[k]))return reply(401,{ok:false});
   const current=await call(()=>resolveTarget(query));if(!current||fingerprintPerformanceBinding(current)!==fingerprintPerformanceBinding(binding))return reply(403,{ok:false});
   const checked=now(),state=publicDailyBudgetState(value,checked);if(!state||checked>=actor.expiresAtMs)return reply(503,{ok:false});
   return reply(200,{ok:true,state});
  }catch{return reply(503,{ok:false});}
  finally{controller.abort();clearTimeout(timer);request.signal.removeEventListener('abort',relay);}
 };
}
