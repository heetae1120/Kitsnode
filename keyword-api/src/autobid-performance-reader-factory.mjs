import {createAccountResolver} from './naver-account-map.mjs';
import {createAutobidPerformanceReader} from './autobid-performance-reader.mjs';
const keys=['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration'];
const denied=()=>({status:'unavailable',reason:'access_denied'});
/** Credentials and account resolution remain server-only. Provider mappings
 * demonstrate read access only; no execution/budget capability is returned. */
export function createBoundPerformanceReaderFactory({enabled=false,resolveTarget,getOperatorCredentials,fetcher,now=Date.now}={}){
 if(enabled!==true)return async()=>null;
 if(![resolveTarget,getOperatorCredentials,fetcher,now].every(fn=>typeof fn==='function'))throw TypeError('invalid_dependencies');
 return async(binding,{actor,signal}={})=>{
  const expected=Object.freeze(Object.fromEntries(keys.map(key=>[key,binding?.[key]]))),trustedActor=Object.freeze({...actor});
  const current=async()=>{
   if(signal?.aborted)return false;
   const value=await resolveTarget({actor:trustedActor,connectionId:expected.connectionId,productId:expected.productId});
   return !signal?.aborted&&value&&keys.every(key=>value[key]===expected[key]);
  };
  const authorize=async()=>{
   try{
    if(!await current())return denied();
    const supplied=await getOperatorCredentials();
    const credentials={apiKey:supplied?.apiKey,secretKey:supplied?.secretKey,principalCustomerId:supplied?.principalCustomerId};
    if(![credentials.apiKey,credentials.secretKey].every(value=>typeof value==='string'&&value.length>0&&value.length<=8192&&/^[\x21-\x7e]+$/.test(value))||typeof credentials.principalCustomerId!=='string'||!/^[1-9][0-9]{0,15}$/.test(credentials.principalCustomerId))return {status:'unavailable',reason:'unavailable'};
    if(signal?.aborted)return denied();
    const transport=(url,options)=>{
     if(signal?.aborted)throw Error('cancelled');
     return fetcher(url,{...options,...(signal?{signal:options?.signal?AbortSignal.any([signal,options.signal]):signal}:{})});
    };
    const mapping=await createAccountResolver({...credentials,fetcher:transport,now,includeManagerAccounts:true})(expected.adAccountId);
    if(!mapping?.ok)return {status:'unavailable',reason:['access_denied','rate_limited','network_error'].includes(mapping?.code)?mapping.code:'upstream_error'};
    if(mapping.customerId!==expected.customerId||mapping.adAccountId!==expected.adAccountId||!['OWNER','MASTER','READ_ONLY'].includes(mapping.role)||!await current())return denied();
    return {status:'ready',reader:createAutobidPerformanceReader({enabled:true,apiKey:credentials.apiKey,secretKey:credentials.secretKey,customerId:expected.customerId,fetcher:transport,now})};
   }catch{return {status:'unavailable',reason:signal?.aborted?'network_error':'unavailable'};}
  };
  const read=async(kind,query)=>{
   if(query?.targetId!==expected.productId||signal?.aborted)return denied();
   try{
    const {reader,...status}=await authorize();
    if(!reader)return status;
    const result=await reader[kind]({targetId:expected.productId,date:query.date,...(signal?{signal}:{})});
    if(!await current())return denied();
    return result;
   }catch{return {status:'unavailable',reason:signal?.aborted?'network_error':'unavailable'};}
  };
  return Object.freeze({readHourly:query=>read('readHourly',query),readDaily:query=>read('readDaily',query),
    verifyCachedRead:async()=>{const {status,reason}=await authorize();return {status,reason};}});
 };
}
