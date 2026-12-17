import {createHash, randomUUID} from 'node:crypto';
import {validAdvertiserPreferences} from './advertiser-request-http.mjs';
import {isManagedAutobidStandingEvidence} from './autobid-managed-connection-policy.mjs';
import {validProductDraft} from './autobid-product-draft-http.mjs';
import {fingerprintPerformanceBinding} from './autobid-performance-report.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{0,15}$/.test(x);
const rev=x=>Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;
const product=x=>typeof x==='string'&&/^nad-[A-Za-z0-9-]{1,100}$/.test(x);
const identifier=(x,p)=>typeof x==='string'&&new RegExp(`^${p}-[A-Za-z0-9-]{1,100}$`).test(x);
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\u0000-\u001f\u007f]/.test(x);
const validActor=x=>uuid(x?.id)&&uuid(x?.sessionId)&&(x.expiresAtMs===undefined||Number.isSafeInteger(x.expiresAtMs)&&x.expiresAtMs>=0);
const toRevision=x=>{const n=Number(x);if(!Number.isSafeInteger(n)||n<0)throw Error('invalid_revision');return n;};
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const json=x=>JSON.stringify(canonical(x));
function authorityGeneration(registry){const bytes=createHash('sha256').update('kitsnode-admin-registry\0').update(JSON.stringify({version:String(registry.version),ids:registry.ids.map(x=>x.toLowerCase()).sort()})).digest().subarray(0,16);bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;const hex=bytes.toString('hex');return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;}
async function activeSession(client,actor){
  return (await client.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AS active',[actor.id,actor.sessionId,actor.expiresAtMs??null])).rows[0]?.active===true;
}
async function lockAdministrator(client,actor,trustedAdminActorId){
  if(!validActor(actor)||!uuid(trustedAdminActorId)||actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase())return null;
  // Narrow private functions own the Auth/registry locks. The configuration
  // server never receives direct Auth UPDATE or protected-registry access.
  const registry=(await client.query('SELECT * FROM kitsnode_autobid_admin.lock_registry()')).rows[0];
  if(registry?.ready!==true||!/^(0|[1-9][0-9]*)$/.test(String(registry.version))||!Array.isArray(registry.ids)||!registry.ids.every(uuid))return null;
  if(!registry.ids.some(id=>id.toLowerCase()===actor.id.toLowerCase()))return null;
  const subject=(await client.query('SELECT * FROM kitsnode_autobid_admin.lock_subject($1)',[actor.id])).rows[0];
  if(subject?.present!==true||subject.healthy!==true)return null;
  if((await client.query('SELECT kitsnode_autobid_admin.lock_session($1,$2,$3) AS active',[actor.id,actor.sessionId,actor.expiresAtMs??null])).rows[0]?.active!==true)return null;
  return registry;
}
/** Shared with existing withdrawal reservation: owner Auth row, then its same
 * advisory lock, then marker rows. Call BEFORE locking advertiser connection. */
export async function lockPersistentOwnerLifecycle(client,ownerId,{allowBlocked=false}={}){
  if(!uuid(ownerId))return false;
  const owner=(await client.query('SELECT * FROM kitsnode_autobid_admin.lock_subject($1)',[ownerId])).rows[0];
  if(owner?.present!==true)return false;
  const blocks=(await client.query('SELECT * FROM kitsnode_autobid_admin.lock_lifecycle($1)',[ownerId])).rows[0];
  if(!blocks||typeof blocks.legacy_blocked!=='boolean'||typeof blocks.current_blocked!=='boolean')return false;
  if(allowBlocked)return true;
  // Re-read health after the advisory/marker wait; a wall-clock ban can expire
  // or a withdrawal can settle while this transaction waits for a lock.
  const healthy=(await client.query('SELECT kitsnode_autobid_admin.subject_health($1) AS healthy',[ownerId])).rows[0]?.healthy===true;
  return healthy&&!blocks.legacy_blocked&&!blocks.current_blocked;
}
/** Inside caller BEGIN only. Fixed lock order: registry, subject, user, session,
 * connection. Execution callers must use this order and recheck time-dependent
 * authority before committing. `stop` remains available after disconnection. */
export async function authorizePersistentConnection(client,{actor,connectionId,capability='read',trustedAdminActorId}={}){
  if(!uuid(connectionId)||!['read','configure','write','stop'].includes(capability))return null;
  actor=Object.freeze({...actor});
  const registry=await lockAdministrator(client,actor,trustedAdminActorId);if(!registry)return null;
  const ref=(await client.query('SELECT owner_id FROM kitsnode_autobid_admin.connections WHERE id=$1',[connectionId])).rows[0];
  if(!ref||ref.owner_id!==null&&!await lockPersistentOwnerLifecycle(client,ref.owner_id,{allowBlocked:capability==='stop'}))return null;
  const row=(await client.query('SELECT *, delegation_expires_at>clock_timestamp() AS delegation_current FROM kitsnode_autobid_admin.lock_connection($1)',[connectionId])).rows[0];
  if(!row||row.owner_id!==ref.owner_id)return null;
  // Keep the original locks and both freshness checks, in one DB round trip.
  const fresh=(await client.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AS active, ($4::boolean OR EXISTS(SELECT 1 FROM kitsnode_autobid_admin.connections WHERE id=$5 AND delegation_expires_at>clock_timestamp())) AS current',[actor.id,actor.sessionId,actor.expiresAtMs??null,capability==='stop',connectionId])).rows[0];
  if(fresh?.active!==true)return null;
  if(capability!=='stop'&&(!row.active||!row.delegation_current||row[`${capability}_allowed`]!==true||fresh.current!==true))return null;
  return {...row,authority_generation:authorityGeneration(registry)};
}

/** Private PostgreSQL persistence, server only. A pool is injected and no
 * connection occurs until a method is called. Install source migration first;
 * never pass a service pool or this store into a renderer. */
export function createAutobidAdminPostgresStore({enabled=false,pool,trustedAdminActorId,allowReadOnlyDraftEditing=false}={}){
  const off={read:async()=>null,save:async()=>null};
  if(enabled!==true)return Object.freeze({preferences:off,productDrafts:off,allowRequest:async()=>false,administratorState:async()=>({active:false}),authorize:async()=>null,resolveConnection:async()=>null,resolveReportTarget:async()=>null,resolveBudgetTarget:async()=>null,listCollectionTargets:async()=>null,collectionDue:async()=>null,listConnections:async()=>null,recordConnection:async()=>null,disconnectConnection:async()=>null,recordVerifiedTarget:async()=>null,recordCatalogTargets:async()=>null});
  if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof allowReadOnlyDraftEditing!=='boolean')throw TypeError('invalid_dependencies');
  async function transaction(submittedActor,work){
    const actor=Object.freeze({...submittedActor});
    if(!validActor(actor))return null;
    const client=await pool.connect();let begun=false;
    try{
      await client.query('BEGIN');begun=true;await client.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='5s'");
      const result=await work(client,actor);
      // Denied operations never publish a result or retain incidental writes.
      if(result===null||result===undefined){await client.query('ROLLBACK');begun=false;return null;}
      if(!await activeSession(client,actor))throw Error('session_expired');
      await client.query('COMMIT');begun=false;return result;
    }catch(error){if(begun)await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }
  const guard=(client,actor,connectionId,capability)=>authorizePersistentConnection(client,{actor,connectionId,capability,trustedAdminActorId});
  const binding=row=>({ownerId:row.owner_id,connectionId:row.id,customerId:row.customer_id,connectionRevision:toRevision(row.revision),delegationGeneration:row.delegation_generation,authorityGeneration:row.authority_generation,readAllowed:true});
  async function operation(client,input,payload,write){
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[input.operationId]);
    const prior=(await client.query('SELECT * FROM kitsnode_autobid_admin.operations WHERE id=$1',[input.operationId])).rows[0];
    if(prior){
      if(prior.actor_id!==input.actor.id||prior.session_id!==input.actor.sessionId||prior.connection_id!==input.connectionId||prior.kind!==input.kind||json(prior.payload)!==json(payload))return {ok:false};
      return {ok:true,...prior.result,replayed:true};
    }
    const result=await write();if(result?.ok!==true)return result;
    await client.query('INSERT INTO kitsnode_autobid_admin.operations(id,actor_id,session_id,connection_id,kind,payload,result) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)',[input.operationId,input.actor.id,input.actor.sessionId,input.connectionId,input.kind,json(payload),json(result)]);
    return {...result,replayed:false};
  }
  function documentStore(kind){
    const draft=kind==='product',field=draft?'settings':'preferences',table=draft?'product_drafts':'preferences';
    return Object.freeze({
      async read(input={}){
        input={...input,actor:{...input.actor}};
        const connectionId=draft?input.connectionId:input.scopeId;
        if(!uuid(connectionId)||draft&&!product(input.productId))return null;
        return transaction(input.actor,async (client,actor)=>{
          const c=await guard(client,actor,connectionId,'read');if(!c)return null;
          if(draft&&!await verifiedTarget(client,c,input.productId))return null;
          const args=draft?[connectionId,input.productId]:[connectionId];
          const row=(await client.query(`SELECT * FROM kitsnode_autobid_admin.${table} WHERE connection_id=$1${draft?' AND product_id=$2':''} FOR SHARE`,args)).rows[0];
          if(!await current(client,c)||draft&&!await verifiedTarget(client,c,input.productId))return null;
          const same=row&&row.generation===c.delegation_generation;
          return {ok:true,generation:c.delegation_generation,revision:same?toRevision(row.revision):0,[field]:same?row[field]:null};
        });
      },
      ...(draft?{async list(input={}){
        if(!uuid(input.connectionId)||!Number.isSafeInteger(input.actor?.expiresAtMs))return null;
        return transaction(input.actor,async(client,actor)=>{
          const c=await guard(client,actor,input.connectionId,'read');if(!c)return null;
          const row=(await client.query('SELECT kitsnode_autobid_admin.registered_product_overview($1,$2,$3,$4) AS value',[actor.id,actor.sessionId,actor.expiresAtMs,input.connectionId])).rows[0]?.value;
          if(!row||row.ok!==true||!Array.isArray(row.items)||row.items.length>1000||!await current(client,c))return null;
          return row;
        });
      }}:{}),
      async save(input={}){
        input={...input,actor:{...input.actor}};
        const connectionId=draft?input.connectionId:input.scopeId,value=input[field];
        if(!uuid(connectionId)||!uuid(input.generation)||!uuid(input.operationId)||!rev(input.expectedRevision)||draft&&!product(input.productId)||!(draft?validProductDraft(value):validAdvertiserPreferences(value)))return null;
        // Freeze caller data before waiting for a pool/lock.
        const payload=JSON.parse(json({generation:input.generation,expectedRevision:input.expectedRevision,...(draft?{productId:input.productId}:{}),[field]:value}));
        const actor={...input.actor};
        return transaction(actor,async (client,actor)=>{
          // Program-owned preferences/drafts may be edited under current read
          // access by the designated administrator. This opt-in never changes
          // connection flags or rule preparation/approval/execution authority.
          const c=await guard(client,actor,connectionId,allowReadOnlyDraftEditing?'read':'configure');if(!c||c.delegation_generation!==payload.generation)return null;
          if(draft&&!await verifiedTarget(client,c,payload.productId))return null;
          const result=await operation(client,{actor,connectionId,operationId:input.operationId,kind},payload,async()=>{
            const args=draft?[connectionId,payload.productId]:[connectionId];
            const row=(await client.query(`SELECT * FROM kitsnode_autobid_admin.${table} WHERE connection_id=$1${draft?' AND product_id=$2':''} FOR UPDATE`,args)).rows[0];
            const revision=row&&row.generation===payload.generation?toRevision(row.revision):0;
            if(revision!==payload.expectedRevision)return {ok:false,reason:'version_conflict'};
            if(draft)await client.query('INSERT INTO kitsnode_autobid_admin.product_drafts(connection_id,product_id,generation,revision,settings) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT(connection_id,product_id) DO UPDATE SET generation=excluded.generation,revision=excluded.revision,settings=excluded.settings,updated_at=clock_timestamp()',[connectionId,payload.productId,payload.generation,revision+1,json(payload.settings)]);
            else await client.query('INSERT INTO kitsnode_autobid_admin.preferences(connection_id,generation,revision,preferences) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(connection_id) DO UPDATE SET generation=excluded.generation,revision=excluded.revision,preferences=excluded.preferences,updated_at=clock_timestamp()',[connectionId,payload.generation,revision+1,json(payload.preferences)]);
            if(!await current(client,c))throw Error('delegation_expired');
            return {ok:true,revision:revision+1};
          });
          if(!await current(client,c)||draft&&!await verifiedTarget(client,c,payload.productId))throw Error('authority_expired');
          return result;
        });
      },
    });
  }
  async function current(client,c){return (await client.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 AND active AND delegation_expires_at>clock_timestamp() AND connection_generation=$2 AND delegation_generation=$3',[c.id,c.connection_generation,c.delegation_generation])).rows.length===1;}
  async function verifiedTarget(client,c,productId){return (await client.query('SELECT product_id FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1 AND product_id=$2 AND active AND connection_generation=$3 AND delegation_generation=$4 AND verified_until>clock_timestamp() FOR SHARE',[c.id,productId,c.connection_generation,c.delegation_generation])).rows.length===1;}
  return Object.freeze({
    preferences:documentStore('preferences'),productDrafts:documentStore('product'),
    async allowRequest(actorId){
      if(!uuid(actorId)||actorId.toLowerCase()!==trustedAdminActorId.toLowerCase())return false;
      const client=await pool.connect();try{
        const result=await client.query('INSERT INTO kitsnode_autobid_admin.request_limits(actor_id,window_start,count) VALUES($1,floor(extract(epoch FROM clock_timestamp())/60)::bigint,1) ON CONFLICT(actor_id) DO UPDATE SET count=CASE WHEN request_limits.window_start=excluded.window_start THEN least(request_limits.count+1,121) ELSE 1 END,window_start=excluded.window_start RETURNING count',[actorId]);
        return result.rows[0]?.count<=120;
      }finally{client.release();}
    },
    administratorState({actorId,sessionId,expiresAtMs}={}){return transaction({id:actorId,sessionId,expiresAtMs},async (client,actor)=>{const registry=await lockAdministrator(client,actor,trustedAdminActorId);return registry?{active:true,generation:authorityGeneration(registry)}:{active:false};});},
    authorize({actorId,sessionId,connectionId,expiresAtMs}={}){return transaction({id:actorId,sessionId,expiresAtMs},async (client,actor)=>{const c=await guard(client,actor,connectionId,'read');return c?binding(c):null;});},
    groupBidSetup({actor,connectionId,productId,context,action,operationId,sourceId,expectedBid}={}){
      if(!uuid(connectionId)||!product(productId)||!['pending','begin','verify','finish'].includes(action)||!context)return Promise.resolve(null);
      return transaction(actor,async(client,actor)=>{
        const c=await guard(client,actor,connectionId,'write');if(!c||!c.read_allowed||!c.configure_allowed)return null;
        const current=(await client.query("SELECT kitsnode_autobid_admin.rule_preparation($1,$2,$3,$4,$5,'context','{}'::jsonb) AS context",[actor.id,actor.sessionId,actor.expiresAtMs,connectionId,productId])).rows[0]?.context;
        if(!current||json(current)!==json(context))return null;
        const pending=(await client.query(`SELECT o.id,o.payload FROM kitsnode_autobid_admin.operations o WHERE o.connection_id=$1 AND o.kind='product' AND o.payload->>'action'='individual_bid_begin' AND o.payload->>'productId'=$2 AND NOT EXISTS(SELECT FROM kitsnode_autobid_admin.operations a WHERE a.connection_id=o.connection_id AND a.kind='product' AND a.payload->>'action'='individual_bid_finish' AND a.payload->>'sourceId'=o.id::text AND a.result->>'status'='verified') ORDER BY o.created_at LIMIT 2`,[connectionId,productId])).rows;
        if(action==='pending')return pending.map(o=>({sourceId:o.id,expectedBid:o.payload.expectedBid,context:o.payload.context}));
        if(action==='begin'){
          if(pending.length||!uuid(operationId)||!Number.isInteger(expectedBid)||expectedBid<context.settings.minBid||expectedBid>context.settings.maxBid||expectedBid%10||(await client.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0]?.enabled!==true)return null;
          const result=await client.query("INSERT INTO kitsnode_autobid_admin.operations(id,actor_id,session_id,connection_id,kind,payload,result) VALUES($1,$2,$3,$4,'product',$5::jsonb,jsonb_build_object('status','sending')) ON CONFLICT(id) DO NOTHING RETURNING id",[operationId,actor.id,actor.sessionId,connectionId,json({action:'individual_bid_begin',productId,context,expectedBid})]);
          return result.rows.length===1?{sourceId:operationId,expectedBid,context}:null;
        }
        const record=pending.length===1&&pending[0].id===sourceId?pending[0]:null;
        if(!record||json(record.payload.context)!==json(context)||record.payload.expectedBid!==expectedBid)return null;
        if(action==='verify')return (await client.query('SELECT enabled FROM kitsnode_autobid_execution.gate WHERE singleton')).rows[0]?.enabled===true?{ok:true}:null;
        if(!uuid(operationId))return null;
        await client.query("INSERT INTO kitsnode_autobid_admin.operations(id,actor_id,session_id,connection_id,kind,payload,result) VALUES($1,$2,$3,$4,'product',$5::jsonb,jsonb_build_object('status','verified'))",[operationId,actor.id,actor.sessionId,connectionId,json({action:'individual_bid_finish',productId,sourceId,expectedBid})]);
        return {ok:true};
      });
    },
    executionAuthorization({actor,connectionId}={}){return transaction(actor,async(client,actor)=>{
      const c=await guard(client,actor,connectionId,'write');if(!c||!c.read_allowed||!c.configure_allowed)return null;
      const evidence={reference:c.evidence_ref,termsVersion:c.terms_version,scope:c.delegation_scope,expiresAt:new Date(c.delegation_expires_at).toISOString()};
      return isManagedAutobidStandingEvidence(evidence)?{...evidence,expiresAtMs:Date.parse(evidence.expiresAt),revision:toRevision(c.revision),generation:c.delegation_generation}:null;
    });},
    // Request-local actor must come from verifiedSession, never a body field.
    resolveConnection(expected,{actor}={}){expected={...expected};return transaction(actor,async (client,actor)=>{const c=await guard(client,actor,expected.connectionId,'read');if(!c)return null;const actual=binding(c);return Object.keys(actual).every(k=>actual[k]===expected[k])?{...actual,adAccountId:c.ad_account_id}:null;});},
    resolveReportTarget(input={}){
      input={...input,actor:{...input.actor}};
      if(!uuid(input.connectionId)||!product(input.productId))return Promise.resolve(null);
      return transaction(input.actor,async(client,actor)=>{
        const c=await guard(client,actor,input.connectionId,'read');if(!c)return null;
        const row=(await client.query('SELECT campaign_id,group_id FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1 AND product_id=$2 AND active AND connection_generation=$3 AND delegation_generation=$4 AND verified_until>clock_timestamp() FOR SHARE',[c.id,input.productId,c.connection_generation,c.delegation_generation])).rows[0];
        if(!row||!await current(client,c)||!await verifiedTarget(client,c,input.productId))return null;
        return {...binding(c),adAccountId:c.ad_account_id,productId:input.productId,campaignId:row.campaign_id,groupId:row.group_id};
      });
    },
    // Server-owned managed targets, not arbitrary desktop identifiers. A stale
    // catalog row identifies the hierarchy to REFRESH; it authorizes no read.
    resolveBudgetTarget(input={}){
      input={...input,actor:{...input.actor}};
      if(!uuid(input.connectionId)||!product(input.productId))return Promise.resolve(null);
      return transaction(input.actor,async(client,actor)=>{
        const c=await guard(client,actor,input.connectionId,'read');if(!c)return null;
        // A cached amount may stop a target after its short catalog proof has
        // expired. Reading a new amount still requires a fresh provider proof.
        const row=(await client.query('SELECT campaign_id,group_id FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1 AND product_id=$2 AND active AND connection_generation=$3 AND delegation_generation=$4 FOR SHARE',[c.id,input.productId,c.connection_generation,c.delegation_generation])).rows[0];
        if(!row||!await current(client,c))return null;
        return {...binding(c),adAccountId:c.ad_account_id,productId:input.productId,campaignId:row.campaign_id,groupId:row.group_id};
      });
    },
    listCollectionTargets({actor}={}){return transaction(actor,async(client,actor)=>{
      const registry=await lockAdministrator(client,actor,trustedAdminActorId);if(!registry)return null;
      const rows=(await client.query(`SELECT c.*,d.product_id,t.campaign_id,t.group_id
        FROM kitsnode_autobid_admin.product_drafts d JOIN kitsnode_autobid_admin.connections c ON c.id=d.connection_id
        JOIN kitsnode_autobid_admin.product_targets t ON t.connection_id=c.id AND t.product_id=d.product_id
        WHERE c.active AND c.read_allowed AND c.delegation_expires_at>clock_timestamp()
          AND d.generation=c.delegation_generation AND t.active AND t.connection_generation=c.connection_generation AND t.delegation_generation=c.delegation_generation
          AND kitsnode_autobid_admin.subject_health(c.owner_id) AND NOT kitsnode_autobid_admin.lifecycle_blocked(c.owner_id)
        ORDER BY c.id,d.product_id LIMIT 1001`)).rows;
      if(rows.length>1000)return null;
      return {ok:true,targets:rows.map(row=>({...binding({...row,authority_generation:authorityGeneration(registry)}),adAccountId:row.ad_account_id,productId:row.product_id,campaignId:row.campaign_id,groupId:row.group_id}))};
    });},
    collectionDue({actor,target}={}){
      let submitted;try{submitted=structuredClone(target);fingerprintPerformanceBinding(submitted);}catch{return Promise.resolve(null);}
      return transaction(actor,async(client,actor)=>{
        const c=await guard(client,actor,submitted.connectionId,'read');if(!c)return null;
        const currentBinding={...binding(c),adAccountId:c.ad_account_id,productId:submitted.productId,campaignId:submitted.campaignId,groupId:submitted.groupId};
        if(fingerprintPerformanceBinding(currentBinding)!==fingerprintPerformanceBinding(submitted))return null;
        const managed=(await client.query(`SELECT 1 FROM kitsnode_autobid_admin.product_drafts d JOIN kitsnode_autobid_admin.product_targets t USING(connection_id,product_id)
          WHERE d.connection_id=$1 AND d.product_id=$2 AND d.generation=$3 AND t.active AND t.connection_generation=$4 AND t.delegation_generation=$3 AND t.campaign_id=$5 AND t.group_id=$6 FOR SHARE OF d,t`,[c.id,submitted.productId,c.delegation_generation,c.connection_generation,submitted.campaignId,submitted.groupId])).rows.length===1;
        if(!managed)return null;
        const row=(await client.query(`SELECT NOT(count(*)=7 AND min(observed_at_ms)>=extract(epoch FROM clock_timestamp()-interval '1 hour')*1000) AS due
          FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1 AND product_id=$2 AND binding_fingerprint=$3
            AND metric_date BETWEEN (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date-6 AND (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date
            AND expires_at>clock_timestamp()`,[c.id,submitted.productId,fingerprintPerformanceBinding(currentBinding)])).rows[0];
        if(!await current(client,c)||typeof row?.due!=='boolean')return null;
        return {ok:true,due:row.due};
      });
    },
    listConnections({actor,accessibleOnly=false,includeExpiredMetadata=false}={}){
      // This opt-in only lets the administrator select an existing connection
      // for renewed review. It never changes authorizePersistentConnection.
      if(typeof accessibleOnly!=='boolean'||typeof includeExpiredMetadata!=='boolean'||includeExpiredMetadata&&!accessibleOnly)return Promise.resolve(null);
      return transaction(actor,async (client,actor)=>{
      if(!await lockAdministrator(client,actor,trustedAdminActorId))return null;
      const result=await client.query(`SELECT c.id,c.owner_id,c.customer_id,c.ad_account_id,c.revision,c.connection_generation,c.delegation_generation,c.active,c.read_allowed,c.configure_allowed,c.write_allowed,c.evidence_ref,c.terms_version,c.delegation_scope,c.delegation_expires_at
        FROM kitsnode_autobid_admin.connections c
        WHERE NOT $1::boolean OR (c.active AND c.read_allowed AND ($2::boolean OR c.delegation_expires_at>clock_timestamp())
          AND kitsnode_autobid_admin.subject_health(c.owner_id)
          AND NOT kitsnode_autobid_admin.lifecycle_blocked(c.owner_id))
        ORDER BY c.id LIMIT 1001`,[accessibleOnly,includeExpiredMetadata]);
      if(result.rows.length>1000)throw Error('too_many_connections');return {ok:true,items:result.rows.map(row=>({...row,revision:toRevision(row.revision)}))};
    });},
    // Only mount after manual evidence review; an API access result is never
    // substituted for the advertiser's explicit delegation scope.
    recordConnection(input={}){
      input={...input,actor:{...input.actor}};
      const e=input.evidence;
      if(!validActor(input.actor)||!uuid(input.connectionId)||!uuid(input.ownerId)||!numeric(input.customerId)||!numeric(input.adAccountId)||!uuid(input.operationId)||!rev(input.expectedRevision)||!e||!text(e.reference,500)||!text(e.termsVersion,100)||!text(e.scope,2000)||!Number.isFinite(Date.parse(e.expiresAt))||typeof e.readAllowed!=='boolean'||typeof e.configureAllowed!=='boolean'||typeof e.writeAllowed!=='boolean'||!e.readAllowed)return Promise.resolve(null);
      const actor={...input.actor},payload=JSON.parse(json({ownerId:input.ownerId,customerId:input.customerId,adAccountId:input.adAccountId,expectedRevision:input.expectedRevision,evidence:e}));
      return transaction(actor,async (client,actor)=>{
        if(!await lockAdministrator(client,actor,trustedAdminActorId))return null;
        // Withdrawal locks this Auth row before touching advertiser connections.
        // Take the FK/key lock first too, so an upsert cannot hold connection
        // while waiting for the owner that is trying to retire that connection.
        const priorOwner=(await client.query('SELECT owner_id FROM kitsnode_autobid_admin.connections WHERE id=$1',[input.connectionId])).rows[0]?.owner_id??null;
        for(const ownerId of [...new Set([priorOwner,payload.ownerId].filter(Boolean))].sort())if(!await lockPersistentOwnerLifecycle(client,ownerId))return null;
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,1))',[input.connectionId]);
        const prior=(await client.query('SELECT * FROM kitsnode_autobid_admin.connections WHERE id=$1 FOR UPDATE',[input.connectionId])).rows[0];
        if((prior?.owner_id??null)!==priorOwner)return {ok:false,reason:'version_conflict'};
        const result=await operation(client,{actor,connectionId:input.connectionId,operationId:input.operationId,kind:'connection'},payload,async()=>{
          if((prior?toRevision(prior.revision):0)!==payload.expectedRevision)return {ok:false,reason:'version_conflict'};
          const g=randomUUID(),d=randomUUID(),revision=payload.expectedRevision+1;
          const evidence=payload.evidence;
          const args=[input.connectionId,payload.ownerId,payload.customerId,payload.adAccountId,revision,g,d,evidence.readAllowed,evidence.configureAllowed,evidence.writeAllowed,evidence.reference,evidence.termsVersion,evidence.scope,evidence.expiresAt];
          const q=await client.query('INSERT INTO kitsnode_autobid_admin.connections(id,owner_id,customer_id,ad_account_id,revision,connection_generation,delegation_generation,active,read_allowed,configure_allowed,write_allowed,evidence_ref,terms_version,delegation_scope,delegation_expires_at) SELECT $1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10,$11,$12,$13,$14::timestamptz WHERE $14::timestamptz>clock_timestamp() ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id,customer_id=excluded.customer_id,ad_account_id=excluded.ad_account_id,revision=excluded.revision,connection_generation=excluded.connection_generation,delegation_generation=excluded.delegation_generation,active=true,read_allowed=excluded.read_allowed,configure_allowed=excluded.configure_allowed,write_allowed=excluded.write_allowed,evidence_ref=excluded.evidence_ref,terms_version=excluded.terms_version,delegation_scope=excluded.delegation_scope,delegation_expires_at=excluded.delegation_expires_at,retained_archive=NULL,retain_until=NULL,updated_at=clock_timestamp() RETURNING id',args);
          if(q.rows.length!==1)return {ok:false};return {ok:true,revision,connectionGeneration:g,delegationGeneration:d};
        });
        if(result?.ok===true){
          const currentRow=(await client.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 AND active AND revision=$2 AND connection_generation=$3 AND delegation_generation=$4 AND delegation_expires_at>clock_timestamp()',[input.connectionId,result.revision,result.connectionGeneration,result.delegationGeneration])).rows[0];
          if(!currentRow){if(result.replayed)return {ok:false,reason:'version_conflict'};throw Error('delegation_expired');}
        }
        return result;
      });
    },
    disconnectConnection(input={}){
      input={...input,actor:{...input.actor}};
      if(!uuid(input.connectionId)||!uuid(input.operationId)||!rev(input.expectedRevision))return Promise.resolve(null);
      const actor={...input.actor};return transaction(actor,async (client,actor)=>{
        const c=await guard(client,actor,input.connectionId,'stop');if(!c)return null;
        const result=await operation(client,{actor,connectionId:input.connectionId,operationId:input.operationId,kind:'disconnect'},{expectedRevision:input.expectedRevision},async()=>{
          if(toRevision(c.revision)!==input.expectedRevision)return {ok:false,reason:'version_conflict'};
          const disconnected=(await client.query('SELECT * FROM kitsnode_autobid_admin.disconnect_connection($1,$2)',[input.connectionId,input.expectedRevision])).rows[0];
          if(disconnected?.ok!==true)return {ok:false,reason:'version_conflict'};
          const revision=toRevision(disconnected.revision);
          if(revision!==input.expectedRevision+1||!['retained','pending'].includes(disconnected.lifecycle))throw Error('invalid_disconnect_result');
          return {ok:true,revision,lifecycle:disconnected.lifecycle};
        });
        if(result?.ok===true&&(await client.query('SELECT id FROM kitsnode_autobid_admin.connections WHERE id=$1 AND NOT active AND revision=$2',[input.connectionId,result.revision])).rows.length!==1)return {ok:false,reason:'version_conflict'};
        return result;
      });
    },
    recordVerifiedTarget(input={}){
      if(!validActor(input.actor)||!uuid(input.connectionId)||!product(input.productId)||!identifier(input.campaignId,'cmp')||!identifier(input.groupId,'grp')||!uuid(input.connectionGeneration)||!uuid(input.delegationGeneration)||!Number.isFinite(Date.parse(input.verifiedUntil)))return Promise.resolve(null);
      const value=JSON.parse(json(input));return transaction(value.actor,async (client,actor)=>{
        const c=await guard(client,value.actor,value.connectionId,'read');
        if(!c||c.connection_generation!==value.connectionGeneration||c.delegation_generation!==value.delegationGeneration)return null;
        value.verifiedUntil=new Date(Math.min(Date.parse(value.verifiedUntil),Date.parse(c.delegation_expires_at))).toISOString();
        const result=await client.query('INSERT INTO kitsnode_autobid_admin.product_targets(connection_id,product_id,campaign_id,group_id,connection_generation,delegation_generation,active,verified_until) SELECT $1,$2,$3,$4,$5,$6,true,$7::timestamptz WHERE $7::timestamptz>clock_timestamp() ON CONFLICT(connection_id,product_id) DO UPDATE SET campaign_id=excluded.campaign_id,group_id=excluded.group_id,connection_generation=excluded.connection_generation,delegation_generation=excluded.delegation_generation,active=true,verified_at=clock_timestamp(),verified_until=excluded.verified_until RETURNING product_id',[value.connectionId,value.productId,value.campaignId,value.groupId,value.connectionGeneration,value.delegationGeneration,value.verifiedUntil]);
        if(!await current(client,c)||result.rows.length===1&&!await verifiedTarget(client,c,value.productId))throw Error('delegation_expired');
        return result.rows.length===1?{ok:true}:null;
      });
    },
    // Only the verified catalog callback invokes this. Completeness is unknown:
    // upsert returned products without revoking products absent from a page.
    recordCatalogTargets({actor,binding:expected,campaignId,groupId,productIds,verifiedUntil}={}){
      if(!validActor(actor)||!expected||!uuid(expected.connectionId)||!identifier(campaignId,'cmp')||!identifier(groupId,'grp')||!Array.isArray(productIds)||productIds.length>1000||!productIds.every(product)||new Set(productIds).size!==productIds.length||!Number.isFinite(Date.parse(verifiedUntil)))return Promise.resolve(null);
      expected={...expected};productIds=[...productIds];actor={...actor};
      return transaction(actor,async (client,actor)=>{
        const c=await guard(client,actor,expected.connectionId,'read');if(!c)return null;
        const actual=binding(c);if(!Object.keys(actual).every(key=>actual[key]===expected[key]))return null;
        verifiedUntil=new Date(Math.min(Date.parse(verifiedUntil),Date.parse(c.delegation_expires_at))).toISOString();
        const expires=async()=> (await client.query('SELECT $1::timestamptz>clock_timestamp() AND $1::timestamptz<=$2::timestamptz AS valid',[verifiedUntil,c.delegation_expires_at])).rows[0]?.valid===true;
        if(!await expires())return null;
        if(productIds.length)await client.query('INSERT INTO kitsnode_autobid_admin.product_targets(connection_id,product_id,campaign_id,group_id,connection_generation,delegation_generation,active,verified_until) SELECT $1,product_id,$3,$4,$5,$6,true,$7::timestamptz FROM unnest($2::text[]) AS product_id ON CONFLICT(connection_id,product_id) DO UPDATE SET campaign_id=excluded.campaign_id,group_id=excluded.group_id,connection_generation=excluded.connection_generation,delegation_generation=excluded.delegation_generation,active=true,verified_at=clock_timestamp(),verified_until=excluded.verified_until',[c.id,productIds,campaignId,groupId,c.connection_generation,c.delegation_generation,verifiedUntil]);
        if(!await current(client,c)||!await expires())throw Error('catalog_proof_expired');
        return true;
      });
    },
  });
}
