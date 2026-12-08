import {createHmac} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createAccountResolver} from './naver-account-map.mjs';
import {readLimitedJson} from './limited-json.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,19}$/.test(x);
const customer=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const account=x=>customer(x)?x:Number.isSafeInteger(x)&&x>0&&customer(String(x))?String(x):null;
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-300000;
const keys=['ownerId','connectionId','customerId','adAccountId','connectionRevision','connectionGeneration','delegationGeneration','authorityGeneration','readAllowed','writeAllowed','automationRunning'];
const validBinding=b=>b&&(b.ownerId===null||uuid(b.ownerId))&&uuid(b.connectionId)&&customer(b.customerId)&&customer(b.adAccountId)&&Number.isSafeInteger(b.connectionRevision)&&b.connectionRevision>=0&&(b.connectionGeneration===undefined||uuid(b.connectionGeneration))&&uuid(b.delegationGeneration)&&uuid(b.authorityGeneration)&&b.readAllowed===true&&typeof b.writeAllowed==='boolean'&&b.automationRunning===false;
const bindingCopy=b=>Object.freeze(Object.fromEntries(keys.filter(k=>b[k]!==undefined).map(k=>[k,b[k]])));
const fail=()=>({ok:false,reason:'cohort_unverified'});

/** Server-only GET adapter. It verifies each exact nad->group->campaign and
 * customer, then requires referenceKey === referenceData.id and a shared exact
 * mallProductId. This field contract is based on the provider response example
 * in the official repository issue #1332, not on product-title similarity. Every
 * actual response must satisfy it; missing fields have no fallback. */
export function createAutobidCrossExclusionCohortResolver({enabled=false,resolveBinding,getOperatorCredentials,fetcher,now=Date.now,timeoutMs=45000,maxAgeMs=300000}={}){
 if(enabled!==true)return async()=>fail();
 if(![resolveBinding,getOperatorCredentials,fetcher,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000||!Number.isInteger(maxAgeMs)||maxAgeMs<1||maxAgeMs>300000)throw TypeError('invalid_dependencies');
 let previous=-1;
 const clock=()=>{const t=now();if(!stamp(t)||t<previous)throw Error('clock_unavailable');previous=t;return t;};
 return async(input,{signal:external}={})=>{
  if(!uuid(input?.actor?.id)||!uuid(input.actor.sessionId)||!stamp(input.actor.expiresAtMs)||!uuid(input.connectionId)||!id(input.campaignId,'cmp')||!validBinding(input.binding)||input.binding.connectionId!==input.connectionId||!Array.isArray(input.groups)||!input.groups.length||input.groups.length>70||input.groups.some(g=>!id(g?.groupId,'grp')||!id(g.productId,'nad'))||new Set(input.groups.map(g=>g.groupId)).size!==input.groups.length||external!==undefined&&!(external instanceof AbortSignal))return fail();
  const expected=bindingCopy(input.binding),controller=new AbortController(),signal=controller.signal,relay=()=>controller.abort();external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();const timer=setTimeout(()=>controller.abort(),timeoutMs);
  const active=()=>{const t=clock();if(signal.aborted||t>=input.actor.expiresAtMs)throw Error('inactive');return t;};
  const wait=async fn=>{active();let stop;const cancelled=new Promise((_,reject)=>{stop=()=>reject(Error('cancelled'));signal.addEventListener('abort',stop,{once:true});});try{return await Promise.race([Promise.resolve().then(()=>{active();return fn();}),cancelled]);}finally{signal.removeEventListener('abort',stop);}};
  const current=async groupId=>{const b=await wait(()=>resolveBinding({actor:{...input.actor},connectionId:input.connectionId,campaignId:input.campaignId,groupId},{signal}));active();if(!validBinding(b)||!isDeepStrictEqual(bindingCopy(b),expected))throw Error('binding_changed');};
  try{
   const supplied=await wait(()=>getOperatorCredentials({signal}));if(![supplied?.apiKey,supplied?.secretKey].every(x=>typeof x==='string'&&/^[\x21-\x7e]{1,8192}$/.test(x))||!customer(supplied.principalCustomerId))return fail();
   const credentials={apiKey:supplied.apiKey,secretKey:supplied.secretKey,principalCustomerId:supplied.principalCustomerId};
   const resolver=createAccountResolver({...credentials,fetcher,now:active,includeManagerAccounts:true,timeoutMs:8000});
   const mapped=await wait(()=>resolver(expected.adAccountId,{signal}));if(!mapped?.ok||mapped.customerId!==expected.customerId||mapped.adAccountId!==expected.adAccountId||!['OWNER','MASTER','READ_ONLY'].includes(mapped.role))return fail();
   const request=async path=>{
    const timestamp=active(),url=new URL(path,'https://api.searchad.naver.com');
    const response=await wait(()=>fetcher(url,{method:'GET',headers:{'X-Timestamp':String(timestamp),'X-API-KEY':credentials.apiKey,'X-Customer':expected.customerId,'X-Signature':createHmac('sha256',credentials.secretKey).update(`${timestamp}.GET.${path}`).digest('base64')},signal,redirect:'error',credentials:'omit',cache:'no-store'}));active();
    if(response?.status!==200||response.redirected===true)throw Error('upstream');if(response.url){const actual=new URL(response.url);if(actual.origin!==url.origin||actual.pathname!==url.pathname)throw Error('upstream');}
    const data=await wait(()=>readLimitedJson(response,131072));active();return data;
   };
   await current(input.groups[0].groupId);
   const campaign=await request('/ncc/campaigns/'+input.campaignId);if(account(campaign?.customerId)!==expected.customerId||campaign.nccCampaignId!==input.campaignId||campaign.campaignTp!=='SHOPPING'||campaign.delFlag===true)return fail();
   const ads=[];let shoppingProductId=null,mallProductId=null;
   for(const g of input.groups){
    await current(g.groupId);
    const group=await request('/ncc/adgroups/'+g.groupId);if(account(group?.customerId)!==expected.customerId||group.nccAdgroupId!==g.groupId||group.nccCampaignId!==input.campaignId||group.adgroupType!=='SHOPPING'||group.delFlag===true)return fail();
    const ad=await request('/ncc/ads/'+g.productId),reference=ad?.referenceData;
    if(account(ad?.customerId)!==expected.customerId||ad.nccAdId!==g.productId||ad.nccAdgroupId!==g.groupId||ad.type!=='SHOPPING_PRODUCT_AD'||ad.delFlag===true||!numeric(ad.referenceKey)||!numeric(reference?.id)||ad.referenceKey!==reference.id||!numeric(reference.mallProductId)||reference.adCustomerId!==undefined&&account(reference.adCustomerId)!==expected.customerId)return fail();
    if(shoppingProductId===null){shoppingProductId=reference.id;mallProductId=reference.mallProductId;}
    if(reference.id!==shoppingProductId||reference.mallProductId!==mallProductId)return fail();
    ads.push({groupId:g.groupId,productId:g.productId,shoppingProductId,mallProductId,deviceScopeVerified:false,devices:['PC','MOBILE']});
    await current(g.groupId);
   }
   // Recheck every exact group after dependent GETs, so a late revocation cannot
   // publish the earlier proof as still bound to this advertiser connection.
   for(const g of input.groups)await current(g.groupId);
   const observedAtMs=active();return {ok:true,shoppingProductId,mallProductId,ads,observedAtMs,verifiedUntilMs:observedAtMs+maxAgeMs,sourceContract:'naver_shopping_reference_key_id_v1'};
  }catch{return fail();}finally{clearTimeout(timer);controller.abort();external?.removeEventListener('abort',relay);}
 };
}
