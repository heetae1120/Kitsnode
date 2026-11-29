import {QP_APPROVAL_POLICY_VERSION,QP_APPROVAL_POLICY_DIGEST} from './qp1000c-approval-policy.mjs';
const endpoint='https://bjpguxwqxlsteektkhwf.supabase.co/functions/v1/kitsnode-qp-approval-candidate';
const validToken=v=>typeof v==='string'&&/^[A-Za-z0-9._-]{1,8192}$/.test(v);
export function createQp1000cOwnerApprovalClient({enabled=false,fetcher=globalThis.fetch}={}){
 if(enabled!==true)return undefined;
 if(typeof fetcher!=='function')throw TypeError('invalid_client');
 return Object.freeze({async request(token,action,signal){
  if(!validToken(token)||!['approve','revoke','status'].includes(action)||!signal||signal.aborted)throw Error('invalid_request');
  const response=await fetcher(endpoint,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(action==='approve'?{action,accepted:true,policyVersion:QP_APPROVAL_POLICY_VERSION,policyDigest:QP_APPROVAL_POLICY_DIGEST}:{action}),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
  if(!response.ok)throw Error('outcome_unknown');
  const payload=await response.json();if(signal.aborted||!payload||!['approved','revoked','expired','not_approved','already_used'].includes(payload.status))throw Error('outcome_unknown');
  if(payload.status==='approved'&&(typeof payload.expiresAt!=='string'||!Number.isFinite(Date.parse(payload.expiresAt))))throw Error('outcome_unknown');
  return {status:payload.status,...(payload.status==='approved'?{expiresAt:payload.expiresAt}:{})};
 }});
}
