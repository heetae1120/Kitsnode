// Unmounted mock-only candidate. loadAuthorized must read a durable claimed
// slot and transactionally validate current owner, consent, active account,
// connection revision, rule version and schedule. No member JWT is stored.
// No writable provider method is exposed; network allowlist is independent.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const id=(v,p)=>typeof v==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(v);
const account=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v);
const fields=['claimId','ruleId','connectionId','ownerId','customerId','connectionRevision','ruleVersion','slotStartMs','campaignId','groupId','targetId','pcPosition','mobilePosition'];
const equal=(a,b)=>fields.every(k=>a?.[k]===b?.[k]);
const valid=(s,c)=>s?.execution==='mock'&&uuid(s.claimId)&&uuid(s.ruleId)&&uuid(s.connectionId)&&uuid(s.ownerId)&&account(s.customerId)&&Number.isSafeInteger(s.connectionRevision)&&s.connectionRevision>=0&&Number.isSafeInteger(s.ruleVersion)&&s.ruleVersion>=0&&Number.isSafeInteger(s.slotStartMs)&&s.slotStartMs>=0&&s.slotStartMs%3600000===0&&id(s.campaignId,'cmp')&&id(s.groupId,'grp')&&id(s.targetId,'nad')&&[s.pcPosition,s.mobilePosition].every(x=>Number.isSafeInteger(x)&&x>=1&&x<=4)&&s.claimId===c?.claimId&&s.ruleId===c?.ruleId&&s.connectionId===c?.connectionId&&s.ruleVersion===c?.ruleVersion&&s.slotStartMs===c?.slotStartMs;
const one=(r,key)=>{const a=r?.items?.filter(x=>x?.id===key);if(!r?.ok||!Array.isArray(a)||a.length!==1)throw Error('unavailable');return a[0]};
export function createShoppingReadOnlyNaverFetch(fetcher=fetch){
 if(typeof fetcher!=='function')throw TypeError('invalid_dependencies');
 return async(input,init={})=>{const req=input instanceof Request?input:null,u=new URL(req?.url||input),method=(init.method||req?.method||'GET').toUpperCase();
  if(u.origin!=='https://api.searchad.naver.com'||u.username||u.password||u.hash||!((method==='GET'&&['/ncc/campaigns','/ncc/adgroups','/ncc/ads'].includes(u.pathname))||(method==='POST'&&u.pathname==='/npla-estimate/average-position-bid/id'&&!u.search)))throw Error('read_only_boundary');
  return fetcher(input,{...init,redirect:'error'});
 };
}
export function createScheduledProviderRead({loadAuthorized,catalogForScope,estimateForScope}={}){
 if(![loadAuthorized,catalogForScope,estimateForScope].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 async function scope(claim,previous){const current=await loadAuthorized(claim);if(!valid(current,claim)||(previous&&!equal(previous,current)))throw Error('unavailable');return Object.freeze({...current})}
 async function hierarchy(s,claim){
  const catalog=catalogForScope(s);if(typeof catalog!=='function')throw Error('unavailable');
  const common={connectionId:s.connectionId};one(await catalog({action:'campaigns',...common}),s.campaignId);await scope(claim,s);
  const group=one(await catalog({action:'groups',...common,campaignId:s.campaignId}),s.groupId);await scope(claim,s);
  const target=one(await catalog({action:'products',...common,campaignId:s.campaignId,groupId:s.groupId}),s.targetId);await scope(claim,s);return {group,target};
 }
 const checkRule=(r,s)=>{if(r?.id!==s.ruleId||r.connectionId!==s.connectionId||r.version!==s.ruleVersion||r.campaignId!==s.campaignId||r.targetId!==s.targetId||r.groupId!==s.groupId||r.pcPosition!==s.pcPosition||r.mobilePosition!==s.mobilePosition)throw Error('unavailable')};
 return Object.freeze({
  async readSnapshot(rule,claim){const s=await scope(claim);checkRule(rule,s);return hierarchy(s,claim)},
  async estimate(rule,device,claim){if(!['PC','MOBILE'].includes(device))throw Error('unavailable');const s=await scope(claim);checkRule(rule,s);await hierarchy(s,claim);const estimate=estimateForScope(s);if(typeof estimate!=='function')throw Error('unavailable');const position=device==='PC'?rule.pcPosition:rule.mobilePosition;if(!Number.isSafeInteger(position)||position<1||position>4)throw Error('unavailable');const result=await estimate({kind:'product',targetId:s.targetId,device,position});await scope(claim,s);return result;}
 });
}
