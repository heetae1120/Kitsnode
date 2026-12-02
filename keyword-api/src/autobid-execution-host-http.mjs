import {readStrictRequestJson} from './advertiser-request-json.mjs';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
export function validExecutionHostState(value){return exact(value,['enabled','state'])&&typeof value.enabled==='boolean'&&(value.enabled===false?value.state==='disabled':['idle','running','attention','stopped'].includes(value.state));}
/** Authenticated, read-only process status. Never starts or controls a worker. */
export function createAutobidExecutionHostHttp({enabled=false,origin,verifySession,allowRequest,getStatus,now=Date.now,timeoutMs=5000}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,allowRequest,getStatus,now].every(fn=>typeof fn==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw TypeError('invalid_dependencies');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'},reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  let target;try{target=new URL(request.url);}catch{return reply(404,{ok:false});}if(target.pathname!=='/api/admin/execution-host'||target.search||target.hash)return reply(404,{ok:false});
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
   const body=await call(()=>readStrictRequestJson(request,512));if(!exact(body,[]))return reply(400,{ok:false});
   const actor=await call(()=>verifySession(token)),started=now();if(!actor||!['id','sessionId','generation'].every(key=>uuid(actor[key]))||!Number.isSafeInteger(started)||started<0||!Number.isSafeInteger(actor.expiresAtMs)||started>=actor.expiresAtMs)return reply(401,{ok:false});
   if(await call(()=>allowRequest(actor.id))!==true)return reply(429,{ok:false});
   const status=await call(()=>getStatus({signal}));if(!validExecutionHostState(status))return reply(409,{ok:false});
   const state={enabled:status.enabled,state:status.state},after=await call(()=>verifySession(token)),ended=now();
   if(!after||!['id','sessionId','expiresAtMs','generation'].every(key=>after[key]===actor[key])||!Number.isSafeInteger(ended)||ended<started||ended>=actor.expiresAtMs)return reply(401,{ok:false});
   return reply(200,{ok:true,state});
  }catch{return reply(503,{ok:false});}finally{clearTimeout(timer);request.signal.removeEventListener('abort',relay);controller.abort();}
 };
}
