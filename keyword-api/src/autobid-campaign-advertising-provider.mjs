import {createHash,createHmac} from 'node:crypto';
import {createAccountResolver} from './naver-account-map.mjs';
import {readLimitedJson} from './limited-json.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const number=x=>numeric(x)?x:Number.isSafeInteger(x)&&x>0?String(x):null;
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x)),hash=x=>createHash('sha256').update(json(x)).digest('hex'),same=(a,b)=>json(a)===json(b);
const fail=(status,reason,extra={})=>({ok:false,status,reason,...extra});
const scope=['connectionId','campaignId'];
const bindKeys=['ownerId','connectionId','customerId','adAccountId','connectionRevision','connectionGeneration','delegationGeneration','authorityGeneration','readAllowed','writeAllowed','automationRunning','inFlight'];
const validInput=x=>uuid(x?.actor?.id)&&uuid(x.actor.sessionId)&&stamp(x.actor.expiresAtMs)&&uuid(x.connectionId)&&id(x.campaignId,'cmp');
const validBinding=x=>x&&(x.ownerId===null||uuid(x.ownerId))&&uuid(x.connectionId)&&numeric(x.customerId)&&numeric(x.adAccountId)&&Number.isSafeInteger(x.connectionRevision)&&x.connectionRevision>=0&&['connectionGeneration','delegationGeneration','authorityGeneration'].every(k=>uuid(x[k]))&&x.readAllowed===true&&['writeAllowed','automationRunning','inFlight'].every(k=>typeof x[k]==='boolean');
const safeStatus=x=>typeof x==='string'&&/^[A-Z0-9_]{1,100}$/.test(x)?x:null;
const sameSettings=g=>Object.fromEntries(Object.entries(g).filter(([k])=>!['userLock','status','statusReason','editTm'].includes(k)));

/** Campaign-only userLock switch, never a budget/period/group update.
 * Official Campaigns.update: https://github.com/naver/searchad-apidoc/blob/master/java-sample/src/main/java/com/naver/searchad/api/rest/Campaigns.java
 * Campaign model has nullable fields; body intentionally contains only ID/userLock.
 * All campaign automatic bid rules must be stopped; unknown sends stay fenced. */
export function createNaverCampaignAdvertisingProvider({enabled=false,writeEnabled=false,resolveBinding,getOperatorCredentials,fetcher,journal,now=Date.now,timeoutMs=30000}={}){
 if(enabled!==true)return Object.freeze({read:async()=>fail('unavailable','disabled'),change:async()=>fail('blocked','disabled')});
 if(typeof writeEnabled!=='boolean'||![resolveBinding,getOperatorCredentials,fetcher,now].every(x=>typeof x==='function')||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>45000||writeEnabled&&![journal?.reserve,journal?.consume,journal?.finish].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 let previous=-1,clockFailed=false;const clock=()=>{let t;try{t=now();}catch{}if(!stamp(t)||t<previous)clockFailed=true;if(clockFailed)throw Error('clock_unavailable');previous=t;return t;};
 const bounded=async(fn,external)=>{
  const controller=new AbortController(),signal=controller.signal,relay=()=>controller.abort();if(external!==undefined&&!(external instanceof AbortSignal))return fail('unavailable','cancelled');external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();const timer=setTimeout(()=>controller.abort(),timeoutMs);
  const wait=async work=>{if(signal.aborted)throw Error('cancelled');let abort;try{return await Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return work();}),new Promise((_,reject)=>{abort=()=>reject(Error('cancelled'));signal.addEventListener('abort',abort,{once:true});})]);}finally{signal.removeEventListener('abort',abort);}};
  try{return await fn({signal,wait});}catch{return fail('unavailable',signal.aborted?'cancelled':'provider_unavailable');}finally{clearTimeout(timer);external?.removeEventListener('abort',relay);controller.abort();}
 };
 const active=(x,ctx)=>{if(ctx.signal.aborted||clock()>=x.actor.expiresAtMs)throw Error('cancelled');};
 const bind=async(x,ctx)=>{active(x,ctx);const b=await ctx.wait(()=>resolveBinding({actor:x.actor,...Object.fromEntries(scope.map(k=>[k,x[k]]))},{signal:ctx.signal}));if(!validBinding(b)||b.connectionId!==x.connectionId)throw Error('binding_unavailable');active(x,ctx);return Object.fromEntries(bindKeys.map(k=>[k,b[k]]));};
 const credentials=async(x,ctx)=>{const c=await ctx.wait(()=>getOperatorCredentials({signal:ctx.signal}));active(x,ctx);if(!['apiKey','secretKey'].every(k=>typeof c?.[k]==='string'&&/^[\x21-\x7e]{1,8192}$/.test(c[k]))||!numeric(c.principalCustomerId))throw Error('credentials_unavailable');return {apiKey:c.apiKey,secretKey:c.secretKey,principalCustomerId:c.principalCustomerId};};
 const mapping=async(x,b,c,ctx,write=false)=>{const resolver=createAccountResolver({...c,fetcher,now:()=>{active(x,ctx);return clock();},includeManagerAccounts:true,timeoutMs:8000}),a=await ctx.wait(()=>resolver(b.adAccountId,{signal:ctx.signal}));active(x,ctx);if(a?.ok!==true||a.customerId!==b.customerId||a.adAccountId!==b.adAccountId||!(write?['OWNER','MASTER']:['OWNER','MASTER','READ_ONLY']).includes(a.role))throw Error('account_unverified');return a.role;};
 const request=async(x,b,c,ctx,method,path,body)=>{active(x,ctx);const t=clock(),url=new URL(path,'https://api.searchad.naver.com');if(method==='PUT')url.searchParams.set('fields','userLock');const response=await ctx.wait(()=>fetcher(url,{method,headers:{'X-Timestamp':String(t),'X-API-KEY':c.apiKey,'X-Customer':b.customerId,'X-Signature':createHmac('sha256',c.secretKey).update(`${t}.${method}.${url.pathname}`).digest('base64'),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:ctx.signal,redirect:'error',credentials:'omit',cache:'no-store'}));active(x,ctx);if(response?.status!==200||response.redirected===true)throw Error('provider_unavailable');if(response.url){const actual=new URL(response.url);if(actual.origin!==url.origin||actual.pathname!==url.pathname)throw Error('provider_unavailable');}const value=await ctx.wait(()=>readLimitedJson(response,131072));active(x,ctx);if(!value||(!Array.isArray(value)&&(number(value.customerId)!==b.customerId||value.delFlag===true)))throw Error('target_unverified');return value;};
 const snapshot=async(x,b,c,ctx)=>{
  const campaign=await request(x,b,c,ctx,'GET','/ncc/campaigns/'+x.campaignId);
  if(campaign.nccCampaignId!==x.campaignId||campaign.campaignTp!=='SHOPPING'||typeof campaign.userLock!=='boolean'||!safeStatus(campaign.status))throw Error('hierarchy_unverified');
  const groups=await request(x,b,c,ctx,'GET','/ncc/adgroups?nccCampaignId='+encodeURIComponent(x.campaignId));
  if(!Array.isArray(groups)||groups.length>1000||new Set(groups.map(g=>g?.nccAdgroupId)).size!==groups.length||!groups.every(g=>g&&number(g.customerId)===b.customerId&&g.nccCampaignId===x.campaignId&&id(g.nccAdgroupId,'grp')&&g.adgroupType==='SHOPPING'&&g.delFlag!==true&&typeof g.userLock==='boolean'&&safeStatus(g.status)&& (g.name===undefined||typeof g.name==='string'&&g.name.trim().length>0&&g.name.length<=120&&!/[\u0000-\u001f\u007f]/.test(g.name))))throw Error('hierarchy_unverified');
  return {campaign,groups:groups.sort((a,b)=>a.nccAdgroupId.localeCompare(b.nccAdgroupId))};
 };
 const groupsState=s=>s.groups.map(g=>({...sameSettings(g),userLock:g.userLock}));
 const groupsFingerprint=s=>hash(groupsState(s));
 const fingerprint=(x,b,s)=>hash({binding:b,...Object.fromEntries(scope.map(k=>[k,x[k]])),campaign:s.campaign,groups:s.groups});
 const observed=(x,b,s,status='observed',changed=false,remoteWriteAllowed=true)=>({ok:true,status,...Object.fromEntries(scope.map(k=>[k,x[k]])),...(status==='observed_applied'?{operationId:x.operationId,changed}:{}),campaignEnabled:!s.campaign.userLock,campaignStatus:s.campaign.status,automationRunning:b.automationRunning,inFlight:b.inFlight,fetchedAtMs:clock(),fingerprint:fingerprint(x,b,s),writeEnabled:writeEnabled&&b.writeAllowed&&remoteWriteAllowed,groupCount:s.groups.length,enabledGroupCount:s.groups.filter(g=>g.userLock===false).length,enabledGroups:s.groups.filter(g=>g.userLock===false).map(g=>({groupId:g.nccAdgroupId,name:g.name??g.nccAdgroupId})),groupsFingerprint:groupsFingerprint(s)});
 const read=(submitted,{signal}={})=>bounded(async ctx=>{let x;try{x=structuredClone(submitted);}catch{return fail('blocked','invalid_input');}if(!validInput(x))return fail('blocked','invalid_input');const b=await bind(x,ctx),c=await credentials(x,ctx),role=await mapping(x,b,c,ctx);if(!same(await bind(x,ctx),b))return fail('blocked','authorization_changed');const s=await snapshot(x,b,c,ctx),after=await bind(x,ctx);if(!same(after,b))return fail('blocked','authorization_changed');return observed(x,after,s,'observed',false,['OWNER','MASTER'].includes(role));},signal);
 const change=(submitted,{signal}={})=>bounded(async ctx=>{
  let x;try{x=structuredClone(submitted);}catch{return fail('blocked','invalid_input');}if(!validInput(x)||!uuid(x.operationId)||typeof x.enabled!=='boolean'||typeof x.expectedEnabled!=='boolean'||typeof x.expectedFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(x.expectedFingerprint))return fail('blocked','invalid_input');if(!writeEnabled)return fail('blocked','writes_disabled');
  const b=await bind(x,ctx);if(!b.writeAllowed)return fail('blocked','write_not_authorized');if(b.automationRunning||b.inFlight)return fail('blocked','automation_stop_required');const c=await credentials(x,ctx);await mapping(x,b,c,ctx,true);if(!same(await bind(x,ctx),b))return fail('blocked','authorization_changed');const initial=await snapshot(x,b,c,ctx);if(!same(await bind(x,ctx),b)||!initial.campaign.userLock!==x.expectedEnabled||fingerprint(x,b,initial)!==x.expectedFingerprint)return fail('blocked','version_conflict');
  if(x.enabled===x.expectedEnabled)return observed(x,b,initial,'observed_applied',false);
  const context={actor:x.actor,...Object.fromEntries(scope.map(k=>[k,x[k]])),operationId:x.operationId,binding:b,requestFingerprint:hash({expectedFingerprint:x.expectedFingerprint,expectedEnabled:x.expectedEnabled,enabled:x.enabled})};let reserved=false,sending=false;
  try{
   const entry=await ctx.wait(()=>journal.reserve({...context,expectedEnabled:x.expectedEnabled,desiredEnabled:x.enabled}));active(x,ctx);if(entry?.ok===false&&entry.reason==='automation_stop_required')return fail('blocked','automation_stop_required');if(entry?.ok===false&&entry.reason==='campaign_unresolved')return fail('blocked','campaign_switch_unresolved');if(entry?.ok!==true||!['reserved','sending','applied','unknown','blocked'].includes(entry.state)||typeof entry.replayed!=='boolean')return fail('blocked','journal_unavailable');if(entry.replayed||entry.state!=='reserved')return fail('recorded','operation_already_recorded',{outcome:entry.state});reserved=true;
   await mapping(x,b,c,ctx,true);if(!same(await bind(x,ctx),b))throw Error('authorization_changed');const fresh=await snapshot(x,b,c,ctx),current=await bind(x,ctx);if(!same(current,b)||fingerprint(x,b,fresh)!==x.expectedFingerprint){await journal.finish({...context,outcome:'blocked',reason:'state_changed'});return fail('blocked','version_conflict');}
   sending=true;const consumed=await ctx.wait(()=>journal.consume(context));active(x,ctx);if(consumed?.ok!==true||consumed.consumed!==true)throw Error('consume_unconfirmed');
   const sent=await request(x,b,c,ctx,'PUT','/ncc/campaigns/'+x.campaignId,{nccCampaignId:x.campaignId,userLock:!x.enabled});if(sent.nccCampaignId!==x.campaignId||sent.campaignTp!=='SHOPPING'||sent.userLock!==!x.enabled)throw Error('write_unconfirmed');
   const after=await snapshot(x,b,c,ctx),lastBinding=await bind(x,ctx);if(after.campaign.userLock!==!x.enabled||!same(sameSettings(initial.campaign),sameSettings(after.campaign))||!same(initial.groups.map(g=>({...sameSettings(g),userLock:g.userLock})),after.groups.map(g=>({...sameSettings(g),userLock:g.userLock})))||!same(lastBinding,b))throw Error('verification_mismatch');
   const finished=await ctx.wait(()=>journal.finish({...context,outcome:'applied',observedEnabled:x.enabled}));active(x,ctx);if(finished?.ok!==true)throw Error('journal_unconfirmed');return observed(x,lastBinding,after,'observed_applied',true);
  }catch{if(reserved)try{await journal.finish({...context,outcome:sending?'unknown':'blocked',reason:sending?'write_result_unknown':'pre_send_failed'});}catch{}return fail(sending?'unconfirmed':'blocked',sending?'write_result_unknown':'pre_send_failed');}
 },signal);
 return Object.freeze({read,change});
}
