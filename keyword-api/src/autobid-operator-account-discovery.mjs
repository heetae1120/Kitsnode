import {createHmac} from 'node:crypto';
import {readLimitedJson} from './limited-json.mjs';

const numeric = value => typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value);
const id = value => numeric(value) ? value : Number.isSafeInteger(value) && value > 0 && numeric(String(value)) ? String(value) : null;
const secret = value => typeof value === 'string' && /^[\x21-\x7e]{1,8192}$/.test(value);
const name = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 100 && !/[\u0000-\u001f\u007f]/.test(value);
const roles = ['OWNER','MASTER','READ_ONLY'];
const fail = code => { throw Object.assign(new Error(code), {safeCode:code}); };
function inactive(detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) fail('invalid_response');
  for (const key of ['deleted','disabled']) if (detail[key] !== undefined && typeof detail[key] !== 'boolean') fail('invalid_response');
  if (detail.deletedAt != null && typeof detail.deletedAt !== 'string') fail('invalid_response');
  return detail.deleted === true || detail.disabled === true || !!detail.deletedAt;
}

/** Server-only, GET-only discovery of the central operator's provider access.
 * Source schema: searchad-apidoc/assets/json/atower.json. Access is not an
 * approved local binding or permission to execute bids. No renderer keys.
 */
export function createAutobidOperatorAccountDiscovery({enabled=false,getOperatorCredentials,fetcher,now=Date.now,timeoutMs=8000}={}) {
  if (enabled !== true) return async () => ({ok:false,code:'operator_discovery_disabled'});
  if (![getOperatorCredentials,fetcher,now].every(value=>typeof value==='function') || timeoutMs!==null&&(!Number.isInteger(timeoutMs) || timeoutMs<1 || timeoutMs>8000)) throw TypeError('invalid_dependencies');
  return async function discover({signal:external}={}) {
    const controller=new AbortController(), relay=()=>controller.abort(), timer=timeoutMs===null?undefined:setTimeout(()=>controller.abort(),timeoutMs);
    external?.addEventListener('abort',relay,{once:true});
    if (external?.aborted) controller.abort();
    const signal=controller.signal;
    let onAbort;
    const interrupted=new Promise((_,reject)=>{onAbort=()=>reject(Object.assign(new Error('cancelled'),{safeCode:external?.aborted?'cancelled':'timeout'}));signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)onAbort();});
    try {
      return await Promise.race([interrupted,(async()=>{
        if(signal.aborted) fail(external?.aborted?'cancelled':'timeout');
        let supplied;try{supplied=await getOperatorCredentials();}catch{fail('operator_configuration_required');}
        const credentials={apiKey:supplied?.apiKey,secretKey:supplied?.secretKey,principalCustomerId:supplied?.principalCustomerId};
        if(!secret(credentials.apiKey)||!secret(credentials.secretKey)||!numeric(credentials.principalCustomerId))fail('operator_configuration_required');
        let requests=0;
        const pages=async(path,consume)=>{
          for(let page=0;page<10;page++) {
            if(signal.aborted)fail(external?.aborted?'cancelled':'timeout');
            if(++requests>100)fail('pagination_limit');
            const timestamp=now();if(!Number.isSafeInteger(timestamp)||timestamp<0)fail('invalid_response');
            const url=new URL(path,'https://api.searchad.naver.com');url.searchParams.set('page',String(page));url.searchParams.set('size','100');
            let response;
            try{response=await fetcher(url,{method:'GET',headers:{'X-Timestamp':String(timestamp),'X-API-KEY':credentials.apiKey,'X-Customer':credentials.principalCustomerId,'X-Signature':createHmac('sha256',credentials.secretKey).update(`${timestamp}.GET.${path}`).digest('base64')},signal,redirect:'error',credentials:'omit',cache:'no-store'});}catch{fail(signal.aborted?(external?.aborted?'cancelled':'timeout'):'network_error');}
            if(!response?.ok)fail(response?.status===401||response?.status===403?'access_denied':response?.status===429?'rate_limited':'upstream_error');
            let data;try{data=await readLimitedJson(response,262144);}catch{fail('invalid_response');}
            if(signal.aborted)fail(external?.aborted?'cancelled':'timeout');
            if(!data||!Array.isArray(data.content)||data.content.length>100||typeof data.last!=='boolean'||data.number!==undefined&&data.number!==page||data.numberOfElements!==undefined&&data.numberOfElements!==data.content.length)fail('invalid_response');
            for(const row of data.content)consume(row);
            if(data.last)return;
          }
          fail('pagination_limit');
        };
        const accounts=new Map(), seenDirect=new Set(), managers=new Set(), seenManagers=new Set();
        const add=(row,source)=>{
          const adAccountId=id(row?.adAccountNo), customerId=id(source==='direct'?row?.adAccount?.masterCustomerId:row?.customerId), accountName=source==='direct'?row?.adAccount?.name:row?.adAccountName, role=source==='direct'?row?.roleName:row?.accountRole;
          if(!adAccountId||!customerId||!name(accountName)||!(source==='direct'?roles:['MASTER','READ_ONLY']).includes(role))fail('invalid_response');
          const item={adAccountId,customerId,name:accountName,role}, old=accounts.get(adAccountId);
          if(old && old.customerId!==customerId)fail('ambiguous_response');
          // Different access paths can carry different roles or names. Keep the
          // first (direct-first) label and the least privileged observed role.
          accounts.set(adAccountId,old?{...old,role:roles[Math.max(roles.indexOf(old.role),roles.indexOf(role))]}:item);
          if(accounts.size>100)fail('pagination_limit');
        };
        await pages('/ad-accounts',row=>{
          const accountId=id(row?.adAccountNo);if(!accountId)fail('invalid_response');
          if(seenDirect.has(accountId))fail('ambiguous_response');seenDirect.add(accountId);
          if(row.adAccount?.no!==undefined&&id(row.adAccount.no)!==accountId)fail('ambiguous_response');
          if(!inactive(row.adAccount))add(row,'direct');
        });
        await pages('/manager-accounts',row=>{
          const managerId=id(row?.managerAccountNo);if(!managerId||!roles.includes(row.roleName))fail('invalid_response');
          if(seenManagers.has(managerId))fail('ambiguous_response');seenManagers.add(managerId);
          if(row.managerAccount?.no!==undefined&&id(row.managerAccount.no)!==managerId)fail('ambiguous_response');
          if(!inactive(row.managerAccount)){managers.add(managerId);if(managers.size>20)fail('pagination_limit');}
        });
        for(const managerId of managers){const seen=new Set();await pages(`/manager-accounts/${managerId}/child-ad-accounts`,row=>{const accountId=id(row?.adAccountNo);if(seen.has(accountId))fail('ambiguous_response');seen.add(accountId);add(row,'child');});}
        return {ok:true,items:[...accounts.values()],nextCursor:null};
      })()]);
    } catch(error) {return {ok:false,code:error?.safeCode??'invalid_response'};}
    finally {clearTimeout(timer);external?.removeEventListener('abort',relay);signal.removeEventListener('abort',onAbort);controller.abort();}
  };
}
