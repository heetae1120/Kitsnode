import {createHash,createHmac} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createAccountResolver} from './naver-account-map.mjs';
import {readLimitedJson} from './limited-json.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const account=x=>numeric(x)?x:Number.isSafeInteger(x)&&x>0&&numeric(String(x))?String(x):null;
const campaign=x=>typeof x==='string'&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(x);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const secret=x=>typeof x==='string'&&/^[\x21-\x7e]{1,8192}$/.test(x);
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const actorValid=x=>uuid(x?.id)&&uuid(x.sessionId)&&(x.expiresAtMs===undefined||stamp(x.expiresAtMs));
const bindingKeys=['ownerId','connectionId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration','readAllowed','writeAllowed'];
const bindingValid=b=>b&&(b.ownerId===null||uuid(b.ownerId))&&uuid(b.connectionId)&&numeric(b.customerId)&&numeric(b.adAccountId)&&Number.isSafeInteger(b.connectionRevision)&&b.connectionRevision>=0&&uuid(b.delegationGeneration)&&uuid(b.authorityGeneration)&&b.readAllowed===true&&typeof b.writeAllowed==='boolean'&&(b.connectionGeneration===undefined||uuid(b.connectionGeneration));
const bindingCopy=b=>Object.freeze(Object.fromEntries([...bindingKeys,...(b.connectionGeneration?['connectionGeneration']:[])].map(k=>[k,b[k]])));
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const fail=(status,reason,extra={})=>({ok:false,status,reason,...extra});
export const validCampaignBudget=x=>exact(x,['useDailyBudget','dailyBudget'])&&typeof x.useDailyBudget==='boolean'&&Number.isSafeInteger(x.dailyBudget)&&x.dailyBudget>=0&&x.dailyBudget<=1_000_000_000&&(!x.useDailyBudget||x.dailyBudget>0);

/** Server-only provider, default transport OFF and independently write OFF.
 * resolveBinding and the journal must transactionally validate current session,
 * operator, delegation, lifecycle generations and campaign ownership. A binding
 * supplied by the renderer is never accepted. Budget is not a real-time hard cap.
 * Unknown/sending journal outcomes are durable fences, not retry instructions. */
export function createNaverCampaignBudgetProvider({enabled=false,writeEnabled=false,getOperatorCredentials,fetcher,now=Date.now,resolveBinding,journal,timeoutMs=30000}={}){
 if(enabled!==true)return Object.freeze({read:async()=>fail('unavailable','disabled'),change:async()=>fail('blocked','disabled')});
 if(![getOperatorCredentials,fetcher,now,resolveBinding].every(f=>typeof f==='function')||typeof writeEnabled!=='boolean'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>45000||writeEnabled&&![journal?.reserve,journal?.consume,journal?.finish].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 let previous=-1,clockFailed=false;
 const clock=()=>{let t;try{t=now();}catch{clockFailed=true;}if(!stamp(t)||t<previous)clockFailed=true;if(clockFailed)throw Error('clock_unavailable');previous=t;return t;};
 const bounded=async(work,external)=>{
  if(external!==undefined&&!(external instanceof AbortSignal))return fail('unavailable','cancelled');
  const controller=new AbortController(),signal=controller.signal,relay=()=>controller.abort();
  external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  const wait=async fn=>{
   if(signal.aborted)throw Error('cancelled');
   let abort;const cancelled=new Promise((_,reject)=>{abort=()=>reject(Error('cancelled'));signal.addEventListener('abort',abort,{once:true});});
   try{return await Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return fn();}),cancelled]);}
   finally{signal.removeEventListener('abort',abort);}
  };
  try{return await work({signal,wait});}catch{return fail('unavailable',signal.aborted?'cancelled':'provider_unavailable');}
  finally{clearTimeout(timer);external?.removeEventListener('abort',relay);controller.abort();}
 };
 const inputValid=input=>actorValid(input?.actor)&&uuid(input.connectionId)&&campaign(input.campaignId);
 const active=(input,signal)=>{if(signal.aborted)throw Error('cancelled');const t=clock();if(input.actor.expiresAtMs!==undefined&&t>=input.actor.expiresAtMs)throw Error('session_expired');return t;};
 const binding=async(input,ctx)=>{
  active(input,ctx.signal);const b=await ctx.wait(()=>resolveBinding({actor:{...input.actor},connectionId:input.connectionId,campaignId:input.campaignId},{signal:ctx.signal}));
  if(!bindingValid(b)||b.connectionId!==input.connectionId)throw Error('binding_unavailable');active(input,ctx.signal);return bindingCopy(b);
 };
 const credentials=async(ctx,input)=>{
  const c=await ctx.wait(()=>getOperatorCredentials({signal:ctx.signal}));active(input,ctx.signal);
  if(!secret(c?.apiKey)||!secret(c?.secretKey)||!numeric(c?.principalCustomerId))throw Error('credentials_unavailable');
  return Object.freeze({apiKey:c.apiKey,secretKey:c.secretKey,principalCustomerId:c.principalCustomerId});
 };
 const mapping=async(c,b,ctx,input,write=false)=>{
  const resolve=createAccountResolver({...c,fetcher,now:()=>active(input,ctx.signal),includeManagerAccounts:true,timeoutMs:8000});
  const result=await ctx.wait(()=>resolve(b.adAccountId,{signal:ctx.signal}));active(input,ctx.signal);
  if(!result?.ok||result.adAccountId!==b.adAccountId||result.customerId!==b.customerId||!(write?['OWNER','MASTER']:['OWNER','MASTER','READ_ONLY']).includes(result.role))throw Error('account_unverified');
  return result.role;
 };
 const request=async(c,b,method,input,ctx,body)=>{
  const timestamp=active(input,ctx.signal),path='/ncc/campaigns/'+input.campaignId,url=new URL(path,'https://api.searchad.naver.com');
  if(method==='PUT')url.searchParams.set('fields','budget');
  const response=await ctx.wait(()=>fetcher(url,{method,headers:{'X-Timestamp':String(timestamp),'X-API-KEY':c.apiKey,'X-Customer':b.customerId,'X-Signature':createHmac('sha256',c.secretKey).update(`${timestamp}.${method}.${path}`).digest('base64'),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:ctx.signal,redirect:'error',credentials:'omit',cache:'no-store'}));
  active(input,ctx.signal);
  if(response?.status!==200||response.redirected===true)throw Error('provider_unavailable');
  if(response.url){const target=new URL(response.url);if(target.origin!==url.origin||target.pathname!==url.pathname)throw Error('provider_unavailable');}
  // Cancelling reader prevents a slow body from continuing beyond the deadline.
  const payload=await ctx.wait(()=>readLimitedJson(response,131072));active(input,ctx.signal);
  if(!payload||Array.isArray(payload)||account(payload.customerId)!==b.customerId||payload.nccCampaignId!==input.campaignId||payload.campaignTp!=='SHOPPING'||payload.delFlag===true)throw Error('campaign_unverified');
  const budget={useDailyBudget:payload.useDailyBudget,dailyBudget:payload.dailyBudget};
  if(!validCampaignBudget(budget))throw Error('budget_unavailable');
  return budget;
 };
 const fingerprint=(b,input,budget)=>hash({binding:b,campaignId:input.campaignId,budget});
 const observed=(input,b,budget,status='observed',remoteWriteAllowed=true)=>({ok:true,status,connectionId:input.connectionId,campaignId:input.campaignId,...(status==='observed_applied'?{operationId:input.operationId}:{}),budget:{...budget},fetchedAtMs:clock(),fingerprint:fingerprint(b,input,budget),writeEnabled:writeEnabled&&b.writeAllowed&&remoteWriteAllowed,budgetEnforced:false});
 const read=(input,{signal}={})=>bounded(async ctx=>{
  if(!inputValid(input))return fail('blocked','invalid_input');
  const before=await binding(input,ctx),c=await credentials(ctx,input),role=await mapping(c,before,ctx,input);
  if(!isDeepStrictEqual(before,await binding(input,ctx)))return fail('blocked','authorization_changed');
  const budget=await request(c,before,'GET',input,ctx),after=await binding(input,ctx);
  if(!isDeepStrictEqual(before,after))return fail('blocked','authorization_changed');
  return observed(input,after,budget,'observed',['OWNER','MASTER'].includes(role));
 },signal);
 const change=(input,{signal}={})=>bounded(async ctx=>{
  if(!inputValid(input)||!uuid(input.operationId)||!validCampaignBudget(input.expectedBudget)||typeof input.expectedFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(input.expectedFingerprint)||!validCampaignBudget({useDailyBudget:input.useDailyBudget,dailyBudget:input.dailyBudget}))return fail('blocked','invalid_input');
  if(!writeEnabled)return fail('blocked','writes_disabled');
  const before=await binding(input,ctx);if(before.writeAllowed!==true)return fail('blocked','write_not_authorized');
  const c=await credentials(ctx,input);await mapping(c,before,ctx,input,true);
  if(!isDeepStrictEqual(before,await binding(input,ctx)))return fail('blocked','authorization_changed');
  const budget=await request(c,before,'GET',input,ctx);
  if(!isDeepStrictEqual(budget,input.expectedBudget)||fingerprint(before,input,budget)!==input.expectedFingerprint)return fail('blocked','version_conflict');
  const desiredBudget={useDailyBudget:input.useDailyBudget,dailyBudget:input.dailyBudget};
  const context={actor:{...input.actor},connectionId:input.connectionId,campaignId:input.campaignId,operationId:input.operationId,binding:before,requestFingerprint:hash({expectedFingerprint:input.expectedFingerprint,expectedBudget:input.expectedBudget,desiredBudget})};
  let reserved=false,sending=false;
  try{
   if(!isDeepStrictEqual(before,await binding(input,ctx)))return fail('blocked','authorization_changed');
   const entry=await ctx.wait(()=>journal.reserve({...context,expectedBudget:{...input.expectedBudget},desiredBudget}));active(input,ctx.signal);
   if(entry?.ok!==true||!['reserved','sending','applied','unknown','blocked'].includes(entry.state)||typeof entry.replayed!=='boolean')return fail('blocked','journal_unavailable');
   if(entry.replayed||entry.state!=='reserved')return fail('recorded','operation_already_recorded',{outcome:entry.state,operationId:input.operationId});
   reserved=true;
   // Remote ownership/role and budget must still match immediately before send.
   await mapping(c,before,ctx,input,true);
   if(!isDeepStrictEqual(before,await binding(input,ctx)))throw Error('authorization_changed');
   const fresh=await request(c,before,'GET',input,ctx);
   if(!isDeepStrictEqual(fresh,budget)||!isDeepStrictEqual(before,await binding(input,ctx))){await journal.finish({...context,outcome:'blocked',reason:'state_changed'});return fail('blocked','version_conflict');}
   // A timeout during consume may have committed. Fence it as potentially sent
   // before awaiting, even when this process has not reached its fetch call.
   sending=true;
   const consumed=await ctx.wait(()=>journal.consume({...context}));active(input,ctx.signal);
   if(consumed?.ok!==true||consumed.consumed!==true){await journal.finish({...context,outcome:'unknown',reason:'consume_failed'});return fail('unconfirmed','write_result_unknown');}
   // Consumption records a durable send fence before the single external PUT.
   const sent=await request(c,before,'PUT',input,ctx,{nccCampaignId:input.campaignId,useDailyBudget:desiredBudget.useDailyBudget,dailyBudget:desiredBudget.dailyBudget});
   if(!isDeepStrictEqual(sent,desiredBudget))throw Error('write_result_unknown');
   const afterBudget=await request(c,before,'GET',input,ctx),after=await binding(input,ctx);
   if(!isDeepStrictEqual(after,before)||!isDeepStrictEqual(afterBudget,desiredBudget))throw Error('write_result_unknown');
   const finished=await ctx.wait(()=>journal.finish({...context,outcome:'applied',observedBudget:{...afterBudget}}));active(input,ctx.signal);
   if(finished?.ok!==true)throw Error('write_result_unknown');
   return observed(input,after,afterBudget,'observed_applied');
  }catch{
   // If consumed, even an abort before fetch is unresolved. Never replay a PUT.
   if(reserved)try{await journal.finish({...context,outcome:sending?'unknown':'blocked',reason:sending?'write_result_unknown':'pre_send_failed'});}catch{}
   return fail(sending?'unconfirmed':'blocked',sending?'write_result_unknown':'pre_send_failed');
  }
 },signal);
 return Object.freeze({read,change});
}
