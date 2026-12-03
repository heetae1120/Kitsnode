import {createAutobidExecutionWorkerStore} from './autobid-execution-worker-store.mjs';
import {createAutobidServerRuntime} from './autobid-server-runtime.mjs';
import {createNaverProductBidAdapter} from './autobid-naver-product-adapter.mjs';
import {createAccountResolver} from './naver-account-map.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
/** Separate worker-pool composition. Does not create a pool, enable a database
 * gate/rule, grant privileges, log in an administrator or install a service. */
export function createAutobidExecutionWorkerRuntime({enabled=false,pool,trustedAdminActorId,providerFactory,
 getOperatorCredentials,fetcher,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,newId,
 pageSize=100,maxRules=1000,maxLatenessMs=60000,refreshTimeoutMs=55000,maxRefreshTargets=5,
 estimateDeviceBindingPolicy='provider_echo'}={}){
 if(enabled!==true)return createAutobidServerRuntime();
 if(![providerFactory,getOperatorCredentials,fetcher,now].every(fn=>typeof fn==='function')||!Number.isSafeInteger(refreshTimeoutMs)||refreshTimeoutMs<1||refreshTimeoutMs>55000||!Number.isSafeInteger(maxRefreshTargets)||maxRefreshTargets<1||maxRefreshTargets>100)throw TypeError('invalid_worker_dependencies');
 const store=createAutobidExecutionWorkerStore({enabled:true,pool,trustedAdminActorId,maxLatenessMs});
 const provider=providerFactory({resolveBinding:claim=>store.resolveBinding(claim)});
 if(!provider||!['read','estimate','verifyEstimateBasis','verifyFinalBidLimit','refreshTarget'].every(k=>typeof provider[k]==='function'))throw TypeError('invalid_worker_provider');
 let stopped=false,refreshAbort=null,refreshCursor=null;let refreshedRules=new Set();
 const refreshTargetProofs=async({scheduledAtMs})=>{
  const controller=new AbortController();refreshAbort=controller;const timer=setTimeout(()=>controller.abort(),refreshTimeoutMs);
  const cancelled=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Error('worker_refresh_cancelled')),{once:true}));
  const call=fn=>Promise.race([Promise.resolve().then(()=>{if(stopped||controller.signal.aborted)throw Error('worker_stopped');return fn();}),cancelled]);
  let cursor=refreshCursor,count=0,scanned=0,last=-1,wrapped=false;const capacity=Math.min(maxRules,maxRefreshTargets);refreshedRules=new Set();const seen=new Set(),seenTargets=new Set();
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
     if(!live()||++count>capacity||!uuid(binding?.ruleId)||seenTargets.has(binding.ruleId.toLowerCase()))return {ok:false};seenTargets.add(binding.ruleId.toLowerCase());let proof;try{proof=await call(()=>provider.refreshTarget({binding,signal:controller.signal}));}catch{proof=null;}
     if(!live())return {ok:false};
     if(!proof||await call(()=>store.recordTarget(proof))!==true){if((await call(()=>store.observe({event:'host_attention',reason:'target_refresh_unavailable',ruleId:binding.ruleId,scheduledAtMs})))?.ok!==true)return {ok:false};continue;}
     refreshedRules.add(binding.ruleId);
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
 const runtime=createAutobidServerRuntime({enabled:true,executionStore:store,discoveryStore:discovery,observe:store.observe,
  verifyBudget:store.verifyBudget,verifyAuthority:store.verifyAuthority,read:provider.read,estimate:provider.estimate,
  verifyEstimateBasis:provider.verifyEstimateBasis,verifyFinalBidLimit:provider.verifyFinalBidLimit,
  now,setTimer,clearTimer,newId,pageSize,maxRules,maxLatenessMs,estimateDeviceBindingPolicy,
  async adapterFor(intention){
   // A timer bounds the entire credential/map/consume/GET/PUT sequence. Late
   // promises can only produce an unknown outcome; they cannot dispatch a PUT.
   return {async changeAndVerify(input){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000),signal=controller.signal;
    const cancelled=new Promise(resolve=>signal.addEventListener('abort',()=>resolve({status:'unconfirmed',retry:'disabled'}),{once:true}));
    let consumedAt=null,deadline=null,last=-1;
    const clock=()=>{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last)return null;last=t;return t;};
    const transport=async(url,options={})=>{
     const t=clock();if(signal.aborted||t===null)throw Error('worker_write_cancelled');
     if(options.method==='PUT'&&(consumedAt===null||deadline===null||t<consumedAt||t-consumedAt>=1000||t>=deadline))throw Error('worker_dispatch_expired');
     return fetcher(url,{...options,signal:options.signal?AbortSignal.any([options.signal,signal]):signal});
    };
    const work=async()=>{
     const binding=await store.resolveIntentBinding(intention);if(!binding||signal.aborted||!Number.isSafeInteger(binding.dispatchDeadlineMs))throw Error('worker_intent_unavailable');deadline=binding.dispatchDeadlineMs;
     const supplied=await getOperatorCredentials({signal}),credentials={apiKey:supplied?.apiKey,secretKey:supplied?.secretKey,principalCustomerId:supplied?.principalCustomerId};
     if(signal.aborted)throw Error('worker_write_cancelled');
     const resolve=createAccountResolver({...credentials,fetcher:transport,now,includeManagerAccounts:true}),account=await resolve(binding.adAccountId);
     if(!account.ok||account.adAccountId!==binding.adAccountId||account.customerId!==binding.customerId||!['OWNER','MASTER'].includes(account.role)||signal.aborted)throw Error('worker_write_authority_unavailable');
     const current=await store.resolveIntentBinding(intention);if(!current||Object.keys(binding).some(k=>current[k]!==binding[k])||signal.aborted)throw Error('worker_intent_unavailable');
     const adapter=createNaverProductBidAdapter({enabled:true,apiKey:credentials.apiKey,secretKey:credentials.secretKey,customerId:binding.customerId,fetcher:transport,now,
      verifyIntent:async value=>{const began=clock();if(began===null||signal.aborted||began>=deadline)return false;const accepted=await store.consumeIntent({...value,attemptId:intention.attemptId});if(accepted!==true||signal.aborted)return false;consumedAt=began;return true;}});
     return adapter.changeAndVerify(input);
    };
    try{return await Promise.race([Promise.resolve().then(work).catch(()=>({status:'unconfirmed',retry:'disabled'})),cancelled]);}finally{clearTimeout(timer);controller.abort();}
   }};
  }});
 return Object.freeze({start:()=>stopped?false:runtime.start(),status:runtime.status,async stop(){stopped=true;refreshAbort?.abort();await runtime.stop();},stopRule:runtime.stopRule});
}
