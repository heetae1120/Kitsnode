import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export const executionControlBlockReasons=Object.freeze(['none','not_configured','execution_disabled','permission_required','target_unverified','approval_required','agreement_required','budget_unavailable','budget_reached','unresolved_attempt','already_running','authority_changed']);
export function validExecutionControlState(s,now=Date.now()){
 const keys=['ruleId','ruleVersion','controlVersion','running','stopReason','startAllowed','blockReason','settingsFingerprint','date','spendWon','observedAtMs','dailyBudgetWon','inFlight','settings'];
 if(!exact(s,keys)||!integer(now)||s.date!==new Date(now+32400000).toISOString().slice(0,10)||!executionControlBlockReasons.includes(s.blockReason)
  ||!['running','startAllowed','inFlight'].every(k=>typeof s[k]==='boolean')||![null,'daily_budget_reached','admin_stopped','review_required','other'].includes(s.stopReason)
  ||s.startAllowed!==(s.blockReason==='none')||s.running&&s.startAllowed
  ||![s.spendWon,s.observedAtMs,s.dailyBudgetWon].every(v=>v===null||integer(v))||(s.spendWon===null)!==(s.observedAtMs===null)
  ||s.dailyBudgetWon!==null&&s.dailyBudgetWon>1000000000||s.observedAtMs!==null&&(s.observedAtMs>now||new Date(s.observedAtMs+32400000).toISOString().slice(0,10)!==s.date))return false;
 if(s.ruleId===null)return s.ruleVersion===null&&s.controlVersion===null&&s.settingsFingerprint===null&&s.settings===null&&s.dailyBudgetWon===null&&!s.running&&!s.inFlight&&!s.startAllowed&&s.blockReason==='not_configured';
 return uuid(s.ruleId)&&integer(s.ruleVersion)&&integer(s.controlVersion)&&/^[a-f0-9]{64}$/.test(s.settingsFingerprint)&&integer(s.dailyBudgetWon)
  &&[s.settings?.minBid,s.settings?.maxBid].every(v=>Number.isInteger(v)&&v>=50&&v<=100000&&v%10===0)&&s.settings.minBid<=s.settings.maxBid
  &&exact(s.settings,['minBid','maxBid','maxChange','windows','singleWriterAgreement'])&&typeof s.settings.singleWriterAgreement==='boolean'
  &&Number.isInteger(s.settings.maxChange)&&s.settings.maxChange>=10&&s.settings.maxChange<=100000&&s.settings.maxChange%10===0&&validTimeWindows(s.settings.windows,s.settings.minBid,s.settings.maxBid);
}
export function createAutobidExecutionControlStore({enabled=false,pool,trustedAdminActorId,now=Date.now}={}){
 if(enabled!==true)return Object.freeze({control:async()=>null});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof now!=='function')throw TypeError('invalid_dependencies');
 return Object.freeze({async control({actor,connectionId,productId,action,operationId,review,ruleId,expectedRuleVersion,expectedControlVersion,signal}={}){
  actor={...actor};try{review=review===undefined?undefined:structuredClone(review);}catch{return null;}
  if(!uuid(actor.id)||actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase()||!uuid(actor.sessionId)||!integer(actor.expiresAtMs)||!uuid(connectionId)||!/^nad-[A-Za-z0-9-]{1,100}$/.test(productId)||!['status','start','stop'].includes(action)
   ||signal!==undefined&&!(signal instanceof AbortSignal)||signal?.aborted)return null;
  const fenced=expectedRuleVersion!==undefined||expectedControlVersion!==undefined;
  if(fenced&&(action!=='stop'||!integer(expectedRuleVersion)||!integer(expectedControlVersion)))return null;
  let db,begun=false;
  try{
   db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'");await db.query("SET LOCAL statement_timeout='10s'");
   if(signal?.aborted)throw Error('cancelled');
   const value=(await db.query('SELECT kitsnode_autobid_admin.execution_control($1,$2,$3,$4,$5,$6,$7,$8::jsonb) AS state',
    [actor.id,actor.sessionId,actor.expiresAtMs,connectionId,productId,action,operationId??null,action==='stop'?JSON.stringify({ruleId,...(fenced?{expectedRuleVersion,expectedControlVersion}:{})}):review===undefined?null:JSON.stringify(review)])).rows[0]?.state;
   if(signal?.aborted||!validExecutionControlState(value,now()))throw Error('control_unavailable');
   await db.query('COMMIT');begun=false;return value;
  }catch{if(begun)await db?.query('ROLLBACK').catch(()=>{});return null;}finally{db?.release();}
 }});
}
