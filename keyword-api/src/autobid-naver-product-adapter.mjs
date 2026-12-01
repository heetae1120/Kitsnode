import {createHmac} from 'node:crypto';
import {readLimitedJson} from './limited-json.mjs';

// Server-only product transport. The injected caller owns authorization,
// durable intent, policy/limits and stop checks; this module is not an API
// route or scheduler. Writes remain OFF unless explicitly enabled.
const id=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const bid=v=>Number.isSafeInteger(v)&&v>=50&&v<=100000&&v%10===0;
const account=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const result=(status,reason)=>({status,reason,retry:'disabled'});
export function createNaverProductBidAdapter({apiKey,secretKey,customerId,enabled=false,fetcher=fetch,now=Date.now,verifyIntent=async()=>false}={}){
 if(!account(customerId)||![apiKey,secretKey].every(v=>typeof v==='string'&&/^[\x21-\x7e]+$/.test(v))||typeof fetcher!=='function'||typeof now!=='function'||typeof verifyIntent!=='function')throw Error('invalid_configuration');
 async function request(method,path,body){
  try{
   const time=now();if(!Number.isSafeInteger(time)||time<0)return null;
   const url=new URL(path,'https://api.searchad.naver.com');if(method==='PUT')url.searchParams.set('fields','adAttr');
   const signature=createHmac('sha256',secretKey).update(`${time}.${method}.${path}`).digest('base64');
   const response=await fetcher(url,{method,headers:{'X-Timestamp':String(time),'X-API-KEY':apiKey,'X-Customer':customerId,'X-Signature':signature,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(8000),redirect:'error'});
   if(!response.ok)return null;
   return await readLimitedJson(response,2_000_000);
  }catch{return null}
 }
 async function read(targetId,groupId){
  const x=await request('GET',`/ncc/ads/${targetId}`);
  if(!x||Array.isArray(x)||typeof x!=='object'||String(x.customerId)!==customerId||x.nccAdId!==targetId||x.nccAdgroupId!==groupId||x.type!=='SHOPPING_PRODUCT_AD'||typeof x.adAttr?.useGroupBidAmt!=='boolean'||!bid(x.adAttr?.bidAmt))return null;
  return {bid:x.adAttr.bidAmt,useGroupBid:x.adAttr.useGroupBidAmt};
 }
 return Object.freeze({async changeAndVerify({intentId,targetId,groupId,expectedBid,desiredBid}={}){
  if(enabled!==true)return result('blocked','disabled');
  if(!uuid(intentId)||!id(targetId,'nad')||!id(groupId,'grp')||!bid(expectedBid)||!bid(desiredBid))return result('blocked','invalid_input');
  const before=await read(targetId,groupId);
  if(!before)return result('blocked','read_unavailable');
  if(before.useGroupBid)return result('blocked','group_bid_conversion_required');
  if(before.bid!==expectedBid)return result('blocked','external_change');
  if(desiredBid===before.bid)return result('skipped','unchanged');
  // Must atomically consume this exact pending intent in durable storage. An
  // in-memory check is insufficient across workers or process restarts.
  try{if(await verifyIntent({intentId,customerId,targetId,groupId,expectedBid,desiredBid})!==true)return result('blocked','intent_unverified')}catch{return result('blocked','intent_unverified')}
  const sent=await request('PUT',`/ncc/ads/${targetId}`,{nccAdId:targetId,type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:desiredBid,useGroupBidAmt:false}});
  // A failed/ambiguous request must remain unknown even when a later GET
  // happens to show the requested value; no automatic replay is allowed.
  if(!sent||String(sent.customerId)!==customerId||sent.nccAdId!==targetId||sent.nccAdgroupId!==groupId||sent.type!=='SHOPPING_PRODUCT_AD'||sent.adAttr?.useGroupBidAmt!==false||sent.adAttr?.bidAmt!==desiredBid)return result('unconfirmed','write_result_unknown');
  const after=await read(targetId,groupId);
  if(!after||after.useGroupBid||after.bid!==desiredBid)return result('unconfirmed','verification_failed');
  // This observes a matching response and subsequent read; it is not a
  // provider-side atomic compare-and-swap or proof of rank.
  return {status:'observed_applied',previousBid:before.bid,appliedBid:after.bid,retry:'disabled'};
 }});
}
