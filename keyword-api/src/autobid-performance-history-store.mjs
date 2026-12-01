import {authorizePersistentConnection} from './autobid-admin-postgres-store.mjs';
import {fingerprintPerformanceBinding} from './autobid-performance-report.mjs';
import {toHourlyObservations} from './autobid-performance-reader.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&x>='2000-01-01'&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const metadata=x=>x===null||typeof x==='string'&&/^\d{12}$/.test(x)&&date(`${x.slice(0,4)}-${x.slice(4,6)}-${x.slice(6,8)}`)&&Number(x.slice(8,10))<24&&Number(x.slice(10,12))<60;
const keys=['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration'];
const actorValid=x=>uuid(x?.id)&&uuid(x?.sessionId)&&Number.isSafeInteger(x?.expiresAtMs)&&x.expiresAtMs>=0;
function snapshot(input){try{const b=Object.fromEntries(keys.map(key=>[key,input?.binding?.[key]]));return {actor:{...input?.actor},binding:b,fingerprint:fingerprintPerformanceBinding(b),signal:input?.signal};}catch{return null;}}
function payload(result){return {status:result.status,hours:result.hours.map(r=>Object.fromEntries(['hour','impressions','clicks','spendWon','purchases','purchaseRevenue','conversionType'].map(k=>[k,r[k]]))),sourceTimes:{compTm:result.sourceTimes?.compTm??null,cycleBaseTm:result.sourceTimes?.cycleBaseTm??null}};}

/** Durable server-only normalized hourly observations. No migration, timer,
 * credentials, provider request or arbitrary actor is created implicitly. */
export function createAutobidPerformanceHistoryStore({enabled=false,pool,trustedAdminActorId}={}){
 if(enabled!==true)return Object.freeze({saveDay:async()=>null,readDays:async()=>null,purgeExpired:async()=>null});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId))throw TypeError('invalid_dependencies');
 async function current(db,scope){
  const c=await authorizePersistentConnection(db,{actor:scope.actor,connectionId:scope.binding.connectionId,capability:'read',trustedAdminActorId});
  if(!c)return false;
  const b=scope.binding;
  if(c.owner_id!==b.ownerId||c.customer_id!==b.customerId||c.ad_account_id!==b.adAccountId||Number(c.revision)!==b.connectionRevision||c.delegation_generation!==b.delegationGeneration||c.authority_generation!==b.authorityGeneration)return false;
  const target=(await db.query('SELECT campaign_id,group_id FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1 AND product_id=$2 AND active AND connection_generation=$3 AND delegation_generation=$4 AND verified_until>clock_timestamp() FOR SHARE',[c.id,b.productId,c.connection_generation,c.delegation_generation])).rows[0];
  return target?.campaign_id===b.campaignId&&target?.group_id===b.groupId;
 }
 async function transaction(scope,work){
  if(!scope||!actorValid(scope.actor)||scope.signal!==undefined&&!(scope.signal instanceof AbortSignal)||scope.signal?.aborted)return null;
  let db,begun=false;
  try{db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'");await db.query("SET LOCAL statement_timeout='5s'");
   if(scope.signal?.aborted||!await current(db,scope))throw Error('unavailable');
   const value=await work(db);if(value===null||scope.signal?.aborted||!await current(db,scope))throw Error('unavailable');
   if((await db.query('SELECT kitsnode_autobid_admin.session_active($1,$2,$3) AS active',[scope.actor.id,scope.actor.sessionId,scope.actor.expiresAtMs])).rows[0]?.active!==true)throw Error('unavailable');
   await db.query('COMMIT');begun=false;return value;
  }catch{if(begun)await db.query('ROLLBACK').catch(()=>{});return null;}finally{db?.release();}
 }
 return Object.freeze({
  saveDay(input={}){
   const scope=snapshot(input);let result;
   try{result=structuredClone(input.result);}catch{return Promise.resolve(null);}
   const day=result?.binding?.date;
   if(!scope||!date(day)||toHourlyObservations(result,{customerId:scope.binding.customerId,targetId:scope.binding.productId,date:day})===null||!metadata(result.sourceTimes?.compTm??null)||!metadata(result.sourceTimes?.cycleBaseTm??null))return Promise.resolve(null);
   const sanitized=payload(result);
   return transaction(scope,async db=>{
    const valid=(await db.query("SELECT $1::date BETWEEN (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date-364 AND (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date AND $2::bigint<=extract(epoch FROM clock_timestamp())*1000 AS valid",[day,result.observedAtMs])).rows[0]?.valid;
    if(valid!==true)return null;
    const rows=await db.query(`INSERT INTO kitsnode_autobid_admin.performance_days(connection_id,product_id,binding_fingerprint,metric_date,observed_at_ms,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)
     ON CONFLICT(connection_id,product_id,binding_fingerprint,metric_date) WHERE connection_id IS NOT NULL DO UPDATE SET observed_at_ms=excluded.observed_at_ms,payload=excluded.payload WHERE performance_days.observed_at_ms<excluded.observed_at_ms RETURNING id`,[scope.binding.connectionId,scope.binding.productId,scope.fingerprint,day,result.observedAtMs,JSON.stringify(sanitized)]);
    return {ok:true,stored:rows.rowCount===1};
   });
  },
  readDays(input={}){
   const scope=snapshot(input),{since,until}=input;
   if(!scope||!date(since)||!date(until)||since>until||(Date.parse(until)-Date.parse(since))/86400000>364)return Promise.resolve(null);
   return transaction(scope,async db=>{
    if((await db.query("SELECT $1::date>=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date-364 AND $2::date<=(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date AS valid",[since,until])).rows[0]?.valid!==true)return null;
    const rows=(await db.query(`SELECT metric_date::text,observed_at_ms,payload FROM kitsnode_autobid_admin.performance_days WHERE connection_id=$1 AND product_id=$2 AND binding_fingerprint=$3 AND metric_date BETWEEN $4 AND $5 AND expires_at>clock_timestamp() ORDER BY metric_date LIMIT 365 FOR SHARE`,[scope.binding.connectionId,scope.binding.productId,scope.fingerprint,since,until])).rows;
    const days=rows.map(row=>({source:'naver_searchad_stats',kind:'hourly',binding:{customerId:scope.binding.customerId,targetId:scope.binding.productId,date:row.metric_date},observedAtMs:Number(row.observed_at_ms),currency:'KRW',vatIncluded:true,coverage:'unverified',dataThroughMs:null,budgetEligible:false,...row.payload}));
    if(days.some(day=>toHourlyObservations(day,day.binding)===null))return null;
    return {ok:true,days};
   });
  },
  async purgeExpired({limit=1000}={}){
   if(!Number.isInteger(limit)||limit<1||limit>1000)return null;
   let db;try{db=await pool.connect();const row=(await db.query('SELECT kitsnode_autobid_admin.purge_performance_history($1) AS removed',[limit])).rows[0];return Number.isInteger(row?.removed)?{ok:true,removed:row.removed}:null;}catch{return null;}finally{db?.release();}
  },
 });
}
