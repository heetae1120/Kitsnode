import {authorizePersistentConnection} from './autobid-admin-postgres-store.mjs';
import {fingerprintPerformanceBinding} from './autobid-performance-report.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const amount=x=>Number.isSafeInteger(x)&&x>=0&&x<=Number.MAX_SAFE_INTEGER;
const keys=['ownerId','connectionId','productId','campaignId','groupId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration'];
const exact=(x,names)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k));
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const validState=x=>exact(x,['ok','date','spendWon','observedAtMs','basis','coverage','dataThroughMs','source','status','budgetWon','configuredRules','runningRules','stoppedRules','mayBeDelayed'])&&x.ok===true&&validDate(x.date)
 &&[x.spendWon,x.observedAtMs,x.budgetWon].every(v=>v===null||amount(v))&&(x.spendWon===null)===(x.observedAtMs===null)
 &&x.basis==='reported_cumulative'&&x.coverage==='unverified'&&x.dataThroughMs===null&&x.mayBeDelayed===true
 &&['fresh','cached','unavailable'].includes(x.source)&&['under_budget','reached','unavailable','not_configured'].includes(x.status)
 &&['configuredRules','runningRules','stoppedRules'].every(k=>amount(x[k])&&x[k]<=1000)&&x.runningRules<=x.configuredRules&&x.stoppedRules<=x.configuredRules;

/** Server-only reported daily spend. Only the SQL stop-only function can write
 * the cache, stop rules and add warnings; this role cannot start execution. */
export function createAutobidDailyBudgetStore({enabled=false,pool,trustedAdminActorId}={}){
 if(enabled!==true)return Object.freeze({readState:async()=>null,enforceCached:async()=>null,recordObservation:async()=>null});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId))throw TypeError('invalid_dependencies');
 async function run(mode,input={}){
  let binding,actor,result;
  try{binding=Object.fromEntries(keys.map(k=>[k,input.binding?.[k]]));fingerprintPerformanceBinding(binding);actor=Object.freeze({...input.actor});if(mode==='observe')result=structuredClone(input.result);}catch{return null;}
  if(!uuid(actor.id)||actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase()||!uuid(actor.sessionId)||!amount(actor.expiresAtMs)||input.signal!==undefined&&!(input.signal instanceof AbortSignal)||input.signal?.aborted)return null;
  if(mode==='observe'&&(!exact(result?.binding,['customerId','targetId','date'])||result.binding.customerId!==binding.customerId||result.binding.targetId!==binding.productId||!validDate(result.binding.date)
   ||result.status!=='observed'||result.source!=='naver_searchad_daily_reported'||result.basis!=='reported_cumulative'||result.coverage!=='unverified'||result.dataThroughMs!==null||result.budgetEligible!==false||result.currency!=='KRW'||result.vatIncluded!==true||result.mayBeDelayed!==true||!amount(result.spendWon)||!amount(result.observedAtMs)))return null;
  let db,begun=false;
  const current=async()=>{
   const c=await authorizePersistentConnection(db,{actor,connectionId:binding.connectionId,capability:'read',trustedAdminActorId});
   if(!c||c.owner_id!==binding.ownerId||c.customer_id!==binding.customerId||c.ad_account_id!==binding.adAccountId||Number(c.revision)!==binding.connectionRevision||c.delegation_generation!==binding.delegationGeneration||c.authority_generation!==binding.authorityGeneration)return false;
   const t=(await db.query(`SELECT campaign_id,group_id FROM kitsnode_autobid_admin.product_targets WHERE connection_id=$1 AND product_id=$2 AND active AND connection_generation=$3 AND delegation_generation=$4${mode==='observe'?' AND verified_until>clock_timestamp()':''} FOR SHARE`,[c.id,binding.productId,c.connection_generation,c.delegation_generation])).rows[0];
   return t?.campaign_id===binding.campaignId&&t?.group_id===binding.groupId;
  };
  try{
   db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'");await db.query("SET LOCAL statement_timeout='10s'");
   if(input.signal?.aborted||!await current())throw Error('unavailable');
   const value=(await db.query('SELECT kitsnode_autobid_admin.reported_daily_budget($1,$2,$3,$4::jsonb,$5,$6::date,$7::bigint,$8::bigint) AS state',
    [actor.id,actor.sessionId,actor.expiresAtMs,JSON.stringify(binding),mode,result?.binding.date??null,result?.spendWon??null,result?.observedAtMs??null])).rows[0]?.state;
   if(!validState(value)||input.signal?.aborted||!await current())throw Error('unavailable');
   await db.query('COMMIT');begun=false;return value;
  }catch{if(begun)await db?.query('ROLLBACK').catch(()=>{});return null;}finally{db?.release();}
 }
 return Object.freeze({readState:input=>run('read',input),enforceCached:input=>run('enforce',input),recordObservation:input=>run('observe',input)});
}
