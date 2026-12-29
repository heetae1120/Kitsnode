import {preparationReads} from './autobid-preparation-reads.mjs';
import {createHash,createHmac} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createAccountResolver} from './naver-account-map.mjs';
import {readLimitedJson} from './limited-json.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const account=x=>numeric(x)?x:Number.isSafeInteger(x)&&x>0&&numeric(String(x))?String(x):null;
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const text=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=100&&!/[\u0000-\u001f\u007f]/u.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const hash=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const termKey=x=>`${x.type??(x.matchType==='EXACT'?1:2)}:${x.keyword.normalize('NFC').toLocaleUpperCase('en-US')}`;
const semantic=rows=>rows.map(r=>({keyword:r.keyword,type:r.type??(r.matchType==='EXACT'?1:2)})).sort((a,b)=>termKey(a).localeCompare(termKey(b),'en'));
const rowHash=rows=>hash(semantic(rows));
const keys=['ownerId','connectionId','customerId','adAccountId','connectionRevision','connectionGeneration','delegationGeneration','authorityGeneration','readAllowed','writeAllowed','automationRunning'];
const validBinding=b=>b&&(b.ownerId===null||uuid(b.ownerId))&&uuid(b.connectionId)&&numeric(b.customerId)&&numeric(b.adAccountId)&&Number.isSafeInteger(b.connectionRevision)&&b.connectionRevision>=0&&(b.connectionGeneration===undefined||uuid(b.connectionGeneration))&&uuid(b.delegationGeneration)&&uuid(b.authorityGeneration)&&b.readAllowed===true&&typeof b.writeAllowed==='boolean'&&typeof b.automationRunning==='boolean';
const bindingCopy=b=>Object.freeze(Object.fromEntries(keys.filter(k=>b[k]!==undefined).map(k=>[k,b[k]])));
const scope=x=>uuid(x?.actor?.id)&&uuid(x.actor.sessionId)&&stamp(x.actor.expiresAtMs)&&uuid(x.connectionId)&&id(x.campaignId,'cmp');
const failure=(status,reason,extra={})=>({ok:false,status,reason,...extra});
const validRows=rows=>Array.isArray(rows)&&rows.length<=70&&rows.every(r=>r&&text(r.keyword)&&['EXACT','PHRASE'].includes(r.matchType))&&new Set(rows.map(termKey)).size===rows.length;
const disjoint=(a,b)=>a.deviceScopeVerified===true&&b.deviceScopeVerified===true&&Array.isArray(a.devices)&&Array.isArray(b.devices)&&a.devices.length>0&&b.devices.length>0&&[...a.devices,...b.devices].every(d=>['PC','MOBILE'].includes(d))&&a.devices.every(d=>!b.devices.includes(d));

export function crossExclusionPlanHash(plan){
 if(!plan||!uuid(plan.id)||!Number.isSafeInteger(plan.version)||plan.version<1||!uuid(plan.connectionId)||!id(plan.campaignId,'cmp')||plan.confirmed!==true||plan.productCohortVerified!==true||!numeric(plan.shoppingProductId)||!Array.isArray(plan.groups)||plan.groups.length<1||plan.groups.length>70)return null;
 for(const g of plan.groups){
  if(!id(g?.groupId,'grp')||!uuid(g.profileId)||!Number.isSafeInteger(g.profileRevision)||g.profileRevision<1||!text(g.representativeKeyword)||!id(g.expectedTargetId,'tgt')||!hex(g.expectedSnapshotFingerprint)||!Number.isSafeInteger(g.ownershipRevision)||g.ownershipRevision<0||g.ownershipVerified!==true||!validRows(g.managedRows)||!validRows(g.desiredManaged)||g.desiredManaged.some(r=>r.matchType!=='EXACT'))return null;
 }
 const direct=plan.groups.filter(g=>Object.hasOwn(g,'directAdd'));
 if(direct.length>1||direct.some(g=>!validRows([g.directAdd])||g.directAdd.matchType!=='EXACT'||termKey(g.directAdd)===termKey({keyword:g.representativeKeyword,type:1})))return null;
 if(new Set(plan.groups.map(g=>g.groupId)).size!==plan.groups.length)return null;
 return hash(plan);
}

/** Actual Target API transport; no automatic mount or database implementation.
 * A durable plan/ownership journal is REQUIRED for writes. In-memory maps are
 * not an acceptable implementation. resolvePlan returns the server's immutable
 * user-confirmed plan, never client input. All groups must be stopped both in
 * the provider and in the authoritative automation registry. */
export function createNaverCrossExclusionProvider({enabled=false,writeEnabled=false,resolveBinding,resolvePlan,getOperatorCredentials,fetcher,journal,now=Date.now,timeoutMs=45000}={}){
 if(enabled!==true)return Object.freeze({readGroup:async()=>failure('unavailable','disabled'),apply:async()=>failure('blocked','disabled')});
 if(![resolveBinding,getOperatorCredentials,fetcher,now].every(f=>typeof f==='function')||typeof writeEnabled!=='boolean'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000||writeEnabled&&![resolvePlan,journal?.reserve,journal?.consume,journal?.finishStep,journal?.finish].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 let previous=-1;
 const clock=()=>{const t=now();if(!stamp(t)||t<previous)throw Error('clock_unavailable');previous=t;return t;};
 const bounded=async(work,external)=>{
  const controller=new AbortController(),signal=controller.signal,relay=()=>controller.abort();
  if(external!==undefined&&!(external instanceof AbortSignal))return failure('unavailable','cancelled');
  external?.addEventListener('abort',relay,{once:true});if(external?.aborted)controller.abort();const timer=setTimeout(()=>controller.abort(),timeoutMs);
  const wait=async fn=>{if(signal.aborted)throw Error('cancelled');let stop;const cancelled=new Promise((_,reject)=>{stop=()=>reject(Error('cancelled'));signal.addEventListener('abort',stop,{once:true});});try{return await Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error('cancelled');return fn();}),cancelled]);}finally{signal.removeEventListener('abort',stop);}};
  try{return await work({signal,wait});}catch{return failure('unavailable','provider_unavailable');}finally{clearTimeout(timer);controller.abort();external?.removeEventListener('abort',relay);}
 };
 const active=(input,ctx)=>{if(ctx.signal.aborted||clock()>=input.actor.expiresAtMs)throw Error('inactive');};
 const binding=async(input,groupId,ctx,readOnlySnapshot=false)=>{active(input,ctx);const b=await ctx.wait(()=>resolveBinding({actor:{...input.actor},connectionId:input.connectionId,campaignId:input.campaignId,groupId,...(readOnlySnapshot?{readOnlySnapshot:true}:{})},{signal:ctx.signal}));if(!validBinding(b)||b.connectionId!==input.connectionId)throw Error('binding_unavailable');active(input,ctx);return bindingCopy(b);};
 const credentials=async(input,ctx)=>{const c=await ctx.wait(()=>getOperatorCredentials({signal:ctx.signal}));active(input,ctx);if(![c?.apiKey,c?.secretKey].every(s=>typeof s==='string'&&/^[\x21-\x7e]{1,8192}$/.test(s))||!numeric(c.principalCustomerId))throw Error('credentials_unavailable');return {apiKey:c.apiKey,secretKey:c.secretKey,principalCustomerId:c.principalCustomerId};};
 const mapping=async(input,b,c,ctx,write)=>{const resolve=createAccountResolver({...c,fetcher,now:clock,includeManagerAccounts:true,timeoutMs:8000});const r=await ctx.wait(()=>resolve(b.adAccountId,{signal:ctx.signal}));active(input,ctx);if(!r?.ok||r.customerId!==b.customerId||r.adAccountId!==b.adAccountId||!(write?['OWNER','MASTER']:['OWNER','MASTER','READ_ONLY']).includes(r.role))throw Error('account_unverified');};
 const request=async(input,b,c,ctx,method,path,{query,body}={})=>{
  active(input,ctx);const timestamp=clock(),url=new URL(path,'https://api.searchad.naver.com');for(const [k,v] of Object.entries(query??{}))url.searchParams.set(k,v);
  const response=await ctx.wait(()=>fetcher(url,{method,headers:{'X-Timestamp':String(timestamp),'X-API-KEY':c.apiKey,'X-Customer':b.customerId,'X-Signature':createHmac('sha256',c.secretKey).update(`${timestamp}.${method}.${path}`).digest('base64'),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:ctx.signal,redirect:'error',credentials:'omit',cache:'no-store'}));
  active(input,ctx);if(response?.status!==200||response.redirected===true)throw Error('provider_unavailable');if(response.url){const final=new URL(response.url);if(final.origin!==url.origin||final.pathname!==url.pathname)throw Error('provider_unavailable');}
  const result=await ctx.wait(()=>readLimitedJson(response,131072));active(input,ctx);return result;
 };
 function parseTarget(target,groupId,b){
  if(!target||!id(target.nccTargetId,'tgt')||target.ownerId!==groupId||target.targetTp!=='RESTRICT_KEYWORD_TARGET'||target.delFlag===true||target.customerId!==undefined&&account(target.customerId)!==b.customerId)throw Error('target_unverified');
  let rows=target.target;if(typeof rows==='string'){if(rows.length>100000)throw Error('target_unverified');rows=JSON.parse(rows);}
  if(!Array.isArray(rows)||rows.length>70||rows.some(r=>!text(r?.keyword)||![1,2].includes(r.type)||Object.keys(r).some(k=>!['keyword','type','date'].includes(k))||r.date!==undefined&&(!Number.isSafeInteger(r.date)||r.date<0))||new Set(rows.map(termKey)).size!==rows.length)throw Error('target_unverified');
  return {targetId:target.nccTargetId,editTm:typeof target.editTm==='string'?target.editTm:null,rows:rows.map(r=>({...r}))};
 }
 const snapshot=async(input,groupId,b,c,ctx)=>{
  const [campaign,group]=await preparationReads([()=>request(input,b,c,ctx,'GET','/ncc/campaigns/'+input.campaignId),()=>request(input,b,c,ctx,'GET','/ncc/adgroups/'+groupId)]);
  if(account(campaign?.customerId)!==b.customerId||campaign.nccCampaignId!==input.campaignId||campaign.campaignTp!=='SHOPPING'||campaign.delFlag===true||account(group?.customerId)!==b.customerId||group.nccCampaignId!==input.campaignId||group.nccAdgroupId!==groupId||group.adgroupType!=='SHOPPING'||typeof group.userLock!=='boolean'||group.delFlag===true)throw Error('scope_unverified');
  const list=await request(input,b,c,ctx,'GET','/ncc/targets',{query:{ownerId:groupId,types:'RESTRICT_KEYWORD_TARGET'}});
  if(!Array.isArray(list)||list.length!==1)throw Error('target_missing_or_ambiguous');
  const target=parseTarget(list[0],groupId,b);
  return {...target,groupStopped:group.userLock===true,fingerprint:hash({binding:b,groupId,groupStopped:group.userLock===true,target}),fetchedAtMs:clock()};
 };
 const readGroup=(input,{signal}={})=>bounded(async ctx=>{
  if(!scope(input)||!id(input.groupId,'grp'))return failure('blocked','invalid_input');
  const b=await binding(input,input.groupId,ctx,input.readOnlySnapshot===true),c=await credentials(input,ctx);await mapping(input,b,c,ctx,false);
  const s=await snapshot(input,input.groupId,b,c,ctx);if(!isDeepStrictEqual(b,await binding(input,input.groupId,ctx,input.readOnlySnapshot===true)))return failure('blocked','authorization_changed');
  return {ok:true,status:'observed',connectionId:input.connectionId,campaignId:input.campaignId,groupId:input.groupId,targetId:s.targetId,rows:s.rows.map(r=>({keyword:r.keyword,matchType:r.type===1?'EXACT':'PHRASE'})),fingerprint:s.fingerprint,groupStopped:s.groupStopped,automationRunning:b.automationRunning,fetchedAtMs:s.fetchedAtMs,writeEnabled:writeEnabled&&b.writeAllowed};
 },signal);
 const apply=(input,{signal}={})=>bounded(async ctx=>{
  if(!scope(input)||!uuid(input.operationId)||!uuid(input.planId)||!Number.isSafeInteger(input.planVersion)||input.planVersion<1||!hex(input.planHash))return failure('blocked','invalid_input');
  if(!writeEnabled)return failure('blocked','writes_disabled');
  const supplied=await ctx.wait(()=>resolvePlan({...input},{signal:ctx.signal}));active(input,ctx);
  let plan;try{plan=structuredClone(supplied?.plan);}catch{return failure('blocked','plan_unavailable');}
  if(supplied?.ok!==true||crossExclusionPlanHash(plan)!==input.planHash||plan.id!==input.planId||plan.version!==input.planVersion||plan.connectionId!==input.connectionId||plan.campaignId!==input.campaignId)return failure('blocked','plan_unavailable');
  const groups=plan.groups,c=await credentials(input,ctx),states=new Map(),steps=[];
  for(const g of groups){
   const others=groups.filter(h=>h.groupId!==g.groupId&&!disjoint(g,h));
   if(others.some(h=>termKey({keyword:h.representativeKeyword,type:1})===termKey({keyword:g.representativeKeyword,type:1}))||rowHash(g.desiredManaged)!==rowHash([...new Map(others.map(h=>[termKey({keyword:h.representativeKeyword,type:1}),{keyword:h.representativeKeyword,type:1}])).values()]))return failure('blocked','invalid_cross_exclusion_assignment');
   const b=await binding(input,g.groupId,ctx);if(!b.writeAllowed||b.automationRunning!==false)return failure('blocked','group_running_or_unverified');await mapping(input,b,c,ctx,true);
   const s=await snapshot(input,g.groupId,b,c,ctx);if(!s.groupStopped||!isDeepStrictEqual(b,await binding(input,g.groupId,ctx)))return failure('blocked','group_running_or_unverified');
   if(s.targetId!==g.expectedTargetId||s.fingerprint!==g.expectedSnapshotFingerprint)return failure('blocked','snapshot_changed');
   if(g.managedRows.some(r=>!s.rows.some(p=>termKey(p)===termKey(r))))return failure('blocked','ownership_unverified');
   const managed=new Set(g.managedRows.map(termKey)),manual=s.rows.filter(r=>!managed.has(termKey(r)));
   const own={keyword:g.representativeKeyword,type:1};if(manual.some(r=>r.type===1?termKey(r)===termKey(own):g.representativeKeyword.normalize('NFC').toUpperCase().includes(r.keyword.normalize('NFC').toUpperCase())))return failure('blocked','representative_excluded_manually');
   if(g.directAdd&&s.rows.some(r=>termKey(r)===termKey(g.directAdd)))return failure('blocked','snapshot_changed');
   const desired=[...g.desiredManaged,...(g.directAdd?[g.directAdd]:[])].map(r=>({keyword:r.keyword,type:1}));
   const union=[...s.rows,...desired.filter(r=>!s.rows.some(p=>termKey(p)===termKey(r)))];
   const final=[...manual,...desired.filter(r=>!manual.some(p=>termKey(p)===termKey(r))).map(r=>s.rows.find(p=>termKey(p)===termKey(r))??r)];
   if(union.length>70||final.length>70)return failure('blocked','intermediate_exclusion_limit');
   states.set(g.groupId,{binding:b,snapshot:s,union,final,managedKeys:managed,manual});
   if(rowHash(s.rows)!==rowHash(union))steps.push({stepId:`add:${g.groupId}`,groupId:g.groupId,targetId:s.targetId,phase:'add',expectedRowsHash:rowHash(s.rows),desiredRowsHash:rowHash(union)});
   if(rowHash(union)!==rowHash(final))steps.push({stepId:`remove:${g.groupId}`,groupId:g.groupId,targetId:s.targetId,phase:'remove',expectedRowsHash:rowHash(union),desiredRowsHash:rowHash(final)});
  }
  const target=groups.find(g=>g.directAdd);
  if(target&&(steps.length!==1||steps[0].phase!=='add'||steps[0].groupId!==target.groupId))return failure('blocked','invalid_plan');
  steps.sort((a,b)=>(a.phase==='add'?0:1)-(b.phase==='add'?0:1));
  const context={actor:{...input.actor},connectionId:input.connectionId,campaignId:input.campaignId,operationId:input.operationId,planId:input.planId,planVersion:input.planVersion,planHash:input.planHash};
  let reserved=false,inFlight=null,anyConsumed=false;
  try{
   const entry=await ctx.wait(()=>journal.reserve({...context,plan,steps,bindings:[...states].map(([groupId,s])=>({groupId,binding:s.binding}))}));active(input,ctx);
   if(entry?.ok!==true||typeof entry.replayed!=='boolean'||!['reserved','sending','applied','unknown','blocked'].includes(entry.state))return failure('blocked','journal_unavailable');
   if(entry.replayed||entry.state!=='reserved')return failure('recorded','operation_already_recorded',{outcome:entry.state});reserved=true;
   for(const step of steps){
    const state=states.get(step.groupId),b=await binding(input,step.groupId,ctx);
    if(!isDeepStrictEqual(b,state.binding)||b.automationRunning!==false||b.writeAllowed!==true)throw Error('state_changed');
    await mapping(input,b,c,ctx,true);
    const before=await snapshot(input,step.groupId,b,c,ctx);
    if(!before.groupStopped||before.targetId!==step.targetId||rowHash(before.rows)!==step.expectedRowsHash||before.fingerprint!==state.snapshot.fingerprint)throw Error('state_changed');
    const desired=step.phase==='add'?state.union:state.final;
    // Retain metadata on every surviving provider row, including manual rows.
    const target=desired.map(r=>before.rows.find(p=>termKey(p)===termKey(r))??r);
    const body={nccTargetId:step.targetId,ownerId:step.groupId,targetTp:'RESTRICT_KEYWORD_TARGET',target};
    if(!isDeepStrictEqual(b,await binding(input,step.groupId,ctx)))throw Error('state_changed');
    inFlight=step;anyConsumed=true;
    const consumed=await ctx.wait(()=>journal.consume({...context,...step,binding:b,bodyHash:hash(body),body}));active(input,ctx);
    if(consumed?.ok!==true||consumed.consumed!==true)throw Error('consume_unknown');
    const sent=parseTarget(await request(input,b,c,ctx,'PUT','/ncc/targets/'+step.targetId,{body}),step.groupId,b);
    if(sent.targetId!==step.targetId||rowHash(sent.rows)!==step.desiredRowsHash)throw Error('write_unknown');
    const after=await snapshot(input,step.groupId,b,c,ctx);if(!after.groupStopped||rowHash(after.rows)!==step.desiredRowsHash||!isDeepStrictEqual(b,await binding(input,step.groupId,ctx)))throw Error('write_unknown');
    const result=await ctx.wait(()=>journal.finishStep({...context,...step,outcome:'applied',observedFingerprint:after.fingerprint,observedRows:after.rows.map(r=>({keyword:r.keyword,matchType:r.type===1?'EXACT':'PHRASE'}))}));active(input,ctx);if(result?.ok!==true)throw Error('journal_unknown');
    state.snapshot=after;inFlight=null;
   }
   const finished=await ctx.wait(()=>journal.finish({...context,outcome:'applied'}));active(input,ctx);if(finished?.ok!==true)throw Error('journal_unknown');
   return {ok:true,status:'observed_applied',planId:plan.id,planVersion:plan.version,groups:groups.map(g=>({groupId:g.groupId,targetId:states.get(g.groupId).snapshot.targetId,fingerprint:states.get(g.groupId).snapshot.fingerprint})),writeCount:steps.length};
  }catch{
   if(inFlight)try{await journal.finishStep({...context,...inFlight,outcome:'unknown'});}catch{}
   if(reserved)try{await journal.finish({...context,outcome:anyConsumed?'unknown':'blocked'});}catch{}
   return failure(anyConsumed?'unconfirmed':'blocked',anyConsumed?'partial_or_unknown_result':'state_changed');
  }
 },signal);
 return Object.freeze({readGroup,apply});
}
