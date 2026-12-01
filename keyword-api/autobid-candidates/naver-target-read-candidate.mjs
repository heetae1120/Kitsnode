import {createHmac} from 'node:crypto';
import {readLimitedJson} from './limited-json.mjs';

// Read-only server transport candidate for documented GET /ncc/targets.
// Targets may not describe every applicable bid adjustment, and an empty
// response is not proof that no adjustment exists. Never use as a live gate.
export function createNaverTargetReaderCandidate({apiKey,secretKey,customerId,fetcher=fetch,now=Date.now}={}){
 if(![apiKey,secretKey].every(x=>typeof x==='string'&&/^[\x21-\x7e]+$/.test(x))||!(/^[1-9][0-9]{0,15}$/.test(String(customerId)))||typeof fetcher!=='function'||typeof now!=='function')throw TypeError('invalid_configuration');
 return async function read(ownerId){
  if(typeof ownerId!=='string'||! /^(grp|nad)-[A-Za-z0-9-]{1,100}$/.test(ownerId))return {ok:false,reason:'invalid_owner'};
  const path='/ncc/targets',url=new URL(path,'https://api.searchad.naver.com');url.searchParams.set('ownerId',ownerId);
  const t=now();if(!Number.isSafeInteger(t)||t<=0)return {ok:false,reason:'invalid_clock'};
  const sig=createHmac('sha256',secretKey).update(`${t}.GET.${path}`).digest('base64');
  try{
   const response=await fetcher(url,{method:'GET',headers:{'X-Timestamp':String(t),'X-API-KEY':apiKey,'X-Customer':String(customerId),'X-Signature':sig},signal:AbortSignal.timeout(8000),redirect:'error',cache:'no-store'});
   if(!response.ok)return {ok:false,reason:'unavailable'};
   const data=await readLimitedJson(response,2000000);
   const type=x=>typeof x==='string'&&/^[A-Z_]{1,80}$/.test(x)?x:Number.isSafeInteger(x)&&x>=1&&x<=9999?`TYPE_${x}`:null;
   if(!Array.isArray(data)||data.length>1000||data.some(x=>!x||typeof x!=='object'||Array.isArray(x)||x.ownerId!==ownerId||type(x.targetTp)===null))return {ok:false,reason:'invalid_response'};
   // Only type counts are surfaced: the target payload is not stored or logged.
   const types=Object.create(null);for(const row of data){const k=type(row.targetTp);types[k]=(types[k]||0)+1;}
   return {ok:true,types,complete:false,effectiveCapVerified:false};
  }catch{return {ok:false,reason:'unavailable'}}
 };
}
