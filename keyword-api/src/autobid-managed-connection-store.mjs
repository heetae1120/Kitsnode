import {isManagedAutobidStandingEvidence} from './autobid-managed-connection-policy.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
export const managedConnectionReviewKeys=Object.freeze(['version','mode','connectionId','expectedRevision','customerId','adAccountId','evidence','readAllowed','configureAllowed','writeAllowed','authorityGeneration','registryVersion','connectionGeneration','delegationGeneration','reviewedAtMs','expiresAtMs','reviewDigest']);
export function validManagedConnectionEvidence(e){
 return exact(e,['reference','termsVersion','scope','expiresAt'])&&text(e.reference,500)&&text(e.termsVersion,100)&&text(e.scope,2000)&&typeof e.expiresAt==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.expiresAt)&&Number.isFinite(Date.parse(e.expiresAt))&&new Date(e.expiresAt).toISOString()===e.expiresAt;
}
export function validManagedConnectionAuthorizationEvidence(e,now=Date.now()){
 return integer(now)&&(isManagedAutobidStandingEvidence(e)||validManagedConnectionEvidence(e)&&e.termsVersion==='managed-autobid-v1'&&e.scope==='AUTOBID_CONFIGURE_WRITE'&&Date.parse(e.expiresAt)>now&&Date.parse(e.expiresAt)-now<=86400000);
}
export function validManagedConnectionReview(r,now=Date.now()){
 if(!exact(r,managedConnectionReviewKeys)||r.version!==1||!['connect','disconnect','authorize'].includes(r.mode)||!uuid(r.connectionId)||!integer(r.expectedRevision)||!numeric(r.customerId)||!numeric(r.adAccountId)||!validManagedConnectionEvidence(r.evidence)||!uuid(r.authorityGeneration)||typeof r.registryVersion!=='string'||!/^(0|[1-9][0-9]*)$/.test(r.registryVersion)||!integer(r.reviewedAtMs)||!integer(r.expiresAtMs)||!integer(now)||r.reviewedAtMs>now+1000||r.expiresAtMs<=now||r.expiresAtMs-r.reviewedAtMs>120000||r.expiresAtMs<=r.reviewedAtMs||!/^[a-f0-9]{64}$/.test(r.reviewDigest))return false;
 if(r.mode==='authorize')return r.expectedRevision>0&&uuid(r.connectionGeneration)&&uuid(r.delegationGeneration)&&r.readAllowed===true&&r.configureAllowed===true&&r.writeAllowed===true&&validManagedConnectionAuthorizationEvidence(r.evidence,now)&&(isManagedAutobidStandingEvidence(r.evidence)||Date.parse(r.evidence.expiresAt)-r.reviewedAtMs<=86400000)&&r.expiresAtMs<=Date.parse(r.evidence.expiresAt);
 return r.mode==='connect'?r.expectedRevision===0&&r.connectionGeneration===null&&r.delegationGeneration===null&&r.readAllowed===true&&r.configureAllowed===false&&r.writeAllowed===false&&Date.parse(r.evidence.expiresAt)>now:r.expectedRevision>0&&uuid(r.connectionGeneration)&&uuid(r.delegationGeneration)&&[r.readAllowed,r.configureAllowed,r.writeAllowed].every(x=>typeof x==='boolean');
}
/** Server only. This store neither discovers provider accounts nor receives
 * provider credentials. HTTP must verify the requested account mapping first. */
export function createAutobidManagedConnectionStore({enabled=false,pool,trustedAdminActorId,now=Date.now,onlineEnrollment=false}={}){
 if(enabled!==true)return Object.freeze({review:async()=>null,apply:async()=>null});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof now!=='function')throw TypeError('invalid_dependencies');
 const validActor=a=>uuid(a?.id)&&a.id.toLowerCase()===trustedAdminActorId.toLowerCase()&&uuid(a.sessionId)&&uuid(a.generation)&&integer(a.expiresAtMs)&&a.expiresAtMs>now();
 async function call(actor,action,input,operationId=null,signal){
  actor={...actor};try{input=structuredClone(input);}catch{return null;}
  if(!validActor(actor)||signal?.aborted)return null;let db,begun=false,committing=false;
  try{
   db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='10s'");
   if(signal?.aborted||!validActor(actor))throw Error('cancelled');
   const procedure=input.mode==='connect'&&onlineEnrollment?'connect_managed_advertiser':input.mode==='authorize'?(isManagedAutobidStandingEvidence(input.evidence)?(onlineEnrollment?'authorize_managed_advertiser':'authorize_standing_connection'):'authorize_managed_connection'):'managed_connection';
   const value=(await db.query(`SELECT kitsnode_autobid_admin.${procedure}($1,$2,$3,$4,$5,$6::jsonb,$7) AS value`,[actor.id,actor.sessionId,actor.expiresAtMs,actor.generation,action,JSON.stringify(input),operationId])).rows[0]?.value;
   if(signal?.aborted||!value||!validActor(actor)||action==='review'&&!validManagedConnectionReview(value,now())||action==='apply'&&(value.ok!==true||value.connectionId!==input.connectionId||value.mode!==input.mode||!integer(value.revision)||value.revision<1))throw Error('connection_unavailable');
   if((await db.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AS active',[actor.id,actor.sessionId,actor.expiresAtMs])).rows[0]?.active!==true)throw Error('session_expired');
   if(signal?.aborted||!validActor(actor))throw Error('cancelled');
   if(action==='review'){await db.query('ROLLBACK');begun=false;return value;}
   committing=true;await db.query('COMMIT');begun=false;return value;
  }catch{if(begun&&!committing)try{await db?.query('ROLLBACK');begun=false;}catch{}return null;}
  finally{try{db?.release(begun?Error('managed_connection_transaction_unconfirmed'):undefined);}catch{}}
 }
 return Object.freeze({
  async review({actor,mode,connectionId,adAccountId,customerId,evidence,signal}={}){
   if(mode==='authorize'){
    if(!uuid(connectionId)||!numeric(adAccountId)||!numeric(customerId)||!validManagedConnectionAuthorizationEvidence(evidence,now()))return null;
    return call(actor,'review',{mode,connectionId,adAccountId,customerId,evidence},null,signal);
   }
   if(mode==='connect'){
    if(connectionId!==undefined||!numeric(adAccountId)||!numeric(customerId)||!validManagedConnectionEvidence(evidence)||Date.parse(evidence.expiresAt)<=now())return null;
    return call(actor,'review',{mode,adAccountId,customerId,evidence},null,signal);
   }
   if(mode!=='disconnect'||!uuid(connectionId)||[adAccountId,customerId,evidence].some(x=>x!==undefined))return null;
   return call(actor,'review',{mode,connectionId},null,signal);
  },
  async apply({actor,operationId,review,signal}={}){
   if(!uuid(operationId)||!validManagedConnectionReview(review,now())||review.authorityGeneration!==actor?.generation)return null;
   return call(actor,'apply',review,operationId,signal);
  }
 });
}
