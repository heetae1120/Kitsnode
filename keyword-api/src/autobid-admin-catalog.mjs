// Unmounted, read-only candidate. Never pass credentials or account IDs from a
// renderer. `authorize` is a trusted server transaction that must independently
// recheck the active session, administrator registry, advertiser connection,
// delegated read permission and owner status, with a generation that changes on
// any administrator/session authority change; all administrators have equal
// access to every delegated advertiser (no personal assignment requirement).
// It returns binding metadata, not Naver credentials. `readerForBinding` must
// resolve the read-only credentials on the server from that binding.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const customer=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const rowCustomer=x=>typeof x==='string'?x:Number.isSafeInteger(x)?String(x):null;
const binding=(b,connectionId)=>b&&uuid(b.ownerId)&&b.connectionId===connectionId&&customer(b.customerId)&&Number.isSafeInteger(b.connectionRevision)&&b.connectionRevision>=0&&uuid(b.delegationGeneration)&&uuid(b.authorityGeneration)&&b.readAllowed===true;
const same=(a,b)=>a.ownerId===b.ownerId&&a.connectionId===b.connectionId&&a.customerId===b.customerId&&a.connectionRevision===b.connectionRevision&&a.delegationGeneration===b.delegationGeneration&&a.authorityGeneration===b.authorityGeneration&&b.readAllowed===true;
const fail=reason=>({ok:false,reason});
const label=x=>typeof x==='string'&&x.length<=160&&!/[\u0000-\u001f\u007f]/.test(x)?x:null;
const status=x=>typeof x==='string'&&/^[A-Z_]{1,50}$/.test(x)?x:null;
const bid=x=>Number.isSafeInteger(x)&&x>=0&&x<=1_000_000_000?x:null;
const groupFlag=x=>typeof x==='boolean'?x:null;
const unique=(rows,key)=>new Set(rows.map(x=>x[key])).size===rows.length;
const aborted=signal=>signal?.aborted===true;
async function waitFor(work,signal){
 if(aborted(signal))throw Error('aborted');
 if(!signal)return await work();
 let stop;const cancelled=new Promise((_,reject)=>{stop=()=>reject(Error('aborted'));signal.addEventListener('abort',stop,{once:true})});
 try{if(aborted(signal))throw Error('aborted');return await Promise.race([Promise.resolve().then(()=>{if(aborted(signal))throw Error('aborted');return work()}),cancelled])}finally{signal.removeEventListener('abort',stop)}
}
/** Read-only; cancellation stops dependent reads and discards in-flight results.
 * The delegated desktop catalog uses caller cancellation without an elapsed
 * deadline; independent readers retain their own default network deadlines.
 * This service does not prove provider pagination is complete. */
export function createAutobidAdminCatalog({enabled=false,verifySession,authorize,readerForBinding,onProductsVerified}={}){
 if(enabled!==true)return async()=>fail('disabled');
 if(![verifySession,authorize,readerForBinding].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 if(onProductsVerified!==undefined&&typeof onProductsVerified!=='function')throw TypeError('invalid_dependencies');
 return async(token,input,{signal}={})=>{
  if(aborted(signal))return fail('cancelled');
  const keys={bizmoney:['action','connectionId'],campaigns:['action','connectionId'],groups:['action','connectionId','campaignId'],products:['action','connectionId','campaignId','groupId'],keywords:['action','connectionId','campaignId','groupId']};
  let q;try{q={...input}}catch{return fail('invalid_input')}
  if(typeof token!=='string'||!/^[A-Za-z0-9._-]{1,8192}$/.test(token)||!Object.hasOwn(keys,q.action)||!exact(q,keys[q.action])||!uuid(q.connectionId)||(!['campaigns','bizmoney'].includes(q.action)&&!id(q.campaignId,'cmp'))||(['products','keywords'].includes(q.action)&&!id(q.groupId,'grp')))return fail('invalid_input');
  try{
   const verified=await waitFor(()=>verifySession(token),signal);if(!uuid(verified?.id)||!uuid(verified?.sessionId))return fail('unauthorized');
   const actor={id:verified.id,sessionId:verified.sessionId};
   const request=Object.freeze({actorId:actor.id,sessionId:actor.sessionId,connectionId:q.connectionId});
   const initial=await waitFor(()=>authorize(request),signal);if(!binding(initial,q.connectionId))return fail('unauthorized');
   const before=Object.freeze({ownerId:initial.ownerId,connectionId:initial.connectionId,customerId:initial.customerId,connectionRevision:initial.connectionRevision,delegationGeneration:initial.delegationGeneration,authorityGeneration:initial.authorityGeneration,readAllowed:true});
   const reader=await waitFor(()=>readerForBinding({...before},{signal}),signal);
   if(!reader||!['campaigns','adgroups','shoppingAds','keywords'].every(k=>typeof reader[k]==='function'))return fail('unavailable');
   const list=async(method,...args)=>{const r=await waitFor(()=>reader[method](...args),signal);if(!r?.ok||!Array.isArray(r.data)||r.data.length>10000)throw Error('upstream');return r.data};
   if(q.action==='bizmoney'){
    const balance=await waitFor(()=>reader.bizmoney(),signal);
    if(!balance?.ok||!(Number.isFinite(balance.amount)&&Math.abs(Number(balance.amount))<=Number.MAX_SAFE_INTEGER))return fail('unavailable');
    const verifiedAgain=await waitFor(()=>verifySession(token),signal);
    const authorizedAgain=await waitFor(()=>authorize(request),signal);
    if(verifiedAgain?.id!==actor.id||verifiedAgain?.sessionId!==actor.sessionId||
       !binding(authorizedAgain,q.connectionId)||!same(before,authorizedAgain))return fail('authorization_changed');
    return {ok:true,amount:balance.amount};
   }
   const cmp=await list('campaigns');
   if(cmp.some(x=>!x||!id(x.nccCampaignId,'cmp')||rowCustomer(x.customerId)!==before.customerId)||!unique(cmp,'nccCampaignId'))return fail('invalid_response');
   let items;
   if(q.action==='campaigns')items=cmp.map(x=>({id:x.nccCampaignId,name:label(x.name),status:status(x.status),...(status(x.statusReason)?{statusReason:status(x.statusReason)}:{}),type:status(x.campaignTp)}));
   else{
    if(!cmp.some(x=>x.nccCampaignId===q.campaignId))return fail('not_found');
    const groups=await list('adgroups',q.campaignId);
    if(groups.some(x=>!x||!id(x.nccAdgroupId,'grp')||rowCustomer(x.customerId)!==before.customerId||x.nccCampaignId!==q.campaignId)||!unique(groups,'nccAdgroupId'))return fail('invalid_response');
    if(q.action==='groups')items=groups.map(x=>({id:x.nccAdgroupId,name:label(x.name),status:status(x.status),...(status(x.statusReason)?{statusReason:status(x.statusReason)}:{}),type:status(x.adgroupType),bid:bid(x.bidAmt)}));
    else{
     const group=groups.find(x=>x.nccAdgroupId===q.groupId);if(!group)return fail('not_found');
     if(q.action==='products'&&group.adgroupType!=='SHOPPING'||q.action==='keywords'&&group.adgroupType!=='WEB_SITE')return fail('not_found');
     const data=await list(q.action==='products'?'shoppingAds':'keywords',q.groupId);
     const rows=q.action==='products'?data.filter(x=>x?.type==='SHOPPING_PRODUCT_AD'):data;
     const key=q.action==='products'?'nccAdId':'nccKeywordId',prefix=q.action==='products'?'nad':'nkw';
     if(rows.some(x=>!x||!id(x[key],prefix)||rowCustomer(x.customerId)!==before.customerId||x.nccAdgroupId!==q.groupId)||!unique(rows,key))return fail('invalid_response');
     items=rows.map(x=>{const attr=q.action==='products'?x.adAttr:x,usesGroup=groupFlag(attr?.useGroupBidAmt),individualBid=usesGroup===false?bid(attr?.bidAmt):null,groupBid=usesGroup===true?bid(group.bidAmt):null;return {id:x[key],name:label(q.action==='products'?(x.referenceData?.productName??x.referenceData?.productTitle):x.keyword),status:status(x.status),...(status(x.statusReason)?{statusReason:status(x.statusReason)}:{}),useGroupBid:usesGroup,individualBid,groupBid,effectiveBid:usesGroup===true?groupBid:usesGroup===false?individualBid:null}});
    }
   }
   if(items.length>1000)return fail('too_many_results');
   const current=await waitFor(()=>verifySession(token),signal);if(current?.id!==actor.id||current?.sessionId!==actor.sessionId)return fail('unauthorized');
   const after=await waitFor(()=>authorize(request),signal);if(!binding(after,q.connectionId)||!same(before,after))return fail('authorization_changed');
   if(aborted(signal))return fail('cancelled');
   if(q.action==='products'&&onProductsVerified){
    if(await waitFor(()=>onProductsVerified({actor:{...actor},binding:{...before},campaignId:q.campaignId,groupId:q.groupId,productIds:items.map(x=>x.id)}),signal)!==true)return fail('unavailable');
    const finalActor=await waitFor(()=>verifySession(token),signal),finalBinding=await waitFor(()=>authorize(request),signal);
    if(finalActor?.id!==actor.id||finalActor?.sessionId!==actor.sessionId||!binding(finalBinding,q.connectionId)||!same(before,finalBinding))return fail('authorization_changed');
   }
   return {ok:true,items,complete:'unknown'};
  }catch{return fail(aborted(signal)?'cancelled':'unavailable')}
 };
}
