// Isolated candidate: no real endpoint, provider statistics contract or route.
// All injected dependencies are trusted server-only. The DB importer must
// recheck both captured generations in its own transaction after the response.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const safeTime=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000-32400000;
const kstDay=x=>new Date(x+32400000).toISOString().slice(0,10);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
export function createStatCollector({enabled=false,loadBinding,createReader,fetchStatistics,verifyCoverage,importEvidence,now=Date.now,maxResponseMs}={}){
 if(enabled!==true)return Object.freeze({collect:async()=>({status:'disabled'})});
 if(![loadBinding,createReader,fetchStatistics,verifyCoverage,importEvidence,now].every(x=>typeof x==='function')||!Number.isSafeInteger(maxResponseMs)||maxResponseMs<=0)throw TypeError('invalid_dependencies');
 return Object.freeze({collect:async targetKey=>{
  if(!uuid(targetKey))return {status:'denied'};
  try{
   // Copy only trusted, server-loaded identity before any provider request.
   const loaded=await loadBinding(targetKey);
   if(!loaded||loaded.targetKey!==targetKey||!uuid(loaded.connectionId)||!uuid(loaded.connectionGeneration)||!uuid(loaded.grantGeneration)||!['product','keyword'].includes(loaded.kind)||!id(loaded.targetId,loaded.kind==='product'?'nad':'nkw')||!id(loaded.groupId,'grp')||typeof loaded.accountId!=='string'||!/^[1-9][0-9]{0,15}$/.test(loaded.accountId))return {status:'denied'};
   const binding=Object.freeze({targetKey,connectionId:loaded.connectionId,connectionGeneration:loaded.connectionGeneration,grantGeneration:loaded.grantGeneration,kind:loaded.kind,targetId:loaded.targetId,groupId:loaded.groupId,accountId:loaded.accountId});
   const start=now();if(!safeTime(start))return {status:'denied'};
   const reader=await createReader(binding);
   if(!reader||typeof reader.shoppingAds!=='function'||typeof reader.keywords!=='function')return {status:'denied'};
   const list=await (binding.kind==='product'?reader.shoppingAds(binding.groupId):reader.keywords(binding.groupId));
   if(!list?.ok||!Array.isArray(list.data))return {status:'denied'};
   // Reject duplicate IDs before considering account/group/type, including a
   // conflicting row from another account. No list completeness is inferred.
   const rows=list.data.filter(x=>x&&typeof x==='object'&&(binding.kind==='product'?x.nccAdId:x.nccKeywordId)===binding.targetId);
   if(rows.length!==1)return {status:'denied'};
   const row=rows[0],customer=(typeof row.customerId==='string'&&/^[1-9][0-9]{0,15}$/.test(row.customerId))?row.customerId:(Number.isSafeInteger(row.customerId)&&row.customerId>0?String(row.customerId):null);
   if(customer!==binding.accountId||row.nccAdgroupId!==binding.groupId)return {status:'denied'};
   if(binding.kind==='product' ? row.type!=='SHOPPING_PRODUCT_AD' : typeof row.keyword!=='string'||!row.keyword.trim())return {status:'denied'};
   const raw=await fetchStatistics(binding);
   const result=await verifyCoverage({binding,raw});
   const end=now();if(!safeTime(end)||end<start||end-start>maxResponseMs||!result||result.verified!==true||result.complete!==true||result.coverage!=='kst_day_start_to_cutoff'||result.targetId!==binding.targetId||result.kind!==binding.kind||result.accountId!==binding.accountId||result.connectionId!==binding.connectionId||result.connectionGeneration!==binding.connectionGeneration||result.grantGeneration!==binding.grantGeneration||result.currency!=='KRW'||!Number.isSafeInteger(result.spendWon)||result.spendWon<0||!safeTime(result.cutoffMs)||result.cutoffMs>end||kstDay(result.cutoffMs)!==kstDay(end))return {status:'denied'};
   const evidence=Object.freeze({...binding,day:kstDay(end),spendWon:result.spendWon,cutoffMs:result.cutoffMs,observedMs:end});
   return {status:await importEvidence(evidence)===true?'imported':'denied'};
  }catch{return {status:'denied'}}
 }});
}
