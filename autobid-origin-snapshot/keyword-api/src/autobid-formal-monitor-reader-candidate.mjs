import {readLimitedJson} from './limited-json.mjs';
// Fixed endpoint: formal mock observation candidate, not live bidding health.
const url='https://bjpguxwqxlsteektkhwf.supabase.co/rest/v1/rpc/kits_formal_mock_health';
const ascii=x=>typeof x==='string'&&/^[\x21-\x7e]{1,2048}$/.test(x);
export function createFormalMockHealthReader({enabled=false,serviceKey,staleAfterSeconds,fetcher=fetch}={}){
 if(enabled!==true)return async()=>{throw Error('disabled')};
 if(!ascii(serviceKey)||!Number.isSafeInteger(staleAfterSeconds)||staleAfterSeconds<60||staleAfterSeconds>86400||typeof fetcher!=='function')throw TypeError('invalid_configuration');
 return async({signal}={})=>{
  const response=await fetcher(url,{method:'POST',headers:{'content-type':'application/json',apikey:serviceKey,authorization:`Bearer ${serviceKey}`},body:JSON.stringify({p_stale_after_seconds:staleAfterSeconds}),redirect:'error',cache:'no-store',signal});
  if(!response.ok)throw Error('health_unavailable');
  const value=await readLimitedJson(response,4096);
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('health_unavailable');
  return Object.fromEntries(['observedAt','lastStartedAt','stale','unfinished','failures24h'].map(k=>[k,value[k]]));
 };
}

// The host creates one invocation ID for each request; never share a mutable
// invocation across concurrent ticks and never accept it from external input.
export function createFormalMockObserver({serviceClient,invocationId}={}){
 if(typeof serviceClient?.rpc!=='function'||typeof invocationId!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(invocationId))throw TypeError('invalid_configuration');
 return async event=>{
  const {data,error}=await serviceClient.rpc('kits_formal_mock_observe',{p_invocation:invocationId,p_event:event?.event,p_status:event?.status??null,p_count:event?.count??null});
  if(error||data!==true)throw Error('observation_unavailable');
 };
}
