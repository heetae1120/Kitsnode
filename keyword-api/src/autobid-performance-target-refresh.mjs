import {createAutobidDelegatedNaverCatalog} from './autobid-delegated-naver-catalog.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const keys=['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration'];
const bindingKeys=['ownerId','connectionId','customerId','connectionRevision','delegationGeneration','authorityGeneration'];
const same=(a,b,fields=keys)=>!!a&&!!b&&fields.every(key=>a[key]===b[key]);

/** An expired catalog proof supplies only a candidate hierarchy. It grants no
 * report access. Refresh through current authenticated GET-only catalog checks
 * and its existing proof writer before retrying normal target authorization. */
export function createAutobidPerformanceTargetPreparer({resolveTarget,resolveStaleTarget,authorize,resolveConnection,recordCatalogTargets,verifySession,getOperatorCredentials,fetcher,now=Date.now}={}){
 if(![resolveTarget,resolveStaleTarget,authorize,resolveConnection,recordCatalogTargets,verifySession,getOperatorCredentials,fetcher,now].every(fn=>typeof fn==='function'))throw TypeError('invalid_dependencies');
 return async({actor,token,connectionId,productId,signal}={})=>{
  if(!uuid(actor?.id)||!uuid(actor?.sessionId)||!Number.isSafeInteger(actor?.expiresAtMs)||typeof token!=='string'||!uuid(connectionId)||typeof productId!=='string'||!/^nad-[A-Za-z0-9-]{1,100}$/.test(productId)||signal?.aborted)return false;
  actor=Object.freeze({...actor});const request={actor,connectionId,productId};
  try{
   if(await resolveTarget(request))return !signal?.aborted;
   if(signal?.aborted)return false;
   const candidate=await resolveStaleTarget(request);if(!candidate||candidate.connectionId!==connectionId||candidate.productId!==productId||signal?.aborted)return false;
   const expected=Object.freeze(Object.fromEntries(keys.map(key=>[key,candidate[key]])));
   const catalog=createAutobidDelegatedNaverCatalog({enabled:true,now,getOperatorCredentials,fetcher,
    verifySession:async supplied=>{
     if(signal?.aborted||supplied!==token)return null;
     const value=await verifySession(supplied);
     return !signal?.aborted&&value&&['id','sessionId','expiresAtMs'].every(key=>value[key]===actor[key])?value:null;
    },
    authorize:async input=>{
     if(signal?.aborted)return null;
     const value=await authorize({...input,expiresAtMs:actor.expiresAtMs});
     return !signal?.aborted&&same(value,expected,bindingKeys)?value:null;
    },
    resolveConnection:binding=>signal?.aborted?null:resolveConnection(binding,{actor}),
    onProductsVerified:async value=>!signal?.aborted&&await recordCatalogTargets({...value,actor,verifiedUntil:new Date(now()+300000).toISOString()})===true});
   const result=await catalog(token,{action:'products',connectionId,campaignId:expected.campaignId,groupId:expected.groupId},{signal});
   if(signal?.aborted||result?.ok!==true||!result.items.some(row=>row.id===productId))return false;
   const refreshed=await resolveTarget(request);
   return !signal?.aborted&&same(refreshed,expected);
  }catch{return false;}
 };
}
