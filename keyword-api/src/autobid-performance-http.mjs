import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {createAutobidPerformanceReportService,renderAutobidPerformanceReportHtml,fingerprintPerformanceBinding} from './autobid-performance-report.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const keys=['action','connectionId','productId','since','until','format'];
const verificationKeys=['action','connectionId','productId','bindingFingerprint','reportId'];
export function createAutobidPerformanceHttp({enabled=false,origin,verifySession,allowRequest,resolveTarget,readerForTarget,history,dailyCache,prepareTarget,now=Date.now,timeoutMs=35000,mode='generate'}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let target;try{target=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(!['generate','verify'].includes(mode)||target.protocol!=='https:'||target.origin!==origin||![verifySession,allowRequest,resolveTarget,readerForTarget,now].every(fn=>typeof fn==='function')||prepareTarget!==undefined&&typeof prepareTarget!=='function'||timeoutMs!==null&&(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000))throw TypeError('invalid_dependencies');
 const generate=createAutobidPerformanceReportService({enabled:true,resolveTarget,readerForTarget,history,dailyCache,dailyReportsEnabled:true,now,timeoutMs:timeoutMs===null?null:30000});
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'};
  const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});
  headers['access-control-allow-origin']=origin;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];
  if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  let timedOut=false;
  const controller=new AbortController(),signal=controller.signal,timer=timeoutMs===null?null:setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  const cancelled=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('request_cancelled')),{once:true}));
  const relay=()=>controller.abort();request.signal.addEventListener('abort',relay,{once:true});if(request.signal.aborted)controller.abort();
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('request_cancelled');return fn();}),cancelled]);
  try{
   let body;try{body=await call(()=>readStrictRequestJson(request,2048));}catch{if(signal.aborted)throw Error('request_cancelled');return reply(400,{ok:false});}
   const expectedKeys=mode==='verify'?verificationKeys:keys;
   if(!body||Array.isArray(body)||Object.keys(body).length!==expectedKeys.length||!expectedKeys.every(key=>Object.hasOwn(body,key))||body.action!==mode||(mode==='generate'?!['json','html'].includes(body.format):![body.bindingFingerprint,body.reportId].every(value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value))))return reply(400,{ok:false});
   const session=await call(()=>verifySession(token));
   if(signal.aborted||!uuid(session?.id)||!uuid(session?.sessionId)||!Number.isSafeInteger(session?.expiresAtMs)||session.expiresAtMs<=now())return reply(401,{ok:false});
   if(await call(()=>allowRequest(session.id))!==true)return reply(429,{ok:false});
   const actor=Object.freeze({id:session.id,sessionId:session.sessionId,expiresAtMs:session.expiresAtMs});
   const beganAt=now();if(!Number.isSafeInteger(beganAt)||beganAt>=actor.expiresAtMs)return reply(401,{ok:false});
   if(prepareTarget&&await call(()=>prepareTarget({actor,token,connectionId:body.connectionId,productId:body.productId,signal}))!==true)return reply(403,{ok:false,status:'unavailable',reason:'access_denied'});
   const result=mode==='generate'?await call(()=>generate({...body,actor,signal})):null;
   if(result&&!result.ok)return reply(result.reason==='access_denied'?403:409,result);
   const verified=await call(()=>verifySession(token));
   if(!verified||verified.id!==actor.id||verified.sessionId!==actor.sessionId||verified.expiresAtMs!==actor.expiresAtMs||signal.aborted)return reply(401,{ok:false});
   const current=await call(()=>resolveTarget({actor,connectionId:body.connectionId,productId:body.productId}));
   const expectedFingerprint=mode==='verify'?body.bindingFingerprint:result.report.scope.bindingFingerprint;
   if(!current||fingerprintPerformanceBinding(current)!==expectedFingerprint)return reply(403,{ok:false});
   const finalTime=now();if(!Number.isSafeInteger(finalTime)||finalTime<(result?.report.generatedAtMs??beganAt)||finalTime>=actor.expiresAtMs||signal.aborted)return reply(401,{ok:false});
   if(mode==='verify')return reply(200,{ok:true,scopeValid:true,bindingFingerprint:expectedFingerprint});
   return reply(200,body.format==='html'?{...result,html:renderAutobidPerformanceReportHtml(result.report)}:result);
  }catch{return reply(signal.aborted?(timedOut?504:408):503,{ok:false,status:'unavailable'});}
  finally{clearTimeout(timer);request.signal.removeEventListener('abort',relay);}
 };
}
