import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {validRulePreparationState} from './autobid-rule-preparation-store.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
export function validRulePreparationInput(body){
 const base=['action','connectionId','productId'];if(!uuid(body?.connectionId)||!/^nad-[A-Za-z0-9-]{1,100}$/.test(body?.productId))return false;
 if(body.action==='prepare')return exact(body,base);
 if(!uuid(body.operationId)||!uuid(body.preparationId)||!/^[a-f0-9]{64}$/.test(body.settingsFingerprint))return false;
 if(body.action==='save')return exact(body,[...base,'operationId','preparationId','settingsFingerprint','singleWriterAgreement'])&&body.singleWriterAgreement===true;
 return body.action==='approve'&&exact(body,[...base,'operationId','preparationId','ruleId','ruleVersion','controlVersion','settingsFingerprint','evidenceRef','termsVersion','expiresAtMs','confirmed'])&&uuid(body.ruleId)&&['ruleVersion','controlVersion','expiresAtMs'].every(k=>Number.isSafeInteger(body[k])&&body[k]>=0)&&text(body.evidenceRef,500)&&text(body.termsVersion,100)&&body.confirmed===true;
}
/** No request field can supply provider observation, settings or approval identity. */
export function createAutobidRulePreparationHttp({enabled=false,origin,verifySession,allowRequest,store,readObservation,now=Date.now,timeoutMs=10000}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(url.protocol!=='https:'||url.origin!==origin||![verifySession,allowRequest,store?.call,readObservation,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>15000)throw TypeError('invalid_dependencies');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'},reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});headers['access-control-allow-origin']=origin;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  const controller=new AbortController(),relay=()=>controller.abort(),timer=setTimeout(()=>controller.abort(),timeoutMs),signal=controller.signal;
  request.signal.addEventListener('abort',relay,{once:true});if(request.signal.aborted)controller.abort();
  const cancelled=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return fn();}),cancelled]);
  try{
   const body=await call(()=>readStrictRequestJson(request,4096));if(!validRulePreparationInput(body))return reply(400,{ok:false});
   const actor=await call(()=>verifySession(token));if(!actor)return reply(401,{ok:false});if(await call(()=>allowRequest(actor.id))!==true)return reply(429,{ok:false});
   const {action,connectionId,productId,...input}=body,args={actor:{...actor},connectionId,productId,signal};
   const context=await call(()=>store.call({...args,action:'context',input:action==='prepare'?{}:{preparationId:input.preparationId}}));if(!context)return reply(409,{ok:false});
   const observation=await call(()=>readObservation({context,signal}));if(!observation)return reply(409,{ok:false});
   const state=await call(()=>store.call({...args,action,input,observation}));
   const after=await call(()=>verifySession(token));if(!after||!['id','sessionId','expiresAtMs','generation'].every(k=>after[k]===actor[k]))return reply(401,{ok:false});
   if(!validRulePreparationState(state,now())||now()>=actor.expiresAtMs)return reply(409,{ok:false});return reply(200,{ok:true,state});
  }catch{return reply(503,{ok:false});}finally{clearTimeout(timer);request.signal.removeEventListener('abort',relay);controller.abort();}
 };
}
