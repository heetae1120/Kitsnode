import {authorizePersistentConnection} from './autobid-admin-postgres-store.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const campaign=x=>typeof x==='string'&&/^cmp-[A-Za-z0-9-]{1,100}$/.test(x);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
const same=(a,b)=>json(a)===json(b);
const budget=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===2&&typeof x.useDailyBudget==='boolean'&&Number.isSafeInteger(x.dailyBudget)&&x.dailyBudget>=0&&x.dailyBudget<=1000000000&&(!x.useDailyBudget||x.dailyBudget>0);
const validScope=x=>uuid(x?.connectionId)&&campaign(x.campaignId);
const validActor=x=>uuid(x?.id)&&uuid(x?.sessionId)&&Number.isSafeInteger(x.expiresAtMs)&&x.expiresAtMs>=0;
const validBinding=x=>x&&(x.ownerId===null||uuid(x.ownerId))&&uuid(x.connectionId)&&/^[1-9][0-9]{0,15}$/.test(x.customerId)&&/^[1-9][0-9]{0,15}$/.test(x.adAccountId)&&Number.isSafeInteger(x.connectionRevision)&&x.connectionRevision>=0&&uuid(x.delegationGeneration)&&uuid(x.authorityGeneration)&&x.readAllowed===true&&typeof x.writeAllowed==='boolean'&&(x.connectionGeneration===undefined||uuid(x.connectionGeneration));
const unavailable=()=>({ok:false,reason:'unavailable'});

/** Private server-only intent ledger. Reservations and sending/unknown states
 * fence the entire campaign, not just one operation or process. No network
 * requests occur here; the provider must consume before its single PUT. */
export function createAutobidCampaignBudgetStore({enabled=false,pool,trustedAdminActorId,now=Date.now}={}){
 const off=Object.freeze({reserve:async()=>unavailable(),consume:async()=>unavailable(),finish:async()=>unavailable()});
 if(enabled!==true)return Object.freeze({resolveBinding:async()=>null,journal:off});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof now!=='function')throw TypeError('invalid_dependencies');
 const binding=c=>({ownerId:c.owner_id,connectionId:c.id,customerId:String(c.customer_id),adAccountId:String(c.ad_account_id),connectionRevision:Number(c.revision),connectionGeneration:c.connection_generation,delegationGeneration:c.delegation_generation,authorityGeneration:c.authority_generation,readAllowed:c.read_allowed===true,writeAllowed:c.write_allowed===true});
 async function transaction(input,capability,work){
  let db,begun=false,committing=false;
  try{
   if(!validActor(input.actor)||input.actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase()||!validScope(input)||input.signal?.aborted||now()>=input.actor.expiresAtMs)return null;
   db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='10s'");
   const c=await authorizePersistentConnection(db,{actor:input.actor,connectionId:input.connectionId,capability,trustedAdminActorId});if(!c)throw Error('unauthorized');
   const result=await work(db,c);
   if(!result||input.signal?.aborted||now()>=input.actor.expiresAtMs||(await db.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AS active',[input.actor.id,input.actor.sessionId,input.actor.expiresAtMs])).rows[0]?.active!==true)throw Error('authority_expired');
   if(capability!=='stop'&&(await db.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 AND active AND delegation_expires_at>clock_timestamp() AND connection_generation=$2 AND delegation_generation=$3',[c.id,c.connection_generation,c.delegation_generation])).rows.length!==1)throw Error('connection_expired');
   committing=true;await db.query('COMMIT');begun=false;return result;
  }catch{if(begun&&!committing)try{await db?.query('ROLLBACK');begun=false;}catch{}return null;}
  finally{db?.release(begun?Error('campaign_budget_transaction_unconfirmed'):undefined);}
 }
 function copy(input){try{return {...structuredClone({...input,signal:undefined}),signal:input?.signal};}catch{return null;}}
 const validIntent=x=>validScope(x)&&uuid(x.operationId)&&validBinding(x.binding)&&x.binding.connectionId===x.connectionId&&typeof x.requestFingerprint==='string'&&/^[a-f0-9]{64}$/.test(x.requestFingerprint);
 const matchesBinding=(c,b)=>{const current=binding(c);return validBinding(current)&&Object.keys(b).every(k=>same(b[k],current[k]));};
 const rpc=async(db,x,action)=>{const payload=Object.fromEntries(['connectionId','campaignId','operationId','binding','requestFingerprint','expectedBudget','desiredBudget','outcome','observedBudget','reason'].filter(k=>x[k]!==undefined).map(k=>[k,x[k]]));return (await db.query('SELECT kitsnode_autobid_admin.campaign_budget_intent($1,$2,$3,$4,$5::jsonb) AS value',[x.actor.id,x.actor.sessionId,x.actor.expiresAtMs,action,json(payload)])).rows[0]?.value??unavailable();};
 return Object.freeze({
  async resolveBinding(submitted={}){const input=copy(submitted);if(!input)return null;return transaction(input,'read',async(_db,c)=>{const b=binding(c);return validBinding(b)?b:null;});},
  journal:Object.freeze({
   async reserve(submitted={}){
    const x=copy(submitted);if(!x||!validIntent(x)||!budget(x.expectedBudget)||!budget(x.desiredBudget))return unavailable();
    return await transaction(x,'write',async(db,c)=>{
     if(!matchesBinding(c,x.binding)||!x.binding.writeAllowed)return unavailable();
     return rpc(db,x,'reserve');
    })??unavailable();
   },
   async consume(submitted={}){
    const x=copy(submitted);if(!x||!validIntent(x))return unavailable();
    return await transaction(x,'write',async(db,c)=>{
     if(!matchesBinding(c,x.binding)||!x.binding.writeAllowed)return unavailable();return rpc(db,x,'consume');
    })??unavailable();
   },
   async finish(submitted={}){
    const x=copy(submitted);if(!x||!validIntent(x)||!['applied','unknown','blocked'].includes(x.outcome)||(x.observedBudget!==undefined&&!budget(x.observedBudget))||(x.reason!==undefined&&(typeof x.reason!=='string'||!/^[a-z0-9_]{1,100}$/.test(x.reason))))return unavailable();
    // Settling an already consumed intent is bookkeeping, not a new provider
    // authorization. It remains possible after delegation expires, under the
    // existing stop-only identity boundary; an unknown result never unlocks.
    return await transaction(x,'stop',async(db)=>{
     return rpc(db,x,'finish');
    })??unavailable();
   }
  })
 });
}
