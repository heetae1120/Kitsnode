import {createAutobidExecutionWorkerStore} from './autobid-execution-worker-store.mjs';
import {createAutobidServerRuntime} from './autobid-server-runtime.mjs';
import {createNaverProductBidAdapter} from './autobid-naver-product-adapter.mjs';
import {createAccountResolver} from './naver-account-map.mjs';
import {createAutobidObservedRankAssembly} from './autobid-observed-rank-assembly.mjs';
import {createAutobidCoreAssembly} from './autobid-execution-core-integration.mjs';
import {createAutobidRankObservationReader} from './autobid-rank-observation-store.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
const bindingKeys=['ruleId','connectionId','ownerId','customerId','adAccountId','connectionRevision','connectionGeneration','delegationGeneration','adminRegistryVersion','campaignId','groupId','productId'];
const nonnegative=x=>Number.isSafeInteger(x)&&x>=0;
function validClassification(x){
 const b=x?.binding;
 return x&&typeof x==='object'&&Object.keys(x).length===6&&['mode','binding','ruleVersion','controlVersion','profileId','profileRevision'].every(k=>Object.hasOwn(x,k))&&['legacy','observed'].includes(x.mode)&&nonnegative(x.ruleVersion)&&nonnegative(x.controlVersion)
 &&b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===bindingKeys.length&&bindingKeys.every(k=>Object.hasOwn(b,k))&&['ruleId','connectionId','connectionGeneration','delegationGeneration'].every(k=>uuid(b[k]))&&(b.ownerId===null||uuid(b.ownerId))&&['connectionRevision','adminRegistryVersion'].every(k=>nonnegative(b[k]))&&['customerId','adAccountId'].every(k=>typeof b[k]==='string'&&/^[1-9][0-9]{0,15}$/.test(b[k]))&&[['campaignId','cmp'],['groupId','grp'],['productId','nad']].every(([k,p])=>typeof b[k]==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(b[k]))
 &&(x.mode==='legacy'?x.profileId===null&&x.profileRevision===null:uuid(x.profileId)&&Number.isSafeInteger(x.profileRevision)&&x.profileRevision>0);
}
/** Separate worker-pool composition. Does not create a pool, enable a database
 * gate/rule, grant privileges, log in an administrator or install a service. */
export function createAutobidExecutionWorkerRuntime({enabled=false,pool,trustedAdminActorId,providerFactory,providerFactories,
 getOperatorCredentials,fetcher,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,newId,
 pageSize=100,maxRules=1000,maxLatenessMs=60000,refreshTimeoutMs=55000,maxRefreshTargets=5,
 estimateDeviceBindingPolicy='provider_echo',executionMode='legacy',rankSourceFactory=createAutobidRankObservationReader}={}){
 if(enabled!==true)return createAutobidServerRuntime();
 const observed=executionMode==='observed_keyword_rank_pc_v1';
 if(!['legacy','observed_keyword_rank_pc_v1'].includes(executionMode)||![getOperatorCredentials,fetcher,now].every(fn=>typeof fn==='function')||(observed?!['legacy','observed_keyword_rank_pc_v1'].every(k=>typeof providerFactories?.[k]==='function'):typeof providerFactory!=='function')||observed&&typeof rankSourceFactory!=='function'||!Number.isSafeInteger(refreshTimeoutMs)||refreshTimeoutMs<1||refreshTimeoutMs>55000||!Number.isSafeInteger(maxRefreshTargets)||maxRefreshTargets<1||maxRefreshTargets>100)throw TypeError('invalid_worker_dependencies');
 const store=createAutobidExecutionWorkerStore({enabled:true,pool,trustedAdminActorId,maxLatenessMs});
 const construct=f=>f({resolveBinding:claim=>store.resolveBinding(claim)});
 const provider=construct(observed?providerFactories.observed_keyword_rank_pc_v1:providerFactory),legacyProvider=observed?construct(providerFactories.legacy):provider;
 if(!provider||!['read','verifyEstimateBasis','verifyFinalBidLimit','refreshTarget'].every(k=>typeof provider[k]==='function')||!legacyProvider||!['read','estimate','verifyEstimateBasis','verifyFinalBidLimit','refreshTarget'].every(k=>typeof legacyProvider[k]==='function')||observed&&provider===legacyProvider)throw TypeError('invalid_worker_provider');
 const rankSource=observed?rankSourceFactory({enabled:true,pool,trustedAdminActorId,maxLatenessMs}):null;
 if(observed&&(!rankSource||!['classify','resolveProfileForClaim','readRankObservations','verifyRankObservations'].every(k=>typeof rankSource[k]==='function')))throw TypeError('invalid_rank_source');
 // Mixed mode is an explicit SQL classification, never a failed observed read
 // falling back to NPLA. Pin the entire binding/version/profile response from
 // refresh through the durable attempt; every later source fence must agree.
 const refreshedModes=new Map(),executingModes=new Map(),attemptModes=new Map();
 const classifyBinding=async binding=>{try{const x=await rankSource.classify({binding:structuredClone(binding)});return validClassification(x)&&json(x.binding)===json(binding)?structuredClone(x):null;}catch{return null;}};
 const verifyMode=async(claim,pin)=>{try{if(!pin||!uuid(claim?.attemptId)||claim.ruleVersion!==pin.ruleVersion||['ruleId','connectionId','connectionGeneration','delegationGeneration','customerId','campaignId','groupId','productId'].some(k=>claim[k]!==pin.binding[k])||bindingKeys.some(k=>Object.hasOwn(claim,k)&&claim[k]!==pin.binding[k]))return false;const x=await rankSource.classify({claim:structuredClone(claim)});return validClassification(x)&&json(x)===json(pin);}catch{return false;}};
 const verifyAttempt=async attemptId=>{const saved=attemptModes.get(attemptId);return !observed||saved&&await verifyMode(saved.claim,saved.pin);};
 const executionStore=observed?{...store,async claim(input){const claim=await store.claim(input);if(claim&&uuid(claim.attemptId)){const pin=executingModes.get(input.ruleId);attemptModes.set(claim.attemptId,{claim:structuredClone(claim),pin});}return claim;},async markSendingWithBudget(input){return await verifyAttempt(input.attemptId)&&await store.markSendingWithBudget(input)===true;},async finish(input){try{return await store.finish(input);}finally{attemptModes.delete(input.attemptId);}}}:store;
 let stopped=false,refreshAbort=null,refreshCursor=null;let refreshedRules=new Set();
 const refreshTargetProofs=async({scheduledAtMs})=>{
  const controller=new AbortController();refreshAbort=controller;const timer=setTimeout(()=>controller.abort(),refreshTimeoutMs);
  const cancelled=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Error('worker_refresh_cancelled')),{once:true}));
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(stopped||controller.signal.aborted)throw Error('worker_stopped');return fn();}),cancelled]);
  let cursor=refreshCursor,count=0,scanned=0,last=-1,wrapped=false;const capacity=Math.min(maxRules,maxRefreshTargets);refreshedRules=new Set();refreshedModes.clear();const seen=new Set(),seenTargets=new Set();
  const live=()=>{const time=now();if(!Number.isSafeInteger(time)||time<last||time<scheduledAtMs||time-scheduledAtMs>=maxLatenessMs||stopped||controller.signal.aborted)return false;last=time;return true;};
  try{
   while(live()){
    const page=await call(()=>store.listRefreshTargets({scheduledAtMs,cursor,limit:Math.min(pageSize,capacity-scanned)}));
    if(!page||page.slotMs!==scheduledAtMs||!Array.isArray(page.items)||page.items.length>Math.min(pageSize,capacity-scanned)||page.nextCursor!==null&&(!uuid(page.nextCursor)||page.nextCursor===cursor||seen.has(page.nextCursor)))return {ok:false};
    // A full final page cannot prove EOF: its continuation may be an empty
    // tail on the next slot. Restart once within that same slot before doing
    // any target work, preserving cross-slot fairness without an idle slot.
    if(cursor!==null&&page.items.length===0&&page.nextCursor===null&&count===0&&scanned===0&&!wrapped){wrapped=true;cursor=null;refreshCursor=null;continue;}
    scanned+=page.nextCursor===null?page.items.length:Math.min(pageSize,capacity-scanned);
    refreshCursor=page.nextCursor;
    for(const binding of page.items){
     if(!live()||++count>capacity||!uuid(binding?.ruleId)||seenTargets.has(binding.ruleId.toLowerCase()))return {ok:false};seenTargets.add(binding.ruleId.toLowerCase());let proof,pin;try{pin=observed?await call(()=>classifyBinding(binding)):null;const selected=observed?(pin?.mode==='legacy'?legacyProvider:pin?.mode==='observed'?provider:null):provider;proof=selected?await call(()=>selected.refreshTarget({binding,signal:controller.signal})):null;if(observed&&(!pin||json(await call(()=>classifyBinding(binding)))!==json(pin)))proof=null;}catch{proof=null;}
     if(!live())return {ok:false};
     if(!proof||await call(()=>store.recordTarget(proof))!==true){if((await call(()=>store.observe({event:'host_attention',reason:'target_refresh_unavailable',ruleId:binding.ruleId,scheduledAtMs})))?.ok!==true)return {ok:false};continue;}
     refreshedRules.add(binding.ruleId);
     if(observed)refreshedModes.set(binding.ruleId,{pin,binding:structuredClone(binding)});
    }
    if(page.nextCursor===null)return {ok:live()};
    if(count>=capacity||scanned>=capacity){if((await call(()=>store.observe({event:'host_attention',reason:'refresh_capacity_limited',scheduledAtMs,refreshed:refreshedRules.size,capacity})))?.ok!==true)return {ok:false};return {ok:live()};}
    if(cursor!==null)seen.add(cursor);cursor=page.nextCursor;
   }return {ok:false};
  }catch{return {ok:false};}finally{clearTimeout(timer);controller.abort();if(refreshAbort===controller)refreshAbort=null;}
 };
 const discovery={async listDue(input){
  if(input.cursor===null&&(await refreshTargetProofs({scheduledAtMs:input.scheduledAtMs})).ok!==true)throw Error('worker_refresh_unavailable');
  let cursor=input.cursor;const visited=new Set();
  for(let page=0;page<=maxRules;page++){
   const found=await store.listDue({...input,cursor});if(!found||!Array.isArray(found.items)||found.nextCursor!==null&&(!uuid(found.nextCursor)||found.nextCursor===cursor||visited.has(found.nextCursor)))throw Error('worker_discovery_unavailable');
   const items=found.items.filter(row=>refreshedRules.has(row.ruleId));if(items.length||found.nextCursor===null)return {...found,items};
   if(cursor!==null)visited.add(cursor);cursor=found.nextCursor;
  }throw Error('worker_discovery_capacity');
 }};
 const dispatcher=options=>{
  const assembly=(mode,p,factory)=>factory({...options,
   read:async claim=>{if(!await verifyAttempt(claim.attemptId))throw Error('worker_mode_changed');return p.read(claim);},
   estimate:async context=>{if(!await verifyAttempt(context.claim.attemptId)||typeof p.estimate!=='function')throw Error('worker_mode_changed');const quote=await p.estimate(context);if(!await verifyAttempt(context.claim.attemptId))throw Error('worker_mode_changed');return quote;},
   verifyAuthority:async context=>await verifyAttempt(context.claim.attemptId)&&await store.verifyAuthority(context)===true,
   verifyEstimateBasis:async context=>await verifyAttempt(context.claim.attemptId)&&await p.verifyEstimateBasis(context)===true&&await verifyAttempt(context.claim.attemptId),
   verifyFinalBidLimit:async context=>await verifyAttempt(context.claim.attemptId)&&await p.verifyFinalBidLimit(context)===true&&await store.verifyBudget(context)===true&&await verifyAttempt(context.claim.attemptId),
   ...(mode==='observed'?{resolveProfileForClaim:rankSource.resolveProfileForClaim,readRankObservations:rankSource.readRankObservations,verifyRankObservations:rankSource.verifyRankObservations}:{}),
  });
  const legacy=assembly('legacy',legacyProvider,createAutobidCoreAssembly),ranked=assembly('observed',provider,createAutobidObservedRankAssembly);
  return {stop:legacy.stop,async execute(input){const saved=refreshedModes.get(input.ruleId);if(!saved||saved.pin.ruleVersion!==input.ruleVersion||json(await classifyBinding(saved.binding))!==json(saved.pin))return {status:'blocked',reason:'execution_mode_unverified',retry:'disabled',providerAtomicity:'unverified'};executingModes.set(input.ruleId,saved.pin);try{return await(saved.pin.mode==='legacy'?legacy:ranked).execute(input);}finally{executingModes.delete(input.ruleId);}}};
 };
 const runtime=createAutobidServerRuntime({enabled:true,executionStore,discoveryStore:discovery,observe:store.observe,
  verifyBudget:store.verifyBudget,verifyAuthority:store.verifyAuthority,read:provider.read,estimate:provider.estimate,
  verifyEstimateBasis:provider.verifyEstimateBasis,verifyFinalBidLimit:provider.verifyFinalBidLimit,
  now,setTimer,clearTimer,newId,pageSize,maxRules,maxLatenessMs,estimateDeviceBindingPolicy,
  ...(observed?{executorFactory:dispatcher}:{}),
  async adapterFor(intention){
   // A timer bounds the entire credential/map/consume/GET/PUT sequence. Late
   // promises can only produce an unknown outcome; they cannot dispatch a PUT.
   return {async changeAndVerify(input){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000),signal=controller.signal;
    const cancelled=new Promise(resolve=>signal.addEventListener('abort',()=>resolve({status:'unconfirmed',retry:'disabled'}),{once:true}));
    let consumedAt=null,deadline=null,last=-1,putStarted=false,dispatchFailure='pre_dispatch_unavailable',putHttpStatus=null,putTransportClass='not_completed';
    const clock=()=>{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last)return null;last=t;return t;};
    const transport=async(url,options={})=>{
     const t=clock();if(signal.aborted||t===null)throw Error('worker_write_cancelled');
     // A profile can change after consume acknowledgement. Reclassify at the
     // actual transport boundary too, retaining the existing no-retry fence.
     if(options.method==='PUT'){if(!await verifyAttempt(intention.attemptId)){dispatchFailure='pre_dispatch_mode_changed';throw Error('worker_mode_changed');}const dispatchAt=clock();if(signal.aborted||dispatchAt===null||consumedAt===null||deadline===null||dispatchAt<consumedAt||dispatchAt-consumedAt>=1000||dispatchAt>=deadline){dispatchFailure='pre_dispatch_expired';throw Error('worker_dispatch_expired');}putStarted=true;}
     try{
      const reply=await fetcher(url,{...options,signal:options.signal?AbortSignal.any([options.signal,signal]):signal});
      if(options.method==='PUT'){putHttpStatus=Number.isInteger(reply?.status)&&reply.status>=100&&reply.status<=599?reply.status:null;putTransportClass='http_response';}
      return reply;
     }catch(error){if(options.method==='PUT')putTransportClass=signal.aborted?'aborted':'transport_error';throw error;}
    };
    const work=async()=>{
     if(!await verifyAttempt(intention.attemptId))throw Error('worker_mode_changed');const binding=await store.resolveIntentBinding(intention);if(!binding||signal.aborted||!Number.isSafeInteger(binding.dispatchDeadlineMs))throw Error('worker_intent_unavailable');deadline=binding.dispatchDeadlineMs;
     const supplied=await getOperatorCredentials({signal}),credentials={apiKey:supplied?.apiKey,secretKey:supplied?.secretKey,principalCustomerId:supplied?.principalCustomerId};
     if(signal.aborted)throw Error('worker_write_cancelled');
     const resolve=createAccountResolver({...credentials,fetcher:transport,now,includeManagerAccounts:true}),account=await resolve(binding.adAccountId);
     if(!account.ok||account.adAccountId!==binding.adAccountId||account.customerId!==binding.customerId||!['OWNER','MASTER'].includes(account.role)||signal.aborted)throw Error('worker_write_authority_unavailable');
     const current=await store.resolveIntentBinding(intention);if(!current||Object.keys(binding).some(k=>current[k]!==binding[k])||signal.aborted)throw Error('worker_intent_unavailable');
     const adapter=createNaverProductBidAdapter({enabled:true,apiKey:credentials.apiKey,secretKey:credentials.secretKey,customerId:binding.customerId,fetcher:transport,now,
      verifyIntent:async value=>{const began=clock();if(began===null||signal.aborted||began>=deadline||!await verifyAttempt(intention.attemptId))return false;const accepted=await store.consumeIntent({...value,attemptId:intention.attemptId});if(accepted!==true||signal.aborted)return false;consumedAt=began;return true;}});
     return adapter.changeAndVerify(input);
    };
    let response;
    try{response=await Promise.race([Promise.resolve().then(work).catch(()=>({status:'unconfirmed',retry:'disabled'})),cancelled]);}finally{clearTimeout(timer);controller.abort();}
    // Abort/fence late continuations before recording a negative transport receipt.
    // Once fetcher was called for PUT, even a synchronous throw stays unknown.
    if(!putStarted&&typeof store.attestNoDispatch==='function'){
     if(response?.reason==='read_unavailable')dispatchFailure='pre_dispatch_read_unavailable';
     else if(response?.reason==='intent_unverified')dispatchFailure='pre_dispatch_intent_unverified';
     try{if(await store.attestNoDispatch({ruleId:intention.ruleId,attemptId:intention.attemptId,reason:dispatchFailure})===true)return {status:'not_dispatched',reason:'write_not_dispatched',retry:'disabled'};}catch{}
    }
    if(putStarted&&response?.status!=='observed_applied'){
     // Diagnostic metadata only. No response body, URL, headers, raw errors or
     // credentials cross this existing bounded worker-observe boundary.
     const resultReason=['write_result_unknown','verification_failed'].includes(response?.reason)?response.reason:'unconfirmed';
     try{await store.observe({event:'host_attention',reason:'bid_write_unconfirmed',attemptId:intention.attemptId,phase:resultReason==='verification_failed'?'verification':'put',resultReason,httpStatus:putHttpStatus,transportClass:putTransportClass});}catch{}
    }
    return response;
   }};
  }});
 return Object.freeze({start:()=>stopped?false:runtime.start(),status:runtime.status,async stop(){stopped=true;refreshAbort?.abort();await runtime.stop();},stopRule:runtime.stopRule});
}
