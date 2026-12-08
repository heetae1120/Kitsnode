import {createHmac,randomUUID} from 'node:crypto';
import {readLimitedJson} from './limited-json.mjs';
/** Called only by an explicit Start, before a rule is prepared. Preserve the
 * effective group price; change only this ad's inheritance. The immutable
 * product operation ledger records intent before one PUT and a verified receipt.
 * An ambiguous PUT is never retried. A later Start may verify its observed result. */
export function createAutobidIndividualBidSetup({readObservation,journal,getOperatorCredentials,fetcher,now=Date.now}={}){
 if(![readObservation,journal,getOperatorCredentials,fetcher,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return async({actor,connectionId,productId,context,settings,signal}={})=>{
  const target={actor,connectionId,productId,context},active=()=>!signal?.aborted&&now()<actor.expiresAtMs;
  const error=code=>({ok:false,error:code});
  try{
   const pending=await journal({...target,action:'pending'});if(!Array.isArray(pending)||pending.length>1||!active())return error('individual_bid_setup_unavailable');
   let observed=await readObservation({context,signal});if(!observed||!active())return error('product_observation_unavailable');
   if(pending.length){
    const old=pending[0];if(observed.useGroupBid||observed.bid!==old.expectedBid)return error('individual_bid_setup_unconfirmed');
    return (await journal({...target,action:'finish',sourceId:old.sourceId,expectedBid:old.expectedBid,operationId:randomUUID()}))?.ok===true?{ok:true}:error('individual_bid_setup_unconfirmed');
   }
   if(!observed.useGroupBid)return {ok:true};
   const expectedBid=observed.bid;if(expectedBid<settings.minBid||expectedBid>settings.maxBid)return error('current_bid_outside_bounds');
   const record=await journal({...target,action:'begin',expectedBid,operationId:randomUUID()});if(!record||!active())return error('individual_bid_setup_unavailable');
   observed=await readObservation({context,signal});
   if(!observed||!observed.useGroupBid||observed.bid!==expectedBid||!active())return error('individual_bid_setup_unconfirmed');
   const creds=await getOperatorCredentials();if(!active()||!creds?.apiKey||!creds.secretKey)return error('individual_bid_setup_unavailable');
   if(!(await journal({...target,action:'verify',sourceId:record.sourceId,expectedBid}))?.ok||!active())return error('individual_bid_setup_unconfirmed');
   const timestamp=now(),path='/ncc/ads/'+productId,url=new URL(path,'https://api.searchad.naver.com');url.searchParams.set('fields','adAttr');
   const response=await fetcher(url,{method:'PUT',headers:{'X-Timestamp':String(timestamp),'X-API-KEY':creds.apiKey,'X-Customer':context.customerId,'X-Signature':createHmac('sha256',creds.secretKey).update(`${timestamp}.PUT.${path}`).digest('base64'),'Content-Type':'application/json'},body:JSON.stringify({nccAdId:productId,type:'SHOPPING_PRODUCT_AD',adAttr:{bidAmt:expectedBid,useGroupBidAmt:false}}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(8000)]):AbortSignal.timeout(8000),redirect:'error',credentials:'omit',cache:'no-store'});
   if(!response?.ok||!active())return error('individual_bid_setup_unconfirmed');
   const sent=await readLimitedJson(response,131072);
   if(String(sent.customerId)!==context.customerId||sent.nccAdId!==productId||sent.nccAdgroupId!==context.groupId||sent.type!=='SHOPPING_PRODUCT_AD'||sent.adAttr?.useGroupBidAmt!==false||sent.adAttr.bidAmt!==expectedBid)return error('individual_bid_setup_unconfirmed');
   const after=await readObservation({context,signal});if(!after||after.useGroupBid||after.bid!==expectedBid||!active())return error('individual_bid_setup_unconfirmed');
   return (await journal({...target,action:'finish',sourceId:record.sourceId,expectedBid,operationId:randomUUID()}))?.ok===true?{ok:true}:error('individual_bid_setup_unconfirmed');
  }catch{return error('individual_bid_setup_unconfirmed');}
 };
}
