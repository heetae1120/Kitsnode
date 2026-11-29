const endpoint='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1/kitsnode-qp-once-candidate';
const validToken=v=>typeof v==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(v);
const statuses=new Set(['restored','blocked','forward_unconfirmed','restore_blocked','restore_unconfirmed','unconfirmed','audit_unconfirmed']);
// Fixed one-attempt endpoint; never retries or accepts target/amount from UI.
export function createQp1000cOneShotClient({enabled=false,fetcher=globalThis.fetch}={}){
 if(enabled!==true)return undefined;
 if(typeof fetcher!=='function')throw TypeError('invalid_client');
 return Object.freeze({async execute(token,signal){
  if(!validToken(token)||!signal||signal.aborted)throw Error('invalid_request');
  const response=await fetcher(endpoint,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:'{}',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
  if(!response.ok)throw Error('outcome_unknown');
  const payload=await response.json();if(signal.aborted||!payload||!statuses.has(payload.status)||payload.retry!=='disabled')throw Error('outcome_unknown');
  return {status:payload.status,retry:'disabled'};
 }});
}
