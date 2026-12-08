import {validProductDraft} from './autobid-product-draft-http.mjs';

export const profileUuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const text=(x,max)=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
export function validAdvertisingProfileScope(x){return profileUuid(x?.connectionId)&&[['campaignId','cmp'],['groupId','grp'],['productId','nad']].every(([k,p])=>typeof x[k]==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x[k]));}
export function validAdvertisingProfileData(x){
 if(!exact(x,['name','settings','representativeKeyword','searchSurface','device','schedule'])||!text(x.name,80)||!validProductDraft(x.settings)||!(x.representativeKeyword===null||text(x.representativeKeyword,100))||!['shopping','integrated'].includes(x.searchSurface)||!['pc','mobile','both'].includes(x.device))return false;
 const s=x.schedule;if(!exact(s,['mode','startDate','endDate','endAction'])||!['bid_only','stop_ad'].includes(s.endAction))return false;
 try{return s.mode==='weekly'?s.startDate===null&&s.endDate===null:s.mode==='dated'&&date(s.startDate)&&date(s.endDate)&&s.startDate<=s.endDate;}catch{return false;}
}
export function validAdvertisingProfileRequest(x){
 if(x?.action==='overview')return exact(x,['action','connectionId'])&&profileUuid(x.connectionId);
 if(!validAdvertisingProfileScope(x))return false;
 const scope=['action','connectionId','campaignId','groupId','productId'];
 if(x.action==='list')return exact(x,scope);
 if(x.action==='read')return exact(x,[...scope,'profileId'])&&profileUuid(x.profileId);
 const mutation=[...scope,'generation','operationId','expectedRevision','profileId'];
 if(!profileUuid(x.generation)||!profileUuid(x.operationId)||!profileUuid(x.profileId)||!Number.isSafeInteger(x.expectedRevision)||x.expectedRevision<0||x.expectedRevision>=Number.MAX_SAFE_INTEGER)return false;
 if(x.action==='save')return exact(x,[...mutation,'data'])&&validAdvertisingProfileData(x.data);
 if(x.action==='duplicate')return exact(x,[...mutation,'newProfileId','name'])&&profileUuid(x.newProfileId)&&x.newProfileId!==x.profileId&&text(x.name,80)&&x.expectedRevision>0;
 return ['delete','select'].includes(x.action)&&exact(x,mutation)&&x.expectedRevision>0;
}

/** Persistence only. Selecting a profile never authorizes timers, rank claims,
 * keyword exclusions or provider changes. All caller objects are copied before
 * waiting for a database connection. */
export function createAutobidAdvertisingProfilesStore({enabled=false,pool,trustedAdminActorId}={}){
 if(enabled!==true)return Object.freeze({call:async()=>null});
 if(typeof pool?.connect!=='function'||!profileUuid(trustedAdminActorId))throw TypeError('invalid_dependencies');
 return Object.freeze({async call({actor,input}={}){
  try{actor=structuredClone(actor);input=structuredClone(input);}catch{return null;}
  if(!profileUuid(actor?.id)||actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase()||!profileUuid(actor.sessionId)||!Number.isSafeInteger(actor.expiresAtMs)||!validAdvertisingProfileRequest(input))return null;
  let db,begun=false,committing=false;
  try{
   db=await pool.connect();await db.query('BEGIN');begun=true;
   await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='10s'");
   const row=(await db.query('SELECT kitsnode_autobid_admin.advertising_profiles($1,$2,$3,$4::jsonb) AS value',[actor.id,actor.sessionId,actor.expiresAtMs,JSON.stringify(input)])).rows[0]?.value;
   if(!row||typeof row!=='object')throw Error('profile_unavailable');
   const stillAuthorized=(await db.query("SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AND EXISTS(SELECT FROM kitsnode_autobid_admin.connections WHERE id=$4 AND active AND read_allowed AND delegation_expires_at>clock_timestamp()) AND ($8::boolean OR EXISTS(SELECT FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$4 AND product_id=$5 AND campaign_id=$6 AND group_id=$7 AND active AND verified_until>clock_timestamp())) AS active",[actor.id,actor.sessionId,actor.expiresAtMs,input.connectionId,input.productId??null,input.campaignId??null,input.groupId??null,input.action==='overview'])).rows[0]?.active;
   if(stillAuthorized!==true)throw Error('profile_authority_expired');
   committing=true;await db.query('COMMIT');begun=false;return row;
  }catch{if(begun&&!committing)try{await db?.query('ROLLBACK');begun=false;}catch{}return null;}
  finally{db?.release(begun?Error('profile_transaction_unconfirmed'):undefined);}
 }});
}
