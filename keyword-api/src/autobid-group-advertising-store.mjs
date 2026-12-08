import {authorizePersistentConnection} from './autobid-admin-postgres-store.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const id=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const scope=x=>uuid(x?.connectionId)&&id(x.campaignId,'cmp')&&id(x.groupId,'grp')&&id(x.productId,'nad');
const actor=x=>uuid(x?.id)&&uuid(x.sessionId)&&Number.isSafeInteger(x.expiresAtMs);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
const fail=()=>({ok:false,reason:'unavailable'});
export function createAutobidGroupAdvertisingStore({enabled=false,pool,trustedAdminActorId,now=Date.now}={}){
 const disabled=Object.freeze({reserve:async()=>fail(),consume:async()=>fail(),finish:async()=>fail()});if(enabled!==true)return Object.freeze({resolveBinding:async()=>null,journal:disabled});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof now!=='function')throw TypeError('invalid_dependencies');
 const base=c=>({ownerId:c.owner_id,connectionId:c.id,customerId:String(c.customer_id),adAccountId:String(c.ad_account_id),connectionRevision:Number(c.revision),connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,authorityGeneration:c.authority_generation,readAllowed:c.read_allowed===true,writeAllowed:c.write_allowed===true});
 async function call(submitted,action){
  let x;try{x=structuredClone(submitted);}catch{return null;}if(!scope(x)||!actor(x.actor)||x.actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase()||now()>=x.actor.expiresAtMs)return null;
  if(action!=='state'&&(!uuid(x.operationId)||!x.binding||x.binding.connectionId!==x.connectionId||typeof x.requestFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(x.requestFingerprint)))return null;
  if(action==='reserve'&&(!['expectedEnabled','desiredEnabled'].every(k=>typeof x[k]==='boolean')))return null;if(action==='finish'&&(!['applied','unknown','blocked'].includes(x.outcome)||x.observedEnabled!==undefined&&typeof x.observedEnabled!=='boolean'||x.reason!==undefined&&(typeof x.reason!=='string'||!/^[a-z0-9_]{1,100}$/.test(x.reason))))return null;
  let db,begun=false,committing=false;
  try{db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='10s'");const c=await authorizePersistentConnection(db,{actor:x.actor,connectionId:x.connectionId,capability:action==='state'?'read':action==='finish'?'stop':'write',trustedAdminActorId});if(!c)throw Error('unavailable');
   const payload=Object.fromEntries(['connectionId','campaignId','groupId','productId','operationId','binding','requestFingerprint','expectedEnabled','desiredEnabled','outcome','observedEnabled','reason'].filter(k=>x[k]!==undefined).map(k=>[k,x[k]]));
   const value=(await db.query('SELECT kitsnode_autobid_admin.group_advertising_action($1,$2,$3,$4,$5::jsonb) AS value',[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs,action,json(payload)])).rows[0]?.value;
   if(!value||now()>=x.actor.expiresAtMs||(await db.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AS active',[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs])).rows[0]?.active!==true)throw Error('unavailable');
   if(action!=='finish'&&(await db.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 AND active AND delegation_expires_at>clock_timestamp() AND connection_generation=$2 AND delegation_generation=$3',[c.id,c.connection_generation,c.delegation_generation])).rows.length!==1)throw Error('unavailable');
   if(action==='state'&&!/^[a-f0-9]{64}$/.test(value.cohortControlFingerprint))throw Error('cohort_unavailable');
   committing=true;await db.query('COMMIT');begun=false;return action==='state'?value.ok===true?{...base(c),automationRunning:value.automationRunning,inFlight:value.inFlight,cohortControlFingerprint:value.cohortControlFingerprint}:null:value;
  }catch{if(begun&&!committing)try{await db?.query('ROLLBACK');begun=false;}catch{}return null;}finally{db?.release(begun?Error('group_advertising_transaction_unconfirmed'):undefined);}
 }
 return Object.freeze({resolveBinding:x=>call(x,'state'),journal:Object.freeze({reserve:async x=>await call(x,'reserve')??fail(),consume:async x=>await call(x,'consume')??fail(),finish:async x=>await call(x,'finish')??fail()})});
}
