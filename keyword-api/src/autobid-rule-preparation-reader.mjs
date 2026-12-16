import {createHmac} from 'node:crypto';
import {readLimitedJson} from './limited-json.mjs';
export const preparationBindingKeys=Object.freeze(['ownerId','customerId','adAccountId','connectionId','connectionRevision','connectionGeneration','delegationGeneration','registryVersion','campaignId','groupId','productId','draftGeneration','draftRevision']);
const numeric=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v);
const account=v=>(typeof v==='string'&&numeric(v)||Number.isSafeInteger(v)&&v>0)?String(v):null;
const secret=v=>typeof v==='string'&&/^[\x21-\x7e]{1,8192}$/.test(v);
/** GET-only provider proof. Never accepts renderer credentials or a bid value. */
export function createAutobidRulePreparationReader({enabled=false,getOperatorCredentials,fetcher,now=Date.now,timeoutMs=8000,allowGroupBid=false,readOnlyInspection=false}={}){
 if(enabled!==true)return async()=>null;
 if(typeof readOnlyInspection!=='boolean'||typeof allowGroupBid!=='boolean'||![getOperatorCredentials,fetcher,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>8000)throw TypeError('invalid_dependencies');
 return async({context,signal:external}={})=>{
  if(!context||!numeric(context.customerId)||!numeric(context.adAccountId)||!/^nad-[A-Za-z0-9-]{1,100}$/.test(context.productId)||!/^grp-[A-Za-z0-9-]{1,100}$/.test(context.groupId)||!/^cmp-[A-Za-z0-9-]{1,100}$/.test(context.campaignId))return null;
  const binding=structuredClone(Object.fromEntries(preparationBindingKeys.map(k=>[k,context[k]]))),controller=new AbortController(),relay=()=>controller.abort(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();const signal=controller.signal;
  const cancelled=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
  try{return await Promise.race([(async()=>{
   if(signal.aborted)return null;const supplied=await getOperatorCredentials(),credentials={apiKey:supplied?.apiKey,secretKey:supplied?.secretKey,principalCustomerId:supplied?.principalCustomerId};
   if(signal.aborted||!secret(credentials.apiKey)||!secret(credentials.secretKey)||!numeric(credentials.principalCustomerId))return null;
   const call=async(path,customer,params)=>{
    if(signal.aborted)throw Error('cancelled');const time=now();if(!Number.isSafeInteger(time)||time<0)throw Error('clock');
    const url=new URL(path,'https://api.searchad.naver.com');for(const [k,v] of Object.entries(params??{}))url.searchParams.set(k,v);
    const response=await fetcher(url,{method:'GET',headers:{'X-Timestamp':String(time),'X-API-KEY':credentials.apiKey,'X-Customer':customer,'X-Signature':createHmac('sha256',credentials.secretKey).update(`${time}.GET.${path}`).digest('base64')},signal,redirect:'error',credentials:'omit',cache:'no-store'});
    if(!response?.ok)throw Error('provider_unavailable');const value=await readLimitedJson(response,131072);if(signal.aborted)throw Error('cancelled');return value;
   };
   let mapped=false;for(let page=0;page<10;page++){
    const data=await call('/ad-accounts',credentials.principalCustomerId,{page:String(page),size:'100'});
    if(!data||!Array.isArray(data.content)||data.content.length>100||typeof data.last!=='boolean')return null;
    const rows=data.content.filter(r=>account(r?.adAccountNo)===binding.adAccountId);if(rows.length>1)return null;
    if(rows.length){if(account(rows[0].adAccount?.masterCustomerId)!==binding.customerId||!['OWNER','MASTER'].includes(rows[0].roleName))return null;mapped=true;break;}if(data.last)break;
   }
   if(!mapped)return null;
   const group=await call('/ncc/adgroups/'+binding.groupId,binding.customerId);
   if(!group||account(group.customerId)!==binding.customerId||group.nccAdgroupId!==binding.groupId||group.nccCampaignId!==binding.campaignId)return null;
   const ad=await call('/ncc/ads/'+binding.productId,binding.customerId),observedAtMs=now();
   if(!ad||account(ad.customerId)!==binding.customerId||ad.nccAdId!==binding.productId||ad.nccAdgroupId!==binding.groupId||ad.type!=='SHOPPING_PRODUCT_AD'||typeof ad.adAttr?.useGroupBidAmt!=='boolean'||ad.adAttr.useGroupBidAmt&&!allowGroupBid||!Number.isSafeInteger(observedAtMs)||observedAtMs<0||signal.aborted)return null;
   if(ad.adAttr.useGroupBidAmt&&!readOnlyInspection&&(group.adgroupType!=='SHOPPING'||group.status!=='ELIGIBLE'||group.userLock!==false||group.autobidStrategy?.isAutobidActive!==false||ad.status!=='ELIGIBLE'||ad.userLock!==false))return null;
   const bid=ad.adAttr.useGroupBidAmt?group.bidAmt:ad.adAttr.bidAmt;if(readOnlyInspection&&ad.adAttr.useGroupBidAmt&&(group.adgroupType!=='SHOPPING'||group.autobidStrategy?.isAutobidActive!==false||typeof group.userLock!=='boolean'||typeof ad.userLock!=='boolean'))return null;
   if(!Number.isSafeInteger(bid)||bid<50||bid>100000||bid%10)return null;
   return {binding,bid,observedAtMs,useGroupBid:ad.adAttr.useGroupBidAmt,source:readOnlyInspection?'naver_searchad_inspection':'naver_searchad',...(readOnlyInspection?{inspectionOnly:true}:{})};
  })(),cancelled]);}catch{return null;}finally{clearTimeout(timer);external?.removeEventListener('abort',relay);controller.abort();}
 };
}
