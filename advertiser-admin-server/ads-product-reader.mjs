import {resolveVerifiedProductBinding} from './ads-product-binding.mjs';

// LOCAL CANDIDATE ONLY. No endpoint mounts this reader. Each dependency must be
// a trusted server-side implementation. In particular validateSourceAccess
// must enforce the real autobid owner's lifecycle, consent, delegation and
// authority state; it MUST NOT be implemented by merely returning true.
// Kept unmounted until source semantics, source/RLS privileges and real
// Supabase JWT/company isolation have been independently verified.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(`${v}T00:00:00Z`))&&new Date(`${v}T00:00:00Z`).toISOString().slice(0,10)===v;
const amount=v=>v===null||(typeof v==='number'&&Number.isFinite(v)&&v>=0);
const count=v=>v===null||(Number.isSafeInteger(v)&&v>=0);
const denied=()=>({status:'unavailable',reason:'access_denied'});
const safeEpoch=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?Date.parse(value):NaN;
const asRevision=value=>typeof value==='string'&&/^(0|[1-9][0-9]*)$/.test(value)&&Number.isSafeInteger(Number(value))?Number(value):Number.isSafeInteger(value)&&value>=0?value:null;
function boundGrant(grant,user,input,source,now) {
 return !!(grant&&source&&grant.actorId===user&&grant.companyId===input.companyId&&grant.connectionId===input.connectionId&&grant.companyStatus==='active'&&grant.membershipStatus==='active'&&grant.canReadAds===true&&grant.approvalStatus==='approved'&&uuid(grant.approvalProofId)&&safeEpoch(grant.approvalProofExpiresAt)>now&&source.id===input.connectionId&&source.active===true&&source.read_allowed===true&&uuid(source.owner_id)&&uuid(source.connection_generation)&&uuid(source.delegation_generation)&&uuid(source.authority_generation)&&asRevision(source.revision)!==null&&asRevision(grant.sourceRevision)===asRevision(source.revision)&&grant.sourceConnectionGeneration===source.connection_generation&&grant.sourceDelegationGeneration===source.delegation_generation&&grant.sourceAuthorityGeneration===source.authority_generation&&(source.delegation_expires_at===null||safeEpoch(source.delegation_expires_at)>now));
}
function grantSnapshot(g,s){return JSON.stringify([g.actorId,g.companyId,g.connectionId,g.companyStatus,g.membershipStatus,g.canReadAds,g.approvalStatus,g.approvalProofId,g.approvalProofExpiresAt,asRevision(g.sourceRevision),g.sourceConnectionGeneration,g.sourceDelegationGeneration,g.sourceAuthorityGeneration,s.owner_id,s.customer_id,s.ad_account_id,asRevision(s.revision),s.connection_generation,s.delegation_generation,s.authority_generation,s.delegation_expires_at]);}
function targetsSnapshot(targets,source,now){
 if(!Array.isArray(targets)||targets.length>50)throw Error('invalid_targets');
 const seen=new Set();
 return targets.map(target=>{
  if(seen.has(target?.product_id))throw Error('duplicate_target');seen.add(target?.product_id);
  const binding=resolveVerifiedProductBinding({connection:source,target,now});
  return {productId:binding.productId,fingerprint:binding.fingerprint,expiresAt:target.verified_until};
 }).sort((a,b)=>a.productId.localeCompare(b.productId));
}
function sanitize(row,expected,input,now){
 if(!row||row.connection_id!==input.connectionId||row.product_id!==expected.productId||row.binding_fingerprint!==expected.fingerprint||!date(row.metric_date)||row.metric_date<input.since||row.metric_date>input.until||!Number.isSafeInteger(row.observed_at_ms)||row.observed_at_ms<0||!(safeEpoch(row.expires_at)>now))throw Error('invalid_row');
 const payload=row.payload;
 if(!payload||!['observed','no_data'].includes(payload.status)||!Array.isArray(payload.hours)||payload.hours.length>24||(payload.status==='no_data'&&payload.hours.length)||(payload.status==='observed'&&!payload.hours.length))throw Error('invalid_row');
 const seen=new Set();
 const hours=payload.hours.map(h=>{
  if(!h||!Number.isInteger(h.hour)||h.hour<0||h.hour>23||seen.has(h.hour)||![h.impressions,h.clicks,h.purchases].every(count)||![h.spendWon,h.purchaseRevenue].every(amount)||!['purchase','unknown'].includes(h.conversionType))throw Error('invalid_row');
  seen.add(h.hour);
  return {hour:h.hour,impressions:h.impressions,clicks:h.clicks,spendWon:h.spendWon,purchases:h.conversionType==='purchase'?h.purchases:null,purchaseRevenue:h.conversionType==='purchase'?h.purchaseRevenue:null,conversionType:h.conversionType,roas:null};
 });
 return {productId:row.product_id,date:row.metric_date,observedAt:new Date(row.observed_at_ms).toISOString(),status:payload.status,hours};
}
export function createAdvertiserProductReader({verifySession,authorizeCompany,readSourceConnection,validateSourceAccess,listTargets,readProductRows,verifyFinalAuthority,now=Date.now}={}) {
 if(![verifySession,authorizeCompany,readSourceConnection,validateSourceAccess,listTargets,readProductRows,verifyFinalAuthority,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return async input=>{
  if(!input||typeof input.accessToken!=='string'||!input.accessToken.length||input.accessToken.length>8192||!uuid(input.companyId)||!uuid(input.connectionId)||!date(input.since)||!date(input.until)||input.since>input.until||Date.parse(input.until)-Date.parse(input.since)>30*86400000)return {status:'unavailable',reason:'invalid_request'};
  try {
   const user=await verifySession(input.accessToken);if(!uuid(user?.id))return denied();
   const scope={actorId:user.id,companyId:input.companyId,connectionId:input.connectionId};
   const grant=await authorizeCompany(scope),source=await readSourceConnection(scope),t=now();
   if(!Number.isFinite(t)||!boundGrant(grant,user.id,input,source,t)||await validateSourceAccess({scope,grant,source})!==true)return denied();
   const targets=targetsSnapshot(await listTargets({scope,source,limit:51}),source,t),rows=[],expiries=[];
   for(const target of targets){
    const page=await readProductRows({connectionId:source.id,productId:target.productId,bindingFingerprint:target.fingerprint,since:input.since,until:input.until,limit:1001-rows.length});
    if(!Array.isArray(page)||page.length+rows.length>1000)throw Error('invalid_rows');
    for(const row of page){rows.push(sanitize(row,target,input,t));expiries.push(row.expires_at);}
   }
   // Re-read all authority and every target before any response, including when
   // there were zero products; a switch/revocation during I/O denies results.
   const userAgain=await verifySession(input.accessToken);if(userAgain?.id!==user.id)return denied();
   const latest=await authorizeCompany(scope),sourceAgain=await readSourceConnection(scope),t2=now();
   if(!Number.isFinite(t2)||!boundGrant(latest,user.id,input,sourceAgain,t2)||grantSnapshot(grant,source)!==grantSnapshot(latest,sourceAgain)||await validateSourceAccess({scope,grant:latest,source:sourceAgain})!==true)return denied();
   if(expiries.some(value=>!(safeEpoch(value)>t2)) || JSON.stringify(targets)!==JSON.stringify(targetsSnapshot(await listTargets({scope,source:sourceAgain,limit:51}),sourceAgain,t2)))return denied();
   // Final trusted DB check must atomically re-read membership, approval proof,
   // source lifecycle/consent/generations, targets and retained row expiries
   // using its database clock. This dependency is not implemented or mounted.
   // Separate DBs cannot provide a global atomic guarantee; even with one DB,
   // a revocation may occur immediately after its transaction completes.
   const finalCheck=await verifyFinalAuthority({scope:{...scope},proofId:latest.approvalProofId,proofExpiresAt:latest.approvalProofExpiresAt,sourceRevision:asRevision(sourceAgain.revision),sourceConnectionGeneration:sourceAgain.connection_generation,sourceDelegationGeneration:sourceAgain.delegation_generation,sourceAuthorityGeneration:sourceAgain.authority_generation,sourceDelegationExpiresAt:sourceAgain.delegation_expires_at,targets:targets.map(x=>({...x})),rowExpiries:[...expiries]});
   const dbTime=safeEpoch(finalCheck?.checkedAt),localTime=now(),lastTime=Math.max(dbTime,localTime);
   if(finalCheck?.ok!==true||!Number.isFinite(dbTime)||!Number.isFinite(localTime)||dbTime<t2||!(safeEpoch(latest.approvalProofExpiresAt)>lastTime)||(sourceAgain.delegation_expires_at!==null&&!(safeEpoch(sourceAgain.delegation_expires_at)>lastTime))||targets.some(x=>!(safeEpoch(x.expiresAt)>lastTime))||expiries.some(value=>!(safeEpoch(value)>lastTime)))return denied();
   return {status:'ok',coverage:'unverified',roasAvailable:false,period:{since:input.since,until:input.until},rows};
  }catch{return {status:'unavailable',reason:'unavailable'};}
 };
}
