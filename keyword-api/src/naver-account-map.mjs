import {createHmac} from 'node:crypto';
import {readLimitedJson} from './limited-json.mjs';
import {createAutobidOperatorAccountDiscovery} from './autobid-operator-account-discovery.mjs';
const numeric = value => typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value);
const providerId = value => numeric(value) ? value : Number.isSafeInteger(value) && value > 0 && numeric(String(value)) ? String(value) : null;

/** Resolve a Naver Ads account number to its SearchAd customer ID.
 * Read access demonstrates Naver API access, not ownership by a KITSNODE user.
 * No route should expose the result without an independently approved binding.
 */
export function createAccountResolver({apiKey, secretKey, principalCustomerId, fetcher=fetch, now=Date.now, includeManagerAccounts=false, timeoutMs=8000}) {
  if (![apiKey,secretKey].every(v=>typeof v==='string' && /^[\x21-\x7e]+$/.test(v)) || !numeric(principalCustomerId) || timeoutMs!==null&&(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>8000)) throw new Error('invalid_configuration');
  const resolveDirect = async function resolve(adAccountId, {signal}={}) {
    if (!numeric(adAccountId)) return {ok:false,code:'invalid_target'};
    const path='/ad-accounts';
    for(let page=0;page<10;page++) {
      if(signal?.aborted)return {ok:false,code:'cancelled'};
      const time=String(now()), url=new URL(path,'https://api.searchad.naver.com');
      url.searchParams.set('page',String(page)); url.searchParams.set('size','100');
      const signature=createHmac('sha256',secretKey).update(`${time}.GET.${path}`).digest('base64');
      let response;
      const deadline=timeoutMs===null?undefined:AbortSignal.timeout(timeoutMs);
      const requestSignal=signal&&deadline?AbortSignal.any([signal,deadline]):signal??deadline;
      try {response=await fetcher(url,{method:'GET',headers:{'X-Timestamp':time,'X-API-KEY':apiKey,'X-Customer':principalCustomerId,'X-Signature':signature},...(requestSignal?{signal:requestSignal}:{}),redirect:'error'});}
      catch {return {ok:false,code:signal?.aborted?'cancelled':'network_error'};}
      if(signal?.aborted)return {ok:false,code:'cancelled'};
      if(!response.ok) return {ok:false,code:response.status===401||response.status===403?'access_denied':response.status===429?'rate_limited':'upstream_error'};
      let data;
      try {data=await readLimitedJson(response);} catch{return {ok:false,code:'invalid_response'};}
      if(!data || !Array.isArray(data.content) || data.content.length>100 || typeof data.last!=='boolean') return {ok:false,code:'invalid_response'};
      if(data.content.some(row=>!providerId(row?.adAccountNo)))return {ok:false,code:'invalid_response'};
      const matches=data.content.filter(row=>providerId(row?.adAccountNo)===adAccountId);
      if(matches.length>1) return {ok:false,code:'ambiguous_response'};
      if(matches.length===1) {
        const match=matches[0], detail=match.adAccount, customerId=providerId(detail?.masterCustomerId);
        if(!customerId || !['OWNER','MASTER','READ_ONLY'].includes(match.roleName)
          || ['deleted','disabled'].some(key=>detail[key]!==undefined&&typeof detail[key]!=='boolean')
          || detail.deletedAt!=null&&typeof detail.deletedAt!=='string') return {ok:false,code:'invalid_response'};
        if(detail.no!==undefined&&providerId(detail.no)!==adAccountId)return {ok:false,code:'ambiguous_response'};
        if(detail.deleted!==true&&detail.disabled!==true&&!detail.deletedAt)return {ok:true,adAccountId,customerId,role:match.roleName};
      }
      if(data.last) return {ok:false,code:'not_accessible'};
    }
    return {ok:false,code:'pagination_limit'};
  };
  if(includeManagerAccounts!==true)return resolveDirect;
  const discover=createAutobidOperatorAccountDiscovery({enabled:true,getOperatorCredentials:async()=>({apiKey,secretKey,principalCustomerId}),fetcher,now,timeoutMs});
  return async function resolve(adAccountId, {signal}={}) {
    if(signal?.aborted)return {ok:false,code:'cancelled'};
    const direct=await resolveDirect(adAccountId,{signal});
    if(signal?.aborted)return {ok:false,code:'cancelled'};
    if(direct.ok||direct.code!=='not_accessible')return direct;
    const result=await discover({signal});
    if(!result.ok)return result;
    const match=result.items.find(item=>item.adAccountId===adAccountId);
    return match?{ok:true,adAccountId:match.adAccountId,customerId:match.customerId,role:match.role}:{ok:false,code:'not_accessible'};
  };
}
