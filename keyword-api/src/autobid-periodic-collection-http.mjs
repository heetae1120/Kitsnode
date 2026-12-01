import {readStrictRequestJson} from './advertiser-request-json.mjs';
/** Strict count-only heartbeat. Target discovery and timing remain server-owned. */
export function createAutobidPeriodicCollectionHttp({enabled=false,origin,verifySession,allowRequest,collector,timeoutMs=55000}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(url.origin!==origin||url.protocol!=='https:'||![verifySession,allowRequest,collector?.tick].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>55000)throw TypeError('invalid_dependencies');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'};
  const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  const path=new URL(request.url);if(path.pathname!=='/api/admin/performance-collection'||path.search||path.hash)return reply(404,{ok:false});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});headers['access-control-allow-origin']=origin;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  const controller=new AbortController(),signal=controller.signal,relay=()=>controller.abort(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  request.signal.addEventListener('abort',relay,{once:true});if(request.signal.aborted)controller.abort();
  const cancelled=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return fn();}),cancelled]);
  try{
   const body=await call(()=>readStrictRequestJson(request,256));if(!body||Array.isArray(body)||Object.keys(body).length!==1||body.action!=='tick')return reply(400,{ok:false});
   const actor=await call(()=>verifySession(token));if(!actor)return reply(401,{ok:false});if(await call(()=>allowRequest(actor.id))!==true)return reply(429,{ok:false});
   const result=await call(()=>collector.tick({token,signal}));
   const after=await call(()=>verifySession(token));
   if(!after||!['id','sessionId','expiresAtMs','generation'].every(key=>after[key]===actor[key]))return reply(401,{ok:false});
   if(result?.ok===true){
    const fields=['attemptedTargets','completedTargets','failedTargets','storedDays'];
    if(!['idle','completed','partial'].includes(result.status)||!fields.every(key=>Number.isSafeInteger(result[key])&&result[key]>=0&&result[key]<=(key==='storedDays'?35:5)))return reply(503,{ok:false});
    return reply(200,{ok:true,status:result.status,...Object.fromEntries(fields.map(key=>[key,result[key]]))});
   }
   return reply(result?.reason==='unauthorized'?401:result?.reason==='rate_limited'?429:result?.reason==='busy'?409:503,{ok:false});
  }catch{return reply(503,{ok:false});}
  finally{controller.abort();clearTimeout(timer);request.signal.removeEventListener('abort',relay);}
 };
}
