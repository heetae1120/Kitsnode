// Unmounted candidate: read-only provider snapshot for a future live executor.
// authorizeClaim must check the durable live-authorization and exact target;
// this module never accepts a browser-supplied account, and never sends a PUT.
const id=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const customer=v=>(typeof v==='string'||Number.isSafeInteger(v))&&/^[1-9][0-9]{0,15}$/.test(String(v))?String(v):null;
const bid=v=>Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const same=(a,b)=>['customerId','campaignId','groupId','productId','ruleVersion','attemptId'].every(k=>a?.[k]===b?.[k]);
const one=(response,key,value)=>{if(!response?.ok||!Array.isArray(response.data)||response.data.length>10000)throw Error('unavailable');const matches=response.data.filter(x=>x?.[key]===value);if(matches.length!==1)throw Error('unavailable');return matches[0]};

export function createLiveShoppingSnapshot({authorizeClaim,readerForCustomer,now=Date.now}={}){
 if(![authorizeClaim,readerForCustomer,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 return async function read(claim){
  if(!claim||!customer(claim.customerId)||!id(claim.campaignId,'cmp')||!id(claim.groupId,'grp')||!id(claim.productId,'nad')||!Number.isSafeInteger(claim.ruleVersion)||typeof claim.attemptId!=='string')throw Error('unavailable');
  const check=async()=>{const current=await authorizeClaim(claim);if(!current||!same(current,claim))throw Error('unavailable')};
  await check();const reader=readerForCustomer(claim.customerId);
  if(!reader||!['campaigns','adgroups','shoppingAds'].every(k=>typeof reader[k]==='function'))throw Error('unavailable');
  const started=now();if(!Number.isSafeInteger(started))throw Error('unavailable');
  const campaign=one(await reader.campaigns(),'nccCampaignId',claim.campaignId);await check();
  if(customer(campaign.customerId)!==customer(claim.customerId)||campaign.campaignTp!=='SHOPPING'||campaign.status!=='ELIGIBLE'||campaign.userLock!==false)throw Error('unavailable');
  const group=one(await reader.adgroups(claim.campaignId),'nccAdgroupId',claim.groupId);await check();
  // False must be explicit: absent, null and active native autobidding fail closed.
  if(customer(group.customerId)!==customer(claim.customerId)||group.nccCampaignId!==claim.campaignId||group.adgroupType!=='SHOPPING'||group.status!=='ELIGIBLE'||group.userLock!==false||group.autobidStrategy?.isAutobidActive!==false)throw Error('unavailable');
  const ad=one(await reader.shoppingAds(claim.groupId),'nccAdId',claim.productId);await check();
  const ended=now();if(!Number.isSafeInteger(ended)||ended<started||ended-started>30000||customer(ad.customerId)!==customer(claim.customerId)||ad.nccAdgroupId!==claim.groupId||ad.type!=='SHOPPING_PRODUCT_AD'||ad.status!=='ELIGIBLE'||ad.userLock!==false||ad.adAttr?.useGroupBidAmt!==false||!bid(ad.adAttr?.bidAmt))throw Error('unavailable');
  // Time is the start of the complete read, so the executor's freshness fence
  // cannot accidentally treat a slow hierarchy traversal as freshly obtained.
  return {customerId:customer(claim.customerId),campaignId:claim.campaignId,groupId:claim.groupId,productId:claim.productId,groupCampaignId:group.nccCampaignId,productGroupId:ad.nccAdgroupId,productType:ad.type,campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:ad.adAttr.bidAmt,observedAt:started};
 };
}
