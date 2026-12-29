import {readStrictRequestJson} from './advertiser-request-json.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export function validCrossExclusionRequest(b){
 if(!uuid(b?.connectionId)||!id(b.campaignId,'cmp'))return false;
 const scope=['action','connectionId','campaignId'];
 if(['prepare','preview','inspect'].includes(b.action))return exact(b,[...scope,'operationId','groups',...(Object.hasOwn(b,'anchorGroupId')?['anchorGroupId']:[])])&&(!Object.hasOwn(b,'anchorGroupId')||id(b.anchorGroupId,'grp')&&Array.isArray(b.groups)&&b.groups.some(g=>g.groupId===b.anchorGroupId))&&uuid(b.operationId)&&Array.isArray(b.groups)&&b.groups.length>0&&b.groups.length<=70&&b.groups.every(g=>exact(g,['groupId','productId'])&&id(g.groupId,'grp')&&id(g.productId,'nad'))&&new Set(b.groups.map(g=>g.groupId)).size===b.groups.length;
 if(b.action==='prepare_direct')return exact(b,[...scope,'operationId','groups','anchorGroupId','keyword'])&&
  uuid(b.operationId)&&id(b.anchorGroupId,'grp')&&text(b.keyword)&&b.keyword.trim()===b.keyword&&b.keyword.normalize('NFC')===b.keyword&&
  Array.isArray(b.groups)&&b.groups.length===1&&exact(b.groups[0],['groupId','productId'])&&b.groups[0].groupId===b.anchorGroupId&&id(b.groups[0].productId,'nad');
 if(b.action==='read')return exact(b,[...scope,'planId'])&&uuid(b.planId);
 return ['confirm','apply'].includes(b.action)&&exact(b,[...scope,'planId','planVersion','planHash','operationId'])&&uuid(b.planId)&&uuid(b.operationId)&&Number.isSafeInteger(b.planVersion)&&b.planVersion>0&&hex(b.planHash);
}
const reasons=new Set(['disabled','invalid_input','operation_conflict','profiles_unavailable','cohort_unverified','cohort_incomplete','provider_unavailable','group_not_stopped_or_unverified','ownership_unverified','planning_conflict','state_changed','ownership_changed','invalid_plan','intermediate_exclusion_limit','unavailable','not_found','writes_disabled','plan_unavailable','invalid_cross_exclusion_assignment','group_running_or_unverified','snapshot_changed','representative_excluded_manually','journal_unavailable','operation_already_recorded','partial_or_unknown_result','direct_existing','direct_conflict','cross_plan_pending']);
const text=(x,max=100)=>typeof x==='string'&&x.length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const safeRows=rows=>Array.isArray(rows)&&rows.length<=70&&rows.every(r=>text(r?.keyword)&&['EXACT','PHRASE'].includes(r.matchType))?rows.map(r=>({keyword:r.keyword,matchType:r.matchType})):null;
function safeReview(r){
 if(r?.ok!==true||!['review_required','confirmed','applied','unknown','blocked'].includes(r.status)||!uuid(r.planId)||!Number.isSafeInteger(r.planVersion)||r.planVersion<1||!hex(r.planHash)||!Number.isSafeInteger(r.expiresAtMs)||!Array.isArray(r.groups)||r.groups.length>70)return null;
 const groups=[];for(const g of r.groups){const add=safeRows(g?.add),remove=safeRows(g?.remove),preserve=safeRows(g?.preserve);if(!id(g?.groupId,'grp')||!uuid(g.profileId)||!Number.isSafeInteger(g.profileRevision)||!text(g.profileName,80)||!text(g.representativeKeyword)||!add||!remove||!preserve)return null;groups.push({groupId:g.groupId,profileId:g.profileId,profileRevision:g.profileRevision,profileName:g.profileName,representativeKeyword:g.representativeKeyword,add,remove,preserve});}
 return {ok:true,status:r.status,planId:r.planId,planVersion:r.planVersion,planHash:r.planHash,expiresAtMs:r.expiresAtMs,groups};
}
export function createAutobidCrossExclusionHttp({enabled=false,origin,verifySession,verifyOperator,allowRequest,store,provider,now=Date.now}={}){
 if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
 let parsed;try{parsed=new URL(origin);}catch{throw TypeError('invalid_dependencies');}
 if(parsed.protocol!=='https:'||parsed.origin!==origin||parsed.username||parsed.password||![verifySession,verifyOperator,allowRequest,store?.prepare,store?.confirm,store?.read,provider?.apply,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return async request=>{
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',vary:'Origin'},reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  if(request.headers.get('origin')!==origin)return reply(403,{ok:false});headers['access-control-allow-origin']=origin;
  let url;try{url=new URL(request.url);}catch{return reply(404,{ok:false});}if(url.pathname!=='/api/autobid-cross-exclusions'||url.search||url.hash)return reply(404,{ok:false});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
  if(request.method!=='POST')return reply(405,{ok:false});
  const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];if(!token)return reply(401,{ok:false});
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
  try{
   const body=await readStrictRequestJson(request,32768);if(!validCrossExclusionRequest(body))return reply(400,{ok:false});
   const supplied=await verifySession(token);if(!uuid(supplied?.id)||!uuid(supplied.sessionId)||!Number.isSafeInteger(supplied.expiresAtMs)||now()>=supplied.expiresAtMs)return reply(401,{ok:false});
   const actor={id:supplied.id,sessionId:supplied.sessionId,expiresAtMs:supplied.expiresAtMs};
   if(await verifyOperator(actor.id)!==true)return reply(403,{ok:false});if(await allowRequest(actor.id)!==true)return reply(429,{ok:false});if(request.signal.aborted)return reply(503,{ok:false});
   const {action,...input}=body,result=action==='apply'?await provider.apply({...input,actor},{signal:request.signal}):await store[action]({...input,actor,signal:request.signal});
   const after=await verifySession(token);if(after?.id!==actor.id||after?.sessionId!==actor.sessionId||after?.expiresAtMs!==actor.expiresAtMs||after?.generation!==supplied.generation||now()>=actor.expiresAtMs||await verifyOperator(actor.id)!==true)return reply(401,{ok:false});
   if(result?.ok===true){
    if(action==='apply'){
     if(result.status!=='observed_applied'||result.planId!==body.planId||result.planVersion!==body.planVersion||!Number.isSafeInteger(result.writeCount)||result.writeCount<0||result.writeCount>140||!Array.isArray(result.groups)||result.groups.length>70||result.groups.some(g=>!id(g?.groupId,'grp')||!id(g.targetId,'tgt')||!hex(g.fingerprint)))return reply(503,{ok:false});
     return reply(200,{ok:true,status:'observed_applied',planId:result.planId,planVersion:result.planVersion,writeCount:result.writeCount,groups:result.groups.map(g=>({groupId:g.groupId,targetId:g.targetId,fingerprint:g.fingerprint}))});
    }
    if(action==='inspect'){
     if(result.status!=='inspection'||!Number.isSafeInteger(result.observedAtMs)||!Array.isArray(result.groups)||!result.groups.length||result.groups.length>70)return reply(503,{ok:false});
     const groups=[];for(const g of result.groups){const rows=safeRows(g.rows);if(!id(g.groupId,'grp')||!id(g.productId,'nad')||!uuid(g.profileId)||!Number.isSafeInteger(g.profileRevision)||g.profileRevision<1||!text(g.profileName,80)||!text(g.representativeKeyword)||!rows)return reply(503,{ok:false});groups.push({groupId:g.groupId,productId:g.productId,profileId:g.profileId,profileRevision:g.profileRevision,profileName:g.profileName,representativeKeyword:g.representativeKeyword,rows});}
     return reply(200,{ok:true,status:'inspection',observedAtMs:result.observedAtMs,groups});
    }
    if(action==='preview'){
     if(result.status!=='preview'||!Number.isSafeInteger(result.expiresAtMs)||result.expiresAtMs<=now()||!Array.isArray(result.groups)||!result.groups.length||result.groups.length>70)return reply(503,{ok:false});
     const groups=[];for(const g of result.groups){const add=safeRows(g.add),remove=safeRows(g.remove),preserve=safeRows(g.preserve);if(!id(g.groupId,'grp')||!id(g.productId,'nad')||!uuid(g.profileId)||!Number.isSafeInteger(g.profileRevision)||g.profileRevision<1||!text(g.profileName,80)||!text(g.representativeKeyword)||typeof g.groupEnabled!=='boolean'||!add||!remove||!preserve)return reply(503,{ok:false});groups.push({groupId:g.groupId,productId:g.productId,profileId:g.profileId,profileRevision:g.profileRevision,profileName:g.profileName,representativeKeyword:g.representativeKeyword,groupEnabled:g.groupEnabled,add,remove,preserve});}
     return reply(200,{ok:true,status:'preview',expiresAtMs:result.expiresAtMs,groups});
    }
    const review=safeReview(result);return review?reply(200,review):reply(503,{ok:false});
   }
   if(result?.ok!==false||!reasons.has(result.reason))return reply(503,{ok:false});
   return reply(result.reason==='unavailable'||result.reason==='provider_unavailable'?503:409,{ok:false,reason:result.reason,...(['blocked','unconfirmed','recorded','unavailable'].includes(result.status)?{status:result.status}:{}),...(result.status==='recorded'&&['reserved','sending','applied','unknown','blocked'].includes(result.outcome)?{outcome:result.outcome}:{})});
  }catch{return reply(503,{ok:false});}
 };
}
