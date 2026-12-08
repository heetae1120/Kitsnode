import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {validManagedConnectionEvidence,validManagedConnectionReview,validManagedConnectionAuthorizationEvidence} from './autobid-managed-connection-store.mjs';
import {createManagedConnectionStandingEvidence,createManagedAutobidStandingEvidence} from './autobid-managed-connection-policy.mjs';
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-32400000;
const consent=e=>validManagedConnectionEvidence(e)&&e.termsVersion==='managed-read-v1'&&e.scope==='READ_ONLY';
const writeConsent=validManagedConnectionAuthorizationEvidence;
async function readBody(request,signal){
 const reader=request.body?.getReader();if(!reader)throw Error('invalid_body');
 const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};
 signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();
 try{return await readStrictRequestJson({body:{getReader:()=>reader}},8192);}
 finally{signal.removeEventListener('abort',cancel);}
}
export function validManagedConnectionInput(x,time){
 if(x?.action==='discover')return exact(x,['action']);
 if(x?.action==='review'&&x.mode==='connect')return numeric(x.adAccountId)&&numeric(x.customerId)&&(exact(x,['action','mode','adAccountId','customerId'])||exact(x,['action','mode','adAccountId','customerId','evidence'])&&consent(x.evidence)&&Date.parse(x.evidence.expiresAt)>time);
 if(x?.action==='review'&&x.mode==='authorize')return uuid(x.connectionId)&&numeric(x.adAccountId)&&numeric(x.customerId)&&(exact(x,['action','mode','connectionId','adAccountId','customerId'])||exact(x,['action','mode','connectionId','adAccountId','customerId','evidence'])&&writeConsent(x.evidence,time));
 if(x?.action==='review'&&x.mode==='disconnect')return exact(x,['action','mode','connectionId'])&&uuid(x.connectionId);
 return x?.action==='apply'&&exact(x,['action','operationId','review'])&&uuid(x.operationId)&&validManagedConnectionReview(x.review,time)&&(x.review.mode==='disconnect'||(x.review.mode==='authorize'?writeConsent(x.review.evidence,time):consent(x.review.evidence)));
}
export function validManagedAccountDiscovery(x){
 return exact(x,['ok','items','nextCursor'])&&x.ok===true&&x.nextCursor===null&&Array.isArray(x.items)&&x.items.length<=100&&x.items.every((v,i)=>exact(v,['adAccountId','customerId','name','role'])&&numeric(v.adAccountId)&&numeric(v.customerId)&&text(v.name,100)&&['OWNER','MASTER','READ_ONLY'].includes(v.role)&&!x.items.slice(0,i).some(a=>a.adAccountId===v.adAccountId));
}
const errors=new Set(['invalid_input','unauthorized','rate_limited','operator_configuration_required','discovery_unavailable','not_accessible','review_required','review_expired','review_changed','connection_conflict','managed_connections_unavailable','outcome_unknown']);
/** Only explicitly reviewed program connections change. No provider writes or worker starts. */
export function createAutobidManagedConnectionHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,store,discoverAccounts,now=Date.now,timeoutMs=10000}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let url;try{url=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||![verifySession,verifyOperator,allowRequest,store?.review,store?.apply,discoverAccounts,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw TypeError('invalid_dependencies');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'},reply=(status,value)=>new Response(JSON.stringify(value),{status,headers}),failure=(status,code)=>reply(status,{ok:false,code});
  let target;try{target=new URL(request.url);}catch{return failure(404,'invalid_input');}if(target.pathname!=='/api/admin/connections'||target.search||target.hash)return failure(404,'invalid_input');
  if(request.headers.get('origin')!==origin)return failure(403,'unauthorized');headers['access-control-allow-origin']=origin;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return failure(405,'invalid_input');
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return failure(401,'unauthorized');
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return failure(400,'invalid_input');
  const controller=new AbortController(),signal=controller.signal,relay=()=>controller.abort(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  request.signal.addEventListener('abort',relay,{once:true});if(request.signal.aborted)controller.abort();
  const cancelled=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return fn();}),cancelled]);
  let applying=false;
  try{
   let body;try{body=await call(()=>readBody(request,signal));}catch{return failure(signal.aborted?503:400,signal.aborted?'managed_connections_unavailable':'invalid_input');}
   const started=now();if(!stamp(started)||!validManagedConnectionInput(body,started))return failure(400,'invalid_input');
   const verified=await call(()=>verifySession(token));if(!verified||!['id','sessionId','generation'].every(k=>uuid(verified[k]))||!stamp(verified.expiresAtMs)||verified.expiresAtMs<=started)return failure(401,'unauthorized');
   const actor=Object.freeze({id:verified.id,sessionId:verified.sessionId,generation:verified.generation,expiresAtMs:verified.expiresAtMs});
   const sessionCurrent=async()=>{const after=await call(()=>verifySession(token)),ended=now();return !signal.aborted&&stamp(ended)&&ended>=started&&ended<actor.expiresAtMs&&after&&['id','sessionId','expiresAtMs','generation'].every(k=>after[k]===actor[k]);};
   if(await call(()=>allowRequest(actor.id))!==true)return failure(429,'rate_limited');
   if(await call(()=>verifyOperator(actor.id))!==true)return failure(403,'unauthorized');
   if(body.action==='discover'||body.action==='review'&&['connect','authorize'].includes(body.mode)||body.action==='apply'&&['connect','authorize'].includes(body.review.mode)){
    const discovery=await call(()=>discoverAccounts({signal}));if(!await sessionCurrent())return failure(401,'unauthorized');
    if(!validManagedAccountDiscovery(discovery))return failure(409,exact(discovery,['ok','code'])&&discovery.ok===false&&errors.has(discovery.code)?discovery.code:'discovery_unavailable');
    if(body.action==='discover')return reply(200,structuredClone(discovery));
    const selected=body.action==='apply'?body.review:body;if(!discovery.items.some(v=>v.customerId===selected.customerId&&v.adAccountId===selected.adAccountId&&(selected.mode!=='authorize'||['OWNER','MASTER'].includes(v.role))))return failure(403,'not_accessible');
   }
   if(!await sessionCurrent())return failure(401,'unauthorized');
   if(body.action==='review'){
    const {action,...input}=body;
    if(!Object.hasOwn(input,'evidence')){if(input.mode==='connect')input.evidence=createManagedConnectionStandingEvidence();if(input.mode==='authorize')input.evidence=createManagedAutobidStandingEvidence();}
    const review=await call(()=>store.review({...input,actor,signal})),ended=now();
    if(!await sessionCurrent())return failure(401,'unauthorized');
    if(!validManagedConnectionReview(review,ended)||review.mode!==input.mode||review.authorityGeneration!==actor.generation||review.expiresAtMs>actor.expiresAtMs||review.reviewedAtMs<started-1000||review.reviewedAtMs>ended+1000||review.expiresAtMs-review.reviewedAtMs>120000||(['connect','authorize'].includes(input.mode)?review.adAccountId!==input.adAccountId||review.customerId!==input.customerId||!['reference','termsVersion','scope','expiresAt'].every(k=>review.evidence[k]===input.evidence[k]):review.connectionId!==input.connectionId)||input.mode==='authorize'&&(review.connectionId!==input.connectionId||![review.readAllowed,review.configureAllowed,review.writeAllowed].every(x=>x===true)||!writeConsent(review.evidence,ended)))return failure(409,'review_required');
    return reply(200,{ok:true,review:structuredClone(review)});
   }
   if(body.review.authorityGeneration!==actor.generation||!validManagedConnectionReview(body.review,now()))return failure(409,'review_changed');
   applying=true;const result=await call(()=>store.apply({actor,operationId:body.operationId,review:body.review,signal}));
   if(!await sessionCurrent())return failure(409,'outcome_unknown');
   if(!result||result.ok!==true||result.mode!==body.review.mode||result.connectionId!==body.review.connectionId||!Number.isSafeInteger(result.revision)||result.revision<=body.review.expectedRevision)return failure(409,'outcome_unknown');
   return reply(200,{ok:true,mode:result.mode,connectionId:result.connectionId,revision:result.revision});
  }catch{return failure(503,applying?'outcome_unknown':'managed_connections_unavailable');}
  finally{clearTimeout(timer);request.signal.removeEventListener('abort',relay);controller.abort();}
 };
}
