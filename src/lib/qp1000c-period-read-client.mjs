// Read-only diagnostic candidate. Never stores or logs the bearer token.
const endpoint='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1/kitsnode-qp-period-candidate';
const date=v=>v===null||(typeof v==='string'&&v.length<=40&&Number.isFinite(Date.parse(v)));
export async function readQpPeriod({token,signal,fetcher=globalThis.fetch}={}){
 if(typeof token!=='string'||!/^[A-Za-z0-9._-]{1,8192}$/.test(token)||!signal||signal.aborted||typeof fetcher!=='function')throw Error('invalid_request');
 const response=await fetcher(endpoint,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:'{}',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
 if(!response.ok||signal.aborted)throw Error('unavailable');const data=await response.json();
 if(signal.aborted||!data||data.execution!=='disabled'||![true,false,null].includes(data.usePeriod)||!date(data.periodStart)||!date(data.periodEnd)||!(data.status===null||typeof data.status==='string'&&/^[A-Z_]{1,50}$/.test(data.status))||![true,false,null].includes(data.userLock)||typeof data.observedAt!=='string'||!Number.isFinite(Date.parse(data.observedAt)))throw Error('invalid_response');
 return {usePeriod:data.usePeriod,periodStart:data.periodStart,periodEnd:data.periodEnd,status:data.status,userLock:data.userLock,observedAt:data.observedAt};
}
