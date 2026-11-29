import {SHOPPING_SHADOW_POLICY} from './shopping-shadow-consent-policy.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const amount=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
const draft=x=>x&&amount(x.referenceBid)&&amount(x.minBid)&&amount(x.maxBid)&&x.minBid<=x.maxBid&&Number.isSafeInteger(x.maxChange)&&x.maxChange>=10&&x.maxChange<=100000&&x.maxChange%10===0;
// Explicit build-time destination only; absent/invalid configuration remains OFF.
export function createMemoryShadowClient({enabled=false,url,fetcher=globalThis.fetch}={}){
 if(!enabled||typeof url!=='string'||typeof fetcher!=='function')return undefined;
 let endpoint;try{endpoint=new URL(url)}catch{return undefined}
 if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||endpoint.pathname!=='/shopping-ephemeral-shadow'||endpoint.hostname==='localhost'||/^[\d.]+$/.test(endpoint.hostname)||endpoint.hostname.includes(':'))return undefined;
 return Object.freeze({async request({token,action,instanceId,operationId,revision,rule,signal}={}){
  if(typeof token!=='string'||!/^[A-Za-z0-9._-]{1,8192}$/.test(token)||!signal||signal.aborted||!['status','operationStatus','consent','save','start','stop','revoke'].includes(action))return {ok:false,reason:'invalid'};
  if(action!=='status'&&(!uuid(instanceId)||!uuid(operationId)))return {ok:false,reason:'invalid'};
  if(['save','start','consent'].includes(action)&&(!Number.isSafeInteger(revision)||revision<0))return {ok:false,reason:'invalid'};
  if(action==='save'&&!draft(rule))return {ok:false,reason:'invalid'};
  const common={action,instanceId,operationId};
  const body=action==='status'?{action}:action==='consent'?{...common,accepted:true,policyVersion:SHOPPING_SHADOW_POLICY.version,policyHash:SHOPPING_SHADOW_POLICY.sha256,expectedRevision:revision}:action==='save'?{...common,...rule,expectedRevision:revision}:action==='start'?{...common,expectedRevision:revision}:common;
  try{const response=await fetcher(endpoint.href,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
   if(!response.ok)return {ok:false,reason:response.status===410?'expired':'unavailable'};
   const data=await response.json(),urgent=['stop','revoke'].includes(action);if(data?.ok!==true||data.mode!=='memory'||data.execution!=='disabled'||!uuid(data.instanceId)||!Number.isSafeInteger(data.expiresAt)||typeof data.consent!=='boolean'||!['running','stopped'].includes(data.state)||!Number.isSafeInteger(data.revision)||data.revision<0||(data.rule!==null&&!draft(data.rule))||!(amount(data.currentBid)||(urgent&&data.currentBid===null))||(data.proposal!==null&&!amount(data.proposal))||(urgent&&typeof data.operationRecorded!=='boolean')||(action==='operationStatus'&&!['unknown','completed'].includes(data.operation))||(!['status','operationStatus'].includes(action)&&data.applied!==true))throw Error('invalid_response');
   return {ok:true,data};
  }catch{return {ok:false,reason:action==='status'||action==='operationStatus'?'unavailable':'uncertain'}}
 }});
}
