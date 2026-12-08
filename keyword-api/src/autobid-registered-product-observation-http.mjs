import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {registeredProductObservationReasons,registeredProductObservationFields,validRegisteredProductObservationResult} from './autobid-registered-product-observation.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const actorOK=(x,t)=>uuid(x?.id)&&uuid(x?.sessionId)&&Number.isSafeInteger(x.expiresAtMs)&&x.expiresAtMs>t;
export function createAutobidRegisteredProductObservationHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,observer,now=Date.now,timeoutMs=25000}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 if(![verifySession,allowRequest,observer?.read,now].every(x=>typeof x==='function')||verifyOperator!==undefined&&typeof verifyOperator!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw TypeError('invalid_dependencies');
 const parsed=new URL(origin);if(parsed.protocol!=='https:'||parsed.origin!==origin||parsed.username||parsed.password)throw TypeError('invalid_origin');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'},reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  const target=new URL(request.url);if(target.pathname!=='/api/autobid-product-observation'||target.search||target.hash)return reply(404,{ok:false});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});headers['access-control-allow-origin']=origin;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')??'')?.[1];if(!token)return reply(401,{ok:false});if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')??''))return reply(400,{ok:false});
  const controller=new AbortController(),signal=controller.signal;let timedOut=false;const relay=()=>controller.abort();request.signal.addEventListener('abort',relay,{once:true});if(request.signal.aborted)controller.abort();const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  const aborted=new Promise((_,reject)=>{const stop=()=>reject(Error('cancelled'));if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});});void aborted.catch(()=>{});const step=async fn=>{if(signal.aborted)throw Error();const v=await Promise.race([Promise.resolve().then(fn),aborted]);if(signal.aborted)throw Error();return v;};
  try{
   let input;try{input=await step(()=>readStrictRequestJson(request,1024));}catch{if(signal.aborted)throw Error();return reply(400,{ok:false});}
   if(!input||Array.isArray(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'connectionId')||!Object.hasOwn(input,'productId')||!uuid(input.connectionId)||typeof input.productId!=='string'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(input.productId))return reply(400,{ok:false});
   const initial=await step(()=>verifySession(token));if(!actorOK(initial,now()))return reply(401,{ok:false});const actor=Object.freeze(structuredClone(initial));if(verifyOperator&&await step(()=>verifyOperator(actor.id))!==true)return reply(403,{ok:false});if(await step(()=>allowRequest(actor.id))!==true)return reply(429,{ok:false});
   const result=await step(()=>observer.read({actor,connectionId:input.connectionId,productId:input.productId},{signal}));
   const after=await step(()=>verifySession(token));if(!actorOK(after,now())||after.id!==actor.id||after.sessionId!==actor.sessionId||after.expiresAtMs!==actor.expiresAtMs||after.generation!==actor.generation||verifyOperator&&await step(()=>verifyOperator(actor.id))!==true)return reply(401,{ok:false});
   if(result?.ok===true){if(!validRegisteredProductObservationResult(result,input,now()))return reply(503,{ok:false,reason:'provider_unavailable'});return reply(200,Object.fromEntries(registeredProductObservationFields.map(k=>[k,result[k]])));}
   const reason=result?.ok===false&&registeredProductObservationReasons.includes(result.reason)?result.reason:'provider_unavailable';return reply(reason==='access_denied'?403:reason==='scope_changed'?409:reason==='timeout'?504:reason==='cancelled'?408:503,{ok:false,reason});
  }catch{return reply(signal.aborted?(timedOut?504:408):503,{ok:false,reason:signal.aborted?(timedOut?'timeout':'cancelled'):'provider_unavailable'});}
  finally{clearTimeout(timer);request.signal.removeEventListener('abort',relay);controller.abort();}
 };
}
