// Unmounted mock-only timed-claim reader. loadClaim must call the service-role
// autobid_timed_mock_load RPC for these exact claim/scope/revision/tick args.
// A member JWT is never stored. This module exposes no bid writer.
import {createShoppingReadOnlyNaverFetch} from './shopping-scheduled-provider-read-candidate.mjs';
export {createShoppingReadOnlyNaverFetch};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const pos=(x,max)=>Number.isSafeInteger(x)&&x>=1&&x<=max;
const bid=x=>Number.isSafeInteger(x)&&x>=50&&x<=100000&&x%10===0;
const keys=['id','ownerId','connectionId','customerId','connectionRevision','version','mode','targetType','campaignId','groupId','targetId','strategy','minBid','maxBid','maxChange','pcPosition','mobilePosition'];
const validClaim=c=>c&&uuid(c.claimId)&&uuid(c.ruleId)&&Number.isSafeInteger(c.ruleVersion)&&c.ruleVersion>=0&&Number.isSafeInteger(c.tickMs)&&c.tickMs>=0&&c.tickMs%60000===0;
const valid=(s,c)=>s&&s.id===c.ruleId&&uuid(s.ownerId)&&uuid(s.connectionId)&&typeof s.customerId==='string'&&/^[1-9][0-9]{0,15}$/.test(s.customerId)&&Number.isSafeInteger(s.connectionRevision)&&s.connectionRevision>=0&&s.version===c.ruleVersion&&s.mode==='shadow'&&s.targetType==='product'&&s.strategy==='rank'&&id(s.campaignId,'cmp')&&id(s.groupId,'grp')&&id(s.targetId,'nad')&&bid(s.minBid)&&bid(s.maxBid)&&s.minBid<=s.maxBid&&Number.isSafeInteger(s.maxChange)&&s.maxChange>=10&&s.maxChange<=100000&&s.maxChange%10===0&&pos(s.pcPosition,3)&&pos(s.mobilePosition,4);
const same=(a,b)=>keys.every(k=>a?.[k]===b?.[k]);
const one=(r,key)=>{const found=r?.items?.filter(x=>x?.id===key);if(!r?.ok||!Array.isArray(found)||found.length!==1)throw Error('unavailable');return found[0]};
export function createTimedProviderRead({loadClaim,catalogForScope,estimateForScope}={}){
 if(![loadClaim,catalogForScope,estimateForScope].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 async function scope(claim,previous){if(!validClaim(claim))throw Error('unavailable');const s=await loadClaim(claim);if(!valid(s,claim)||(previous&&!same(previous,s)))throw Error('unavailable');return Object.freeze(Object.fromEntries(keys.map(k=>[k,s[k]])))}
 async function hierarchy(s,claim){const catalog=catalogForScope(s);if(typeof catalog!=='function')throw Error('unavailable');const common={connectionId:s.connectionId};one(await catalog({action:'campaigns',...common}),s.campaignId);await scope(claim,s);const group=one(await catalog({action:'groups',...common,campaignId:s.campaignId}),s.groupId);await scope(claim,s);const target=one(await catalog({action:'products',...common,campaignId:s.campaignId,groupId:s.groupId}),s.targetId);await scope(claim,s);return {group,target}}
 const checkRule=(r,s)=>{if(!same(r,s))throw Error('unavailable')};
 return Object.freeze({
  async readRule(claim){return scope(claim)},
  async readSnapshot(rule,claim){const s=await scope(claim);checkRule(rule,s);return hierarchy(s,claim)},
  async estimate(rule,device,claim){if(!['PC','MOBILE'].includes(device))throw Error('unavailable');const s=await scope(claim);checkRule(rule,s);await hierarchy(s,claim);const estimate=estimateForScope(s);if(typeof estimate!=='function')throw Error('unavailable');const position=device==='PC'?s.pcPosition:s.mobilePosition;const result=await estimate({kind:'product',targetId:s.targetId,device,position});await scope(claim,s);return result},
 });
}
