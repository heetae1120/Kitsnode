import {createHmac,timingSafeEqual} from 'node:crypto';

const SOURCE='naver_shopping_dom_shp_v1';
const challengeKeys=['id','nonce','collectorId','connectionId','campaignId','groupId','productId','profileId','profileRevision','keyword','device','surface','bid','issuedAtMs','expiresAtMs','sourceContract'];
const captureKeys=['ok','status','sourceContract','keyword','device','surface','page','observedAtMs','coverage','complete','searchedThroughRank','ads'];
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const whole=(x,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const entity=(x,prefix)=>typeof x==='string'&&new RegExp(`^${prefix}-[A-Za-z0-9-]{1,100}$`).test(x);
const collector=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,100}$/.test(x);
const keyword=x=>typeof x==='string'&&x===x.trim().normalize('NFC')&&x.length>0&&x.length<=100&&!/[\u0000-\u001f\u007f]/u.test(x);
const fail=reason=>Object.freeze({ok:false,reason});

/** Exact, canonical 32-byte base64url only; padded/base64 aliases are rejected. */
function bytes32(value){
 if(typeof value!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(value))return null;
 const bytes=Buffer.from(value,'base64url');return bytes.length===32&&bytes.toString('base64url')===value?bytes:null;
}

export function validRankCollectorChallenge(c){
 return exact(c,challengeKeys)&&uuid(c.id)&&bytes32(c.nonce)!==null&&collector(c.collectorId)&&uuid(c.connectionId)&&entity(c.campaignId,'cmp')&&entity(c.groupId,'grp')&&entity(c.productId,'nad')&&uuid(c.profileId)&&whole(c.profileRevision,1)&&keyword(c.keyword)&&c.device==='PC'&&c.surface==='SHOPPING_SEARCH'&&whole(c.bid,50,100000)&&c.bid%10===0&&whole(c.issuedAtMs,0,8640000000000000)&&whole(c.expiresAtMs,c.issuedAtMs+1,8640000000000000)&&c.expiresAtMs-c.issuedAtMs<=120000&&c.sourceContract===SOURCE;
}

export function validRankCollectorCapture(c){
 if(!exact(c,captureKeys)||c.ok!==true||c.status!=='observed'||c.sourceContract!==SOURCE||!keyword(c.keyword)||c.device!=='PC'||c.surface!=='SHOPPING_SEARCH'||c.page!==1||!whole(c.observedAtMs,0,8640000000000000)||c.coverage!=='rendered_dom_only'||c.complete!==false||!whole(c.searchedThroughRank,0,100)||!Array.isArray(c.ads)||c.ads.length<1||c.ads.length>100)return false;
 const ads=new Set(),ranks=new Set();let previous=0;
 for(const a of c.ads){if(!exact(a,['adId','rank','slotRank','shoppingProductId'])||!entity(a.adId,'nad')||!whole(a.rank,1,100)||a.rank<=previous||!whole(a.slotRank,1,10000)||typeof a.shoppingProductId!=='string'||!/^[1-9][0-9]{0,19}$/.test(a.shoppingProductId)||ads.has(a.adId))return false;ads.add(a.adId);ranks.add(a.rank);previous=a.rank;}
 let prefix=0;while(ranks.has(prefix+1))prefix++;return prefix===c.searchedThroughRank;
}

// Called only on closed, validated records: no implicit toJSON, getters,
// undefined values or extra keys participate in the signed representation.
function canonical(value){
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(object(value))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
function currentTime(now){try{const value=typeof now==='function'?now():now;return whole(value,0,8640000000000000)?value:null;}catch{return null;}}
function withinWindow(challenge,capture,now,maxAgeMs){
 return now!==null&&whole(maxAgeMs,1,120000)&&challenge.issuedAtMs<=now&&now<=challenge.expiresAtMs&&capture.observedAtMs>=challenge.issuedAtMs&&capture.observedAtMs<=challenge.expiresAtMs&&capture.observedAtMs<=now&&now-capture.observedAtMs<=maxAgeMs&&capture.keyword===challenge.keyword&&capture.sourceContract===challenge.sourceContract&&capture.device===challenge.device&&capture.surface===challenge.surface;
}
function copyEnvelope(challenge,capture){
 // Inputs may cross a process boundary. Copy before the first await so a caller
 // cannot change a binding while a protected secret lookup is pending.
 try{const copy=structuredClone({challenge,capture});return validRankCollectorChallenge(copy.challenge)&&validRankCollectorCapture(copy.capture)?copy:null;}catch{return null;}
}
function digest(envelope,secret){
 const bytes=bytes32(secret);if(!bytes)return null;
 try{return createHmac('sha256',bytes).update(canonical(envelope),'utf8').digest();}finally{bytes.fill(0);}
}

/** Main-process only. `ownsSnapshot` must attest the original object returned by
 * the isolated native collector, never a renderer-provided JSON copy. This
 * signer does not authorize bid changes or establish a provider group binding. */
export function createRankCollectorSigner({collectorId,getSecret,ownsSnapshot,now=Date.now,maxAgeMs=120000}={}){
 if(!collector(collectorId)||typeof getSecret!=='function'||typeof ownsSnapshot!=='function'||typeof now!=='function'||!whole(maxAgeMs,1,120000))throw TypeError('invalid_configuration');
 return Object.freeze({async sign(input){
  try{
   if(!exact(input,['challenge','capture']))return fail('untrusted_capture');
   const capture=input.capture,challenge=input.challenge;if(ownsSnapshot(capture)!==true)return fail('untrusted_capture');
   const envelope=copyEnvelope(challenge,capture);if(!envelope||envelope.challenge.collectorId!==collectorId)return fail('invalid_envelope');
   if(!withinWindow(envelope.challenge,envelope.capture,currentTime(now),maxAgeMs))return fail('capture_not_fresh');
   const secret=await getSecret(collectorId);
   if(!withinWindow(envelope.challenge,envelope.capture,currentTime(now),maxAgeMs))return fail('capture_not_fresh');
   const hash=digest(envelope,secret);if(!hash)return fail('collector_unavailable');
   return Object.freeze({ok:true,signature:hash.toString('base64url')});
  }catch{return fail('collector_unavailable');}
 }});
}

/** Signature/freshness verification only. Replaying a valid envelope can pass
 * this pure verifier; the trusted store must consume each challenge once and
 * recheck current session, delegation, profile revision, rule and bid binding. */
export async function verifyRankCollectorEnvelope({challenge,capture,signature,getCollectorSecret,now=Date.now,maxAgeMs=120000}={}){
 try{
  const actual=bytes32(signature),envelope=copyEnvelope(challenge,capture);
  if(!actual||!envelope||typeof getCollectorSecret!=='function'||!whole(maxAgeMs,1,120000))return fail('invalid_envelope');
  if(!withinWindow(envelope.challenge,envelope.capture,currentTime(now),maxAgeMs))return fail('capture_not_fresh');
  const secret=await getCollectorSecret(envelope.challenge.collectorId);
  if(!withinWindow(envelope.challenge,envelope.capture,currentTime(now),maxAgeMs))return fail('capture_not_fresh');
  const expected=digest(envelope,secret);if(!expected||!timingSafeEqual(expected,actual))return fail('signature_invalid');
  return Object.freeze({ok:true,collectorId:envelope.challenge.collectorId,challengeId:envelope.challenge.id});
 }catch{return fail('verification_unavailable');}
}

/** Adapter expected by the authenticated HTTP/store composition. */
export function createRankCollectorEnvelopeVerifier({getCollectorSecret,now=Date.now,maxAgeMs=120000}={}){
 if(typeof getCollectorSecret!=='function'||typeof now!=='function'||!whole(maxAgeMs,1,120000))throw TypeError('invalid_configuration');
 return async envelope=>{
  if(!exact(envelope,['challenge','capture','signature']))return false;
  return (await verifyRankCollectorEnvelope({...envelope,getCollectorSecret,now,maxAgeMs})).ok===true;
 };
}
