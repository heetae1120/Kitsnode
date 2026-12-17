import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {validRankCollectorChallenge,validRankCollectorCapture} from './autobid-rank-collector-auth.mjs';
import {bindShoppingAdRankObservation} from './autobid-shopping-rank-observation.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
const digest=x=>createHash('sha256').update(typeof x==='string'?x:json(x)).digest('hex');
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const actorOK=x=>uuid(x?.id)&&uuid(x.sessionId)&&Number.isSafeInteger(x.expiresAtMs)&&x.expiresAtMs>0;
export const validRankSourceIssue=x=>exact(x,['connectionId','campaignId','groupId','productId','profileId','profileRevision','collectorId'])&&uuid(x.connectionId)&&id(x.campaignId,'cmp')&&id(x.groupId,'grp')&&id(x.productId,'nad')&&uuid(x.profileId)&&Number.isSafeInteger(x.profileRevision)&&x.profileRevision>0&&typeof x.collectorId==='string'&&/^[A-Za-z0-9._:-]{1,100}$/.test(x.collectorId);

/** Config server only. The signature verifier and collector registration check
 * are trusted injected dependencies, never renderer booleans. Credentials and
 * source keys are absent from database rows and return values. */
export function createAutobidRankObservationStore({enabled=false,pool,trustedAdminActorId,isCollectorRegistered,verifyCollectorEnvelope,now=Date.now}={}){
 const off=Object.freeze({issue:async()=>null,ingest:async()=>null});if(enabled!==true)return off;
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||![isCollectorRegistered,verifyCollectorEnvelope,now].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 async function rpc(actor,action,input){
  let db,begun=false,committing=false;
  try{if(!actorOK(actor)||actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase()||now()>=actor.expiresAtMs)return null;
   db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='10s'");
   const value=(await db.query('SELECT kitsnode_autobid_admin.rank_observation_source($1,$2,$3,$4,$5::jsonb) AS value',[actor.id,actor.sessionId,actor.expiresAtMs,action,json(input)])).rows[0]?.value;
   if(!value||now()>=actor.expiresAtMs||(await db.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AS active',[actor.id,actor.sessionId,actor.expiresAtMs])).rows[0]?.active!==true)throw Error('source_unavailable');
   committing=true;await db.query('COMMIT');begun=false;return value;
  }catch{if(begun&&!committing)try{await db?.query('ROLLBACK');begun=false;}catch{}return null;}
  finally{db?.release(begun?Error('rank_source_transaction_unconfirmed'):undefined);}
 }
 return Object.freeze({
  async issue({actor,input}={}){
   try{actor=structuredClone(actor);input=structuredClone(input);if(!actorOK(actor)||!validRankSourceIssue(input)||await isCollectorRegistered(input.collectorId)!==true)return null;
    const nonce=randomBytes(32).toString('base64url'),value=await rpc(actor,'issue',{...input,challengeId:randomUUID(),nonceHash:digest(nonce)});if(value?.ok!==true)return value;
    const challenge={...value.challenge,nonce};if(!validRankCollectorChallenge(challenge))return null;return {ok:true,challenge};
   }catch{return null;}
  },
  async ingest({actor,challenge,capture,signature}={}){
   try{const copy=structuredClone({actor,challenge,capture,signature});({actor,challenge,capture,signature}=copy);
    if(!actorOK(actor)||!validRankCollectorChallenge(challenge)||!validRankCollectorCapture(capture)||Buffer.byteLength(json({challenge,capture,signature}))>131072||await isCollectorRegistered(challenge.collectorId)!==true||await verifyCollectorEnvelope({challenge,capture,signature})!==true)return null;
    const expected={connectionId:challenge.connectionId,campaignId:challenge.campaignId,groupId:challenge.groupId,productId:challenge.productId,keyword:challenge.keyword,device:challenge.device,surface:challenge.surface};
    const mapped=bindShoppingAdRankObservation({capture,expected,collectorId:challenge.collectorId,nowMs:now()});if(mapped.ok!==true)return null;
    return rpc(actor,'ingest',{challenge,nonceHash:digest(challenge.nonce),observation:mapped.observation,captureFingerprint:digest(capture)});
   }catch{return null;}
  }
 });
}

/** Worker-only source adapter. The private RPC reuses the existing claim,
 * authority, generation and budget checks. Receipt objects are locally minted
 * and cannot be restored from JSON. No configuration pool is silently reused. */
export function createAutobidRankObservationReader({enabled=false,pool,trustedAdminActorId,maxLatenessMs=60000,collectorId=null}={}){
 const off=Object.freeze({classify:async()=>null,resolveProfileForClaim:async()=>null,readRankObservations:async()=>null,verifyRankObservations:async()=>false});if(enabled!==true)return off;
 if(typeof pool?.query!=='function'||!uuid(trustedAdminActorId)||!Number.isSafeInteger(maxLatenessMs)||maxLatenessMs<1||maxLatenessMs>599999||collectorId!==null&&(typeof collectorId!=='string'||!/^[A-Za-z0-9._:-]{1,100}$/.test(collectorId)))throw TypeError('invalid_dependencies');
 const sourceMatches=e=>Array.isArray(e?.observations)&&e.observations.length===2&&e.observations.every(o=>o.collectorId===e.observations[0].collectorId&&(collectorId===null||o.collectorId===collectorId));
 const receipts=new WeakMap();
 const rpc=async claim=>{try{if(!uuid(claim?.ruleId)||!uuid(claim.attemptId)||!uuid(claim.connectionId))return null;const body=json(structuredClone(claim));if(Buffer.byteLength(body)>65536)return null;return (await pool.query({text:'SELECT kitsnode_autobid_admin.rank_observation_worker($1,$2::jsonb,$3) AS value',values:[trustedAdminActorId,body,maxLatenessMs],query_timeout:12000})).rows[0]?.value??null;}catch{return null;}};
 return Object.freeze({
  async classify(input){
   try{if(!object(input)||Object.keys(input).length!==1||!(Object.hasOwn(input,'claim')||Object.hasOwn(input,'binding')))return null;const subject=input.claim??input.binding;if(!uuid(subject?.ruleId))return null;
    const body=json(structuredClone({action:'classify',...input}));if(Buffer.byteLength(body)>65536)return null;
    const value=(await pool.query({text:'SELECT kitsnode_autobid_admin.rank_observation_worker($1,$2::jsonb,$3) AS value',values:[trustedAdminActorId,body,maxLatenessMs],query_timeout:12000})).rows[0]?.value;
    if(!object(value)||!['legacy','observed','hold'].includes(value.mode)||!object(value.binding)||value.binding.ruleId!==subject.ruleId||!Number.isSafeInteger(value.ruleVersion)||value.ruleVersion<0||!Number.isSafeInteger(value.controlVersion)||value.controlVersion<0||value.mode==='observed'&&(!uuid(value.profileId)||!Number.isSafeInteger(value.profileRevision)||value.profileRevision<1)||value.mode!=='observed'&&(value.profileId!==null||value.profileRevision!==null))return null;
    return structuredClone(value);
   }catch{return null;}
  },
  async resolveProfileForClaim({claim}={}){const value=await rpc(claim);return value?.enabled===true?{enabled:true,profile:value.profile,binding:value.binding}:null;},
  async readRankObservations({claim,snapshot,profile}={}){
   const value=await rpc(claim),e=value?.evidence;if(value?.enabled!==true||!e||value.profile.id!==profile?.id||value.profile.revision!==profile.revision||e.bid!==snapshot?.bid||!sourceMatches(e)||!Array.isArray(e.observationIds)||e.observationIds.length!==2)return null;
   const receipt=Object.freeze({});receipts.set(receipt,{claim:digest(claim),profileId:profile.id,profileRevision:profile.revision,evidence:json(e)});return {...e,receipt};
  },
  async verifyRankObservations({claim,snapshot,profile,observations,lastChangedAtMs,receipt}={}){
   const saved=receipts.get(receipt);if(!saved||saved.claim!==digest(claim)||saved.profileId!==profile?.id||saved.profileRevision!==profile.revision)return false;
   const value=await rpc(claim),e=value?.evidence;if(value?.enabled!==true||!e||value.profile.id!==profile.id||value.profile.revision!==profile.revision||e.bid!==snapshot?.bid||!sourceMatches(e)||e.lastChangedAtMs!==lastChangedAtMs||json(e)!==saved.evidence)return false;
   // Assembly intentionally strips optional display fields from observations.
   const keys=['connectionId','campaignId','groupId','productId','keyword','device','surface','placement','groupAttribution','collectorId','observedAtMs','status','rank','searchedThroughRank','coverage','complete'];
   const comparable=x=>x.map(row=>Object.fromEntries(keys.filter(k=>row[k]!==undefined).map(k=>[k,row[k]])));
   return json(comparable(e.observations))===json(comparable(observations));
  }
 });
}
