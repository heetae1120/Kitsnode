import {createHmac} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createAccountResolver} from './naver-account-map.mjs';
import {readLimitedJson} from './limited-json.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const account=x=>numeric(x)?x:Number.isSafeInteger(x)&&x>0&&numeric(String(x))?String(x):null;
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const amount=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0?x:null;
const label=x=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,120)||null:null;
const code=x=>typeof x==='string'&&/^[A-Z0-9_]{1,100}$/.test(x)?x:null;
const bindingKeys=['ownerId','connectionId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration','connectionGeneration','campaignId','groupId','productId','readAllowed'];
const validBinding=b=>b&&(b.ownerId===null||uuid(b.ownerId))&&uuid(b.connectionId)&&numeric(b.customerId)&&numeric(b.adAccountId)&&Number.isSafeInteger(b.connectionRevision)&&b.connectionRevision>=1&&uuid(b.delegationGeneration)&&uuid(b.authorityGeneration)&&(b.connectionGeneration===undefined||uuid(b.connectionGeneration))&&id(b.campaignId,'cmp')&&id(b.groupId,'grp')&&id(b.productId,'nad')&&b.readAllowed===true;
const copyBinding=b=>Object.freeze(Object.fromEntries(bindingKeys.filter(k=>b[k]!==undefined).map(k=>[k,b[k]])));
const failure=reason=>({ok:false,reason});
export const registeredProductObservationReasons=Object.freeze(['disabled','invalid_input','access_denied','scope_changed','provider_unavailable','timeout','cancelled']);
export const registeredProductObservationFields=Object.freeze(['ok','connectionId','campaignId','groupId','productId','observedAtMs','campaignName','campaignStatus','campaignStatusReason','groupName','groupStatus','groupStatusReason','productName','productStatus','productStatusReason','useGroupBid','individualBid','groupBid','effectiveBid']);
export function validRegisteredProductObservationResult(v,scope,time){
 if(!v||v.ok!==true||Object.keys(v).length!==registeredProductObservationFields.length||registeredProductObservationFields.some(k=>!Object.hasOwn(v,k))||v.connectionId!==scope.connectionId||v.productId!==scope.productId||!uuid(v.connectionId)||!id(v.productId,'nad')||!id(v.campaignId,'cmp')||!id(v.groupId,'grp')||!stamp(time)||!stamp(v.observedAtMs)||v.observedAtMs>time||time-v.observedAtMs>30000||typeof v.useGroupBid!=='boolean')return false;
 if(!['campaignName','groupName','productName'].every(k=>v[k]===null||typeof v[k]==='string'&&v[k].length>0&&v[k].length<=120&&!/[\u0000-\u001f\u007f]/.test(v[k]))||!['campaignStatus','campaignStatusReason','groupStatus','groupStatusReason','productStatus','productStatusReason'].every(k=>v[k]===null||code(v[k])===v[k])||!['individualBid','groupBid','effectiveBid'].every(k=>v[k]===null||amount(v[k])===v[k]))return false;
 return v.useGroupBid?v.individualBid===null&&v.effectiveBid===v.groupBid:v.groupBid===null&&v.effectiveBid===v.individualBid;
}

/** Exact registered-target reporting observation. This object contains no
 * catalog proof writer, execution intent, cache or provider mutation method.
 * A stale server row supplies IDs only; current authority and every remote
 * customer/hierarchy ID must be proved before an observation is returned. */
export function createAutobidRegisteredProductObservation({enabled=false,resolveTarget,getOperatorCredentials,fetcher,now=Date.now,timeoutMs=20000}={}){
 if(enabled!==true)return Object.freeze({read:async()=>failure('disabled')});
 if(![resolveTarget,getOperatorCredentials,fetcher,now].every(x=>typeof x==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw TypeError('invalid_dependencies');
 return Object.freeze({async read(input,{signal:external}={}){
  let actor,connectionId,productId;try{({actor,connectionId,productId}=structuredClone(input));}catch{return failure('invalid_input');}
  if(!uuid(actor?.id)||!uuid(actor.sessionId)||!stamp(actor.expiresAtMs)||!uuid(connectionId)||!id(productId,'nad')||external!==undefined&&!(external instanceof AbortSignal))return failure('invalid_input');
  const controller=new AbortController(),signal=controller.signal;let timedOut=false,last=-1;const relay=()=>controller.abort();external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  const aborted=new Promise((_,reject)=>{const stop=()=>reject(Error(timedOut?'timeout':'cancelled'));if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});});void aborted.catch(()=>{});
  const active=()=>{const t=now();if(signal.aborted)throw Error(timedOut?'timeout':'cancelled');if(!stamp(t)||t<last)throw Error('provider_unavailable');last=t;if(t>=actor.expiresAtMs)throw Error('access_denied');return t;};
  const step=async fn=>{active();const value=await Promise.race([Promise.resolve().then(fn),aborted]);active();return value;};
  const request={actor:Object.freeze(actor),connectionId,productId,signal};
  try{
   const supplied=await step(()=>resolveTarget(request));if(!validBinding(supplied)||supplied.connectionId!==connectionId||supplied.productId!==productId)return failure('access_denied');const binding=copyBinding(supplied);
   const credentials=await step(()=>getOperatorCredentials({signal}));if(![credentials?.apiKey,credentials?.secretKey].every(x=>typeof x==='string'&&/^[\x21-\x7e]{1,8192}$/.test(x))||!numeric(credentials.principalCustomerId))return failure('provider_unavailable');
   const mapping=await step(()=>createAccountResolver({...credentials,fetcher,now:active,includeManagerAccounts:true,timeoutMs:Math.min(8000,timeoutMs)})(binding.adAccountId,{signal}));
   if(mapping?.ok!==true)return failure(mapping?.code==='access_denied'?'access_denied':'provider_unavailable');if(mapping.customerId!==binding.customerId||mapping.adAccountId!==binding.adAccountId||!['OWNER','MASTER','READ_ONLY'].includes(mapping.role))return failure('access_denied');
   const mappedCurrent=await step(()=>resolveTarget(request));if(!validBinding(mappedCurrent)||!isDeepStrictEqual(copyBinding(mappedCurrent),binding))return failure('scope_changed');
   const get=async endpoint=>{
    const time=active(),url=new URL(endpoint,'https://api.searchad.naver.com');
    const response=await step(()=>fetcher(url,{method:'GET',headers:{'X-Timestamp':String(time),'X-API-KEY':credentials.apiKey,'X-Customer':binding.customerId,'X-Signature':createHmac('sha256',credentials.secretKey).update(`${time}.GET.${endpoint}`).digest('base64')},signal,redirect:'error',credentials:'omit',cache:'no-store'}));
    if(response?.status===401||response?.status===403)throw Error('access_denied');if(response?.status!==200||response.redirected===true)throw Error('provider_unavailable');if(response.url){const actual=new URL(response.url);if(actual.origin!==url.origin||actual.pathname!==url.pathname)throw Error('provider_unavailable');}
    return step(()=>readLimitedJson(response,131072));
   };
   // One hierarchy request at a time: three foreground lanes still create at
   // most three provider connections, and failed parents stop child reads.
   const exists=x=>x&&typeof x==='object'&&!Array.isArray(x)&&account(x.customerId)===binding.customerId&&x.delFlag!==true&&(x.delFlag===undefined||typeof x.delFlag==='boolean');
   const campaign=await get('/ncc/campaigns/'+binding.campaignId);if(!exists(campaign)||campaign.nccCampaignId!==binding.campaignId||campaign.campaignTp!=='SHOPPING')return failure('scope_changed');
   const group=await get('/ncc/adgroups/'+binding.groupId);if(!exists(group)||group.nccAdgroupId!==binding.groupId||group.nccCampaignId!==binding.campaignId||group.adgroupType!=='SHOPPING')return failure('scope_changed');
   const ad=await get('/ncc/ads/'+binding.productId);if(!exists(ad)||ad.nccAdId!==binding.productId||ad.nccAdgroupId!==binding.groupId||ad.type!=='SHOPPING_PRODUCT_AD'||typeof ad.adAttr?.useGroupBidAmt!=='boolean')return failure('scope_changed');
   const observedAtMs=active();
   const current=await step(()=>resolveTarget(request));if(!validBinding(current)||!isDeepStrictEqual(copyBinding(current),binding))return failure('scope_changed');
   const useGroupBid=ad.adAttr.useGroupBidAmt,individualBid=useGroupBid?null:amount(ad.adAttr.bidAmt),groupBid=useGroupBid?amount(group.bidAmt):null;
   active();return {ok:true,connectionId,campaignId:binding.campaignId,groupId:binding.groupId,productId,observedAtMs,campaignName:label(campaign.name),campaignStatus:code(campaign.status),campaignStatusReason:code(campaign.statusReason),groupName:label(group.name),groupStatus:code(group.status),groupStatusReason:code(group.statusReason),productName:label(ad.referenceData?.productName??ad.referenceData?.productTitle),productStatus:code(ad.status),productStatusReason:code(ad.statusReason),useGroupBid,individualBid,groupBid,effectiveBid:useGroupBid?groupBid:individualBid};
  }catch(error){return failure(signal.aborted?(timedOut?'timeout':'cancelled'):registeredProductObservationReasons.includes(error?.message)?error.message:'provider_unavailable');}
  finally{clearTimeout(timer);external?.removeEventListener('abort',relay);controller.abort();}
 }});
}
