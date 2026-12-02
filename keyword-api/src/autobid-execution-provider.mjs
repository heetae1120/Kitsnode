import {createHmac} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
import {calculateTimedBidProposal} from './autobid-core-decision.mjs';
import {createAutobidDailySpendReader} from './autobid-daily-spend-reader.mjs';

const KST=32400000,MAX_TIME=8640000000000000-KST;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const account=x=>numeric(x)?x:Number.isSafeInteger(x)&&x>0?String(x):null;
const amount=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=MAX_TIME;
const secret=x=>typeof x==='string'&&/^[\x21-\x7e]{1,8192}$/.test(x);
const bindingKeys=['ruleId','connectionId','ownerId','customerId','adAccountId','connectionRevision','connectionGeneration','delegationGeneration','adminRegistryVersion','campaignId','groupId','productId'];
const claimKeys=['attemptId','ruleId','slotId','ruleVersion','slotMs','connectionId','connectionGeneration','delegationGeneration','customerId','campaignId','groupId','productId','confirmedBid','minBid','maxBid','maxChange','windowMaxBid','windows','windowStartsAtMs','windowEndsAtMs','singleWriterAgreement'];
const snapshotKeys=['customerId','campaignId','groupId','productId','groupCampaignId','productGroupId','productType','campaignActive','groupActive','productActive','naverAutoBidInactive','useGroupBid','bid','observedAt'];
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const fingerprint=x=>JSON.stringify(canonical(x));
const subset=(value,keys)=>Object.fromEntries(keys.map(k=>[k,value?.[k]]));
const freeze=x=>{if(x&&typeof x==='object'){for(const value of Object.values(x))freeze(value);Object.freeze(x);}return x;};
const validBinding=x=>x&&['ruleId','connectionId','ownerId','connectionGeneration','delegationGeneration'].every(k=>uuid(x[k]))&&numeric(x.customerId)&&numeric(x.adAccountId)&&Number.isSafeInteger(x.connectionRevision)&&x.connectionRevision>=1&&Number.isSafeInteger(x.adminRegistryVersion)&&x.adminRegistryVersion>=0&&id(x.campaignId,'cmp')&&id(x.groupId,'grp')&&id(x.productId,'nad');
const receipt=Symbol('execution_provider_observation');
const contract='naver_npla_average_position_bid_id_v1';

async function json(response,signal){
 const reader=response.body?.getReader();if(!reader)throw Error('provider_unavailable');const chunks=[];let size=0;
 const cancel=()=>{try{Promise.resolve(reader.cancel()).catch(()=>{});}catch{}};
 signal.addEventListener('abort',cancel,{once:true});
 try{for(;;){if(signal.aborted)throw Error('cancelled');const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>131072)throw Error('provider_unavailable');chunks.push(item.value);}if(signal.aborted)throw Error('cancelled');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
 finally{signal.removeEventListener('abort',cancel);cancel();try{reader.releaseLock();}catch{}}
}

/** Concrete server-only observation and model provider. It has no ad mutation
 * transport, route, timer or DB authority. Statistical estimates remain model
 * outputs; neither their source-model age nor achieved rank is verified. */
export function createAutobidExecutionProvider({enabled=false,estimatePolicy='strict',estimateDeviceBindingPolicy='provider_echo',resolveBinding,getOperatorCredentials,fetcher,now=Date.now,timeoutMs=8000}={}){
 if(enabled!==true)return Object.freeze({read:async()=>null,estimate:async()=>null,verifyEstimateBasis:async()=>false,verifyFinalBidLimit:async()=>false,refreshTarget:async()=>null});
 if(!['strict','naver_average_position_bid_v1'].includes(estimatePolicy)||!['provider_echo','reviewed_request_contract'].includes(estimateDeviceBindingPolicy)||![resolveBinding,getOperatorCredentials,fetcher,now].every(f=>typeof f==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>8000)throw TypeError('invalid_dependencies');
 const snapshots=new WeakMap(),quotes=new Map();let previous=-1,clockFailed=false;
 const clock=()=>{let value;try{value=now();}catch{clockFailed=true;return null;}if(!stamp(value)||value<previous)clockFailed=true;if(clockFailed)return null;previous=value;return value;};
 const requireClock=()=>{const value=clock();if(value===null)throw Error('clock_unavailable');return value;};
 const bound=async(work,external)=>{
  if(external!==undefined&&!(external instanceof AbortSignal))return null;
  const controller=new AbortController(),signal=controller.signal,relay=()=>controller.abort();external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();
  const timer=setTimeout(()=>controller.abort(),timeoutMs),cancelled=new Promise(resolve=>{const abort=()=>resolve(null);if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});});
  try{return await Promise.race([Promise.resolve().then(()=>signal.aborted?null:work(signal)),cancelled]);}catch{return null;}
  finally{clearTimeout(timer);external?.removeEventListener('abort',relay);controller.abort();}
 };
 const credentials=async signal=>{const value=await getOperatorCredentials({signal});if(signal.aborted||!secret(value?.apiKey)||!secret(value?.secretKey)||!numeric(value?.principalCustomerId))throw Error('credentials_unavailable');return {apiKey:value.apiKey,secretKey:value.secretKey,principalCustomerId:value.principalCustomerId};};
 const call=async(creds,method,path,customerId,signal,{query,body}={})=>{
  if(signal.aborted)throw Error('cancelled');const timestamp=requireClock(),url=new URL(path,'https://api.searchad.naver.com');for(const [key,value] of Object.entries(query??{}))url.searchParams.set(key,value);
  const response=await fetcher(url,{method,headers:{'X-Timestamp':String(timestamp),'X-API-KEY':creds.apiKey,'X-Customer':customerId,'X-Signature':createHmac('sha256',creds.secretKey).update(`${timestamp}.${method}.${path}`).digest('base64'),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal,redirect:'error',credentials:'omit',cache:'no-store'});
  if(signal.aborted||response?.status!==200||response.redirected===true)throw Error('provider_unavailable');
  if(response.url){const actual=new URL(response.url);if(actual.origin!==url.origin||actual.pathname!==url.pathname)throw Error('provider_unavailable');}
  const payload=await json(response,signal);requireClock();return {payload,timestamp};
 };
 const mapping=async(creds,binding,signal)=>{
  for(let page=0;page<10;page++){
   const {payload}=await call(creds,'GET','/ad-accounts',creds.principalCustomerId,signal,{query:{page:String(page),size:'100'}});
   if(!payload||!Array.isArray(payload.content)||payload.content.length>100||typeof payload.last!=='boolean')throw Error('mapping_unverified');
   const matches=payload.content.filter(row=>account(row?.adAccountNo)===binding.adAccountId);if(matches.length>1)throw Error('mapping_unverified');
   if(matches.length){if(account(matches[0].adAccount?.masterCustomerId)!==binding.customerId||!['OWNER','MASTER'].includes(matches[0].roleName))throw Error('mapping_unverified');return;}
   if(payload.last)break;
  }
  throw Error('mapping_unverified');
 };
 const hierarchy=async(creds,binding,signal)=>{
  await mapping(creds,binding,signal);
  const campaign=(await call(creds,'GET','/ncc/campaigns/'+binding.campaignId,binding.customerId,signal)).payload;
  const group=(await call(creds,'GET','/ncc/adgroups/'+binding.groupId,binding.customerId,signal)).payload;
  const ad=(await call(creds,'GET','/ncc/ads/'+binding.productId,binding.customerId,signal)).payload;
  const active=value=>value?.status==='ELIGIBLE'&&value.userLock===false&&(value.delFlag===undefined||value.delFlag===false)&&(value.enable===undefined||value.enable===true);
  if(account(campaign?.customerId)!==binding.customerId||campaign.nccCampaignId!==binding.campaignId||campaign.campaignTp!=='SHOPPING'||!active(campaign)||account(group?.customerId)!==binding.customerId||group.nccCampaignId!==binding.campaignId||group.nccAdgroupId!==binding.groupId||group.adgroupType!=='SHOPPING'||!active(group)||group.autobidStrategy?.isAutobidActive!==false||group.autobidStrategy.customerId!==undefined&&account(group.autobidStrategy.customerId)!==binding.customerId||group.autobidStrategy.autobidTargetId!==undefined&&group.autobidStrategy.autobidTargetId!==binding.groupId||group.autobidStrategy.autobidTargetType!==undefined&&group.autobidStrategy.autobidTargetType!=='GRP'||account(ad?.customerId)!==binding.customerId||ad.nccAdgroupId!==binding.groupId||ad.nccAdId!==binding.productId||ad.type!=='SHOPPING_PRODUCT_AD'||!active(ad)||ad.adAttr?.useGroupBidAmt!==false||!amount(ad.adAttr?.bidAmt))throw Error('target_unverified');
  return {customerId:binding.customerId,campaignId:binding.campaignId,groupId:binding.groupId,productId:binding.productId,groupCampaignId:group.nccCampaignId,productGroupId:ad.nccAdgroupId,productType:ad.type,campaignActive:true,groupActive:true,productActive:true,naverAutoBidInactive:true,useGroupBid:false,bid:ad.adAttr.bidAmt,observedAt:requireClock()};
 };
 const claimHash=c=>fingerprint(subset(c,claimKeys));
 const claimValid=c=>c&&['attemptId','ruleId','slotId','connectionId','connectionGeneration','delegationGeneration'].every(k=>uuid(c[k]))&&numeric(c.customerId)&&id(c.campaignId,'cmp')&&id(c.groupId,'grp')&&id(c.productId,'nad')&&Number.isSafeInteger(c.ruleVersion)&&c.ruleVersion>=0&&stamp(c.slotMs)&&c.slotMs%600000===0&&[c.confirmedBid,c.minBid,c.maxBid,c.windowMaxBid].every(amount)&&c.minBid<=c.maxBid&&Number.isSafeInteger(c.maxChange)&&c.maxChange>=10&&c.maxChange<=100000&&c.maxChange%10===0&&stamp(c.windowStartsAtMs)&&stamp(c.windowEndsAtMs)&&c.windowStartsAtMs<c.windowEndsAtMs&&c.singleWriterAgreement===true&&validTimeWindows(c.windows,c.minBid,c.maxBid);
 const matchesClaim=(binding,c)=>validBinding(binding)&&['ruleId','connectionId','connectionGeneration','delegationGeneration','customerId','campaignId','groupId','productId'].every(k=>binding[k]===c[k]);
 const currentBinding=async(c,signal)=>{const value=await resolveBinding(c,{signal});if(signal.aborted||!matchesClaim(value,c))throw Error('binding_unavailable');return freeze(subset(value,bindingKeys));};
 const currentWindow=(c,t)=>{
  if(!claimValid(c)||!stamp(t)||t<c.slotMs||t-c.slotMs>=600000)return null;
  const local=new Date(t+KST),day=(local.getUTCDay()+6)%7,minute=local.getUTCHours()*60+local.getUTCMinutes(),start=Date.parse(local.toISOString().slice(0,10)+'T00:00:00Z')-KST;
  const w=c.windows.find(x=>x.day===day&&x.startMinute<=minute&&minute<x.endMinute);
  return w&&w.maxBid===c.windowMaxBid&&c.windowStartsAtMs===start+w.startMinute*60000&&c.windowEndsAtMs===start+w.endMinute*60000?w:null;
 };
 const snapshotReceipt=(c,s)=>{
  const t=clock(),saved=snapshots.get(s?.[receipt]);if(t===null||!saved||!claimValid(c)||!currentWindow(c,t)||saved.claim!==claimHash(c)||saved.snapshot!==fingerprint(subset(s,snapshotKeys))||t-s.observedAt>30000||s.observedAt>t)return null;return saved;
 };
 const read=(claim,{signal}={})=>bound(async cancelled=>{
  if(!claimValid(claim)||!currentWindow(claim,requireClock()))return null;
  const context=await currentBinding(claim,cancelled),creds=await credentials(cancelled),snapshot=await hierarchy(creds,context,cancelled),latest=await currentBinding(claim,cancelled);
  if(!isDeepStrictEqual(latest,context)||!currentWindow(claim,requireClock()))return null;
  const token=Object.freeze({});snapshots.set(token,{claim:claimHash(claim),binding:context,snapshot:fingerprint(snapshot)});return Object.freeze({...snapshot,[receipt]:token});
 },signal);
 const parseEstimate=(payload,{targetId,device,position,timestamp,customerId})=>{
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||payload.device!==undefined&&payload.device!==device||payload.customerId!==undefined&&account(payload.customerId)!==customerId)return null;
  const items=Object.hasOwn(payload,'items'),estimates=Object.hasOwn(payload,'estimate'),single=Object.hasOwn(payload,'nccAdId')||Object.hasOwn(payload,'key');
  if(Number(items)+Number(estimates)+Number(single)!==1)return null;
  const rows=items?payload.items:estimates?payload.estimate:[payload];if(!Array.isArray(rows)||rows.length!==1)return null;
  const row=rows[0];if(!row||typeof row!=='object'||Array.isArray(row)||row.nccAdId!==undefined&&row.nccAdId!==targetId||row.key!==undefined&&row.key!==targetId||row.nccAdId===undefined&&row.key===undefined||row.position!==position||row.device!==undefined&&row.device!==device||row.customerId!==undefined&&account(row.customerId)!==customerId||!amount(row.bid))return null;
  const echoed=payload.device===device||row.device===device;
  if(!echoed&&estimateDeviceBindingPolicy!=='reviewed_request_contract')return null;
  return freeze({ok:true,kind:'product',targetId,device,position,bid:row.bid,fetchedAt:timestamp,deviceEchoed:echoed,...(!echoed?{requestDeviceBound:true,sourceContract:contract}:{}),execution:'disabled'});
 };
 const decision=(c,s,q,t)=>calculateTimedBidProposal({enabled:true,running:true,rule:{productId:c.productId,timezone:'Asia/Seoul',minBid:c.minBid,maxBid:c.maxBid,maxChange:c.maxChange,windows:c.windows},nowMs:t,currentBid:s.bid,pcEstimate:q.pc,mobileEstimate:q.mobile,estimateDeviceBindingPolicy});
 const estimate=({claim,snapshot,signal}={})=>bound(async cancelled=>{
  if(estimatePolicy!=='naver_average_position_bid_v1')return null;const observed=snapshotReceipt(claim,snapshot),t=requireClock(),window=currentWindow(claim,t);if(!observed||!window)return null;
  const context=await currentBinding(claim,cancelled);if(!isDeepStrictEqual(context,observed.binding))return null;const creds=await credentials(cancelled);await mapping(creds,context,cancelled);
  const values={};for(const [key,device,position] of [['pc','PC',window.pcRank],['mobile','MOBILE',window.mobileRank]]){
   const answer=await call(creds,'POST','/npla-estimate/average-position-bid/id',context.customerId,cancelled,{body:{device,items:[{key:context.productId,position}]}});
   values[key]=parseEstimate(answer.payload,{targetId:context.productId,device,position,timestamp:answer.timestamp,customerId:context.customerId});if(!values[key])return null;
  }
  const latest=await currentBinding(claim,cancelled),finished=requireClock();if(!isDeepStrictEqual(context,latest)||!snapshotReceipt(claim,snapshot))return null;
  const output=freeze(values);for(const [key,value] of quotes)if(finished-value.created>300000)quotes.delete(key);if(quotes.size>=1000)quotes.delete(quotes.keys().next().value);
  quotes.set(claim.attemptId,{claim:claimHash(claim),binding:context,bid:snapshot.bid,created:finished,quote:output});return output;
 },signal);
 const verified=async(input,signal,refreshRemote=false)=>{
  const {claim,snapshot,proposal,phase}=input??{};if(estimatePolicy!=='naver_average_position_bid_v1'||!['proposal','before_send','before_write'].includes(phase))return false;
  const observed=snapshotReceipt(claim,snapshot),quote=quotes.get(claim?.attemptId),t=requireClock();if(!observed||!quote||quote.claim!==claimHash(claim)||t<quote.created||t-quote.created>300000||snapshot.bid!==quote.bid||!isDeepStrictEqual(observed.binding,quote.binding))return false;
  const expected=decision(claim,snapshot,quote.quote,t);if(!['proposed','unchanged'].includes(expected.status)||proposal?.bid!==expected.proposedBid||!isDeepStrictEqual(proposal.decision,expected))return false;
  const latest=await currentBinding(claim,signal);if(!isDeepStrictEqual(latest,quote.binding))return false;
  // Re-read remote parent strategy/locks as well as the individual bid at the
  // final phase. This narrows the external race; it is not provider-side CAS.
  if(refreshRemote&&phase==='before_write'){
   const creds=await credentials(signal),remote=await hierarchy(creds,latest,signal);
   if(remote.bid!==snapshot.bid||!isDeepStrictEqual(await currentBinding(claim,signal),quote.binding))return false;
  }
  return !signal.aborted&&snapshotReceipt(claim,snapshot)!==null&&currentWindow(claim,requireClock())!==null;
 };
 const verifyEstimateBasis=input=>bound(signal=>verified(input,signal,true),input?.signal).then(value=>value===true);
 const verifyFinalBidLimit=input=>bound(async signal=>await verified(input,signal)&&amount(input?.proposal?.bid)&&input.proposal.bid>=input.claim.minBid&&input.proposal.bid<=input.claim.windowMaxBid&&Math.abs(input.proposal.bid-input.snapshot.bid)<=input.claim.maxChange,input?.signal).then(value=>value===true);
 const refreshTarget=({binding,signal}={})=>bound(async cancelled=>{
  if(!validBinding(binding))return null;const context=freeze(subset(binding,bindingKeys)),creds=await credentials(cancelled),snapshot=await hierarchy(creds,context,cancelled);
  const reader=createAutobidDailySpendReader({enabled:true,apiKey:creds.apiKey,secretKey:creds.secretKey,customerId:context.customerId,fetcher,now:requireClock,timeoutMs});
  const spend=await reader.readToday({targetId:context.productId,signal:cancelled});if(cancelled.aborted||spend?.reason==='access_denied')return null;
  return freeze({binding:context,observedAtMs:snapshot.observedAt,...(spend?.status==='observed'?{spendWon:spend.spendWon,spendObservedAtMs:spend.observedAtMs}:{})});
 },signal);
 return Object.freeze({read,estimate,verifyEstimateBasis,verifyFinalBidLimit,refreshTarget});
}
