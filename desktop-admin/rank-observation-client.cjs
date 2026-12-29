'use strict';
const {createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const COLLECTOR_ID='desktop-isolated-pc-v1';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const whole=(x,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const scopeKeys=['connectionId','campaignId','groupId','productId'];
const validScope=x=>exact(x,scopeKeys)&&uuid(x.connectionId)&&id(x.campaignId,'cmp')&&id(x.groupId,'grp')&&id(x.productId,'nad');
const validProfile=p=>object(p)&&uuid(p.id)&&whole(p.revision,1)&&typeof p.representativeKeyword==='string'&&p.representativeKeyword===p.representativeKeyword.trim().normalize('NFC')&&p.representativeKeyword.length>0&&p.representativeKeyword.length<=100&&!/[\u0000-\u001f\u007f]/.test(p.representativeKeyword);
const sessionOK=(s,time)=>uuid(s?.actorId)&&uuid(s.sessionId)&&typeof s.token==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(s.token)&&whole(s.expiresAtMs,time+1,8640000000000000);
const sessionStamp=s=>[s.actorId,s.sessionId,s.expiresAtMs,createHash('sha256').update(s.token).digest('hex')].join(':');
const reasons=new Set(['disabled','profile_not_selected','unsupported_context','rule_not_prepared','rule_profile_mismatch','collector_rate_limit','challenge_unavailable','source_unavailable','context_changed','timeout','invalid_response','untrusted_capture','challenge_used','signing_unavailable','insufficient_coverage','write_result_unknown','disposed']);
const ingestRejections=new Set(['rule_not_prepared','rule_profile_mismatch','challenge_unavailable']);
const fail=(reason='source_unavailable')=>Object.freeze({ok:false,status:'not_published',reason:reasons.has(reason)?reason:'source_unavailable'});
const defaultLoadAuth=async()=>import('./rank-collector-auth.mjs');

/** Main-process only. Challenges and HMAC material never enter renderer IPC.
 * Issue must precede the native capture; each local challenge allows one ingest
 * attempt. Server SQL remains the authority for one-use/profile/rule/bid checks. */
function createRankObservationClient({enabled=false,getSession,transport,serverOrigin,requestOrigin,getSecret,collector,collectorId=COLLECTOR_ID,now=Date.now,loadAuth=defaultLoadAuth,timeoutMs=15000}={}){
 if(enabled!==true)return Object.freeze({issue:async()=>fail('disabled'),ingest:async()=>fail('disabled'),dispose(){}});
 if(![getSession,transport,getSecret,now,loadAuth].every(x=>typeof x==='function')||typeof collector?.ownsSnapshot!=='function'||!whole(timeoutMs,1,30000)||!['desktop-isolated-pc-v1','chrome-existing-pc-v1'].includes(collectorId))throw TypeError('invalid_configuration');
 for(const origin of [serverOrigin,requestOrigin]){let u;try{u=new URL(origin);}catch{throw TypeError('invalid_configuration');}if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw TypeError('invalid_configuration');}
 const issued=new WeakMap(),controllers=new Set();let disposed=false;
 const clock=()=>{const time=now();if(!whole(time,0,8640000000000000))throw Error('source_unavailable');return time;};
 async function run(task){
  if(disposed)return fail('disposed');const controller=new AbortController();controllers.add(controller);let timer,timeout=false,rejectAbort;
  const aborted=new Promise((_,reject)=>{rejectAbort=reject;});void aborted.catch(()=>{});const abort=()=>rejectAbort(Error(timeout?'timeout':disposed?'disposed':'context_changed'));controller.signal.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>{timeout=true;controller.abort();},timeoutMs);
  const step=promise=>Promise.race([Promise.resolve(promise),aborted]);
  async function request(body,session){
   if(disposed||controller.signal.aborted)throw Error('disposed');const serialized=JSON.stringify(body);if(Buffer.byteLength(serialized)>131072)throw Error('invalid_response');
   const response=await step(transport(serverOrigin+'/api/autobid-rank-observations',{method:'POST',headers:{origin:requestOrigin,authorization:`Bearer ${session.token}`,'content-type':'application/json'},body:serialized,redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal}));
   const reader=response?.body?.getReader();if(!reader)throw Error('invalid_response');let size=0;const chunks=[];
   try{for(;;){const part=await step(reader.read());if(part.done)break;size+=part.value.byteLength;if(size>131072)throw Error('invalid_response');chunks.push(part.value);}}finally{void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}
   const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
   if(body.action==='ingest'&&response.status===409&&exact(value,['ok','reason'])&&value.ok===false&&ingestRejections.has(value.reason))return value;
   if(response.status!==200||value?.ok!==true)throw Error(reasons.has(value?.reason)?value.reason:'source_unavailable');return value;
  }
  try{return await task({step,request,signal:controller.signal});}catch(error){return fail(error?.message);}finally{clearTimeout(timer);controller.signal.removeEventListener('abort',abort);controller.abort();controllers.delete(controller);}
 }
 async function sessionAt(step,expected){const s=await step(getSession());if(!sessionOK(s,clock())||expected&&sessionStamp(s)!==expected)throw Error('context_changed');return {...s};}
 async function awaitIssuedClock(challenge,initial,step,stamp){
  if(challenge.issuedAtMs-initial>2000)throw Error('invalid_response');
  const began=performance.now();let last=initial;
  for(;;){
   // Wall-clock values are never adjusted. A separate monotonic deadline also
   // bounds a frozen/backward wall clock inside the overall request deadline.
   const time=clock();if(time<last||performance.now()-began>=2000)throw Error('invalid_response');last=time;
   await sessionAt(step,stamp);
   if(time>=challenge.issuedAtMs)return;
   let timer;try{await step(new Promise(resolve=>{timer=setTimeout(resolve,Math.min(50,challenge.issuedAtMs-time));}));}finally{clearTimeout(timer);}
  }
 }
 async function issue(input){
  if(!exact(input,['scope','profile'])||!validScope(input.scope)||!validProfile(input.profile))return fail('source_unavailable');
  let scope,profile;try{scope=structuredClone(input.scope);profile=structuredClone(input.profile);}catch{return fail('source_unavailable');}
  if(profile.selected!==true)return fail('profile_not_selected');if(profile.searchSurface!=='shopping'||profile.device!=='pc')return fail('unsupported_context');
  return run(async({step,request})=>{
   const before=await sessionAt(step),stamp=sessionStamp(before),auth=await step(loadAuth());if(typeof auth?.validRankCollectorChallenge!=='function')throw Error('source_unavailable');
   const response=await request({action:'issue',...scope,profileId:profile.id,profileRevision:profile.revision,collectorId},before);
   await sessionAt(step,stamp);
   if(!exact(response,['ok','challenge','execution'])||response.execution!=='disabled'||!auth.validRankCollectorChallenge(response.challenge))throw Error('invalid_response');
   const c=response.challenge,time=clock();if(c.collectorId!==collectorId||!scopeKeys.every(k=>c[k]===scope[k])||c.profileId!==profile.id||c.profileRevision!==profile.revision||c.keyword!==profile.representativeKeyword||c.device!=='PC'||c.surface!=='SHOPPING_SEARCH'||c.expiresAtMs<=time)throw Error('invalid_response');
   if(c.issuedAtMs>time)await awaitIssuedClock(c,time,step,stamp);
   await sessionAt(step,stamp);const readyAtMs=clock();if(readyAtMs<c.issuedAtMs||readyAtMs>=c.expiresAtMs)throw Error('invalid_response');
   const challenge=Object.freeze(structuredClone(c));issued.set(challenge,{stamp,used:false});return Object.freeze({ok:true,challenge});
  });
 }
 async function ingest(input){
  if(!exact(input,['challenge','capture']))return fail('untrusted_capture');const challenge=input.challenge,capture=input.capture,proof=issued.get(challenge);
  if(!proof||proof.used)return fail(proof?'challenge_used':'challenge_unavailable');
  try{if(collector.ownsSnapshot(capture)!==true)return fail('untrusted_capture');}catch{return fail('untrusted_capture');}
  proof.used=true;
  return run(async({step,request,signal})=>{
   const before=await sessionAt(step,proof.stamp),auth=await step(loadAuth());if(typeof auth?.createRankCollectorSigner!=='function'||typeof auth?.validRankCollectorCapture!=='function'||!auth.validRankCollectorCapture(capture))throw Error('untrusted_capture');
   // The server can prove absence only in a contiguous prefix, while an exact
   // ad ID is positive evidence even when the prefix starts after rank one.
   if(capture.searchedThroughRank===0&&!capture.ads.some(ad=>ad.adId===challenge.productId))return fail('insufficient_coverage');
   const signer=auth.createRankCollectorSigner({collectorId,getSecret:id=>step(getSecret(id)),ownsSnapshot:collector.ownsSnapshot,now});const signed=await step(signer.sign({challenge,capture}));if(signed?.ok!==true)throw Error('signing_unavailable');
   await sessionAt(step,proof.stamp);if(signal.aborted||disposed)throw Error('context_changed');
   let response;try{response=await request({action:'ingest',challenge,capture,signature:signed.signature},before);}catch(error){throw Error(['disposed','context_changed'].includes(error?.message)?error.message:'write_result_unknown');}
   await sessionAt(step,proof.stamp);
   if(response.ok===false)return fail(response.reason);
   if(!exact(response,['ok','observationId','profileId','profileRevision','observedAtMs','status','execution'])||response.execution!=='disabled'||response.observationId!==challenge.id||response.profileId!==challenge.profileId||response.profileRevision!==challenge.profileRevision||response.observedAtMs!==capture.observedAtMs||!['observed','not_found'].includes(response.status))throw Error('write_result_unknown');
   return Object.freeze({ok:true,status:'published',observationId:response.observationId});
  });
 }
 return Object.freeze({issue,ingest,dispose(){disposed=true;for(const c of controllers)c.abort();controllers.clear();}});
}
module.exports={createRankObservationClient,COLLECTOR_ID};
