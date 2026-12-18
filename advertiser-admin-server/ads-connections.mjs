import {uuid,authOk,sameAuth} from './ads-read.mjs';
// Return only approved account identifiers, without exposing customer credentials,
// ownership evidence, binding hashes, private source rows or other companies.
export function createAdvertiserAdsConnections({verifySession,getCompanyAuthorization,listConnections,getAuthorization,now=Date.now}={}) {
 if (![verifySession,getCompanyAuthorization,listConnections,getAuthorization,now].every(f=>typeof f==='function')) throw TypeError('invalid_dependencies');
 const allowed=(x,user,company)=>x?.actorId===user && x.companyId===company && x.companyStatus==='active' && x.membershipStatus==='active' && x.canReadAds===true;
 return async input=>{
  const denied=()=>({status:'unavailable',reason:'access_denied'});
  if(!input || typeof input.accessToken!=='string' || !input.accessToken.length || input.accessToken.length>8192 || !uuid(input.companyId)) return {status:'unavailable',reason:'invalid_request'};
  try{
   const user=await verifySession(input.accessToken);if(!uuid(user?.id))return denied();
   const before=await getCompanyAuthorization({actorId:user.id,companyId:input.companyId});if(!allowed(before,user.id,input.companyId))return denied();
   const mappings=await listConnections({companyId:input.companyId,limit:101});
   if(!Array.isArray(mappings)||mappings.length>100)return {status:'unavailable',reason:'result_too_large'};
   const snapshots=[];
   for(const m of mappings){
    if(m?.companyId!==input.companyId || !uuid(m.connectionId) || snapshots.some(x=>x.id===m.connectionId)) return {status:'unavailable',reason:'invalid_response'};
    const binding=await getAuthorization({actorId:user.id,companyId:input.companyId,connectionId:m.connectionId});
    if(authOk(binding,user.id,input.companyId,m.connectionId,now()))snapshots.push({id:m.connectionId,binding});
   }
   if((await verifySession(input.accessToken))?.id!==user.id)return denied();
   if(!allowed(await getCompanyAuthorization({actorId:user.id,companyId:input.companyId}),user.id,input.companyId))return denied();
   for(const item of snapshots){const latest=await getAuthorization({actorId:user.id,companyId:input.companyId,connectionId:item.id});if(!authOk(latest,user.id,input.companyId,item.id,now())||!sameAuth(item.binding,latest))return denied();}
   return {status:'ok',connections:snapshots.map(x=>({connectionId:x.id}))};
  }catch{return {status:'unavailable',reason:'unavailable'};}
 };
}
