import {validTimeWindows} from '../../src/lib/autobid-time-windows-candidate.mjs';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const integer=v=>Number.isSafeInteger(v)&&v>=0;
export function validRulePreparationState(s,now=Date.now()){
 const keys=['preparationId','stage','draftGeneration','draftRevision','expiresAtMs','observedAtMs','currentBid','ruleId','ruleVersion','controlVersion','settingsFingerprint','settings','approvalExpiresAtMaxMs','approvalExpiresAtMs','running'];
 if(!exact(s,keys)||!integer(now)||!uuid(s.preparationId)||!uuid(s.draftGeneration)||!uuid(s.ruleId)||!['prepared','saved','approved'].includes(s.stage)||!Number.isSafeInteger(s.draftRevision)||s.draftRevision<1||!integer(s.expiresAtMs)||s.expiresAtMs<=now||!integer(s.observedAtMs)||s.observedAtMs>now||s.expiresAtMs-s.observedAtMs>120000||!integer(s.approvalExpiresAtMaxMs)||s.approvalExpiresAtMaxMs<s.expiresAtMs||s.running!==false||!/^[a-f0-9]{64}$/.test(s.settingsFingerprint))return false;
 if(!Number.isSafeInteger(s.ruleVersion)||!Number.isSafeInteger(s.controlVersion)||s.ruleVersion< -1||s.controlVersion< -1||(s.ruleVersion===-1)!==(s.controlVersion===-1)||(s.stage!=='prepared'&&s.ruleVersion<0))return false;
 if(!Number.isInteger(s.currentBid)||s.currentBid<50||s.currentBid>100000||s.currentBid%10)return false;
 const settings=s.settings;if(!exact(settings,['minBid','maxBid','maxChange','dailyBudgetWon','windows','singleWriterAgreement'])||settings.singleWriterAgreement!==true||!integer(settings.dailyBudgetWon)||settings.dailyBudgetWon>1000000000||![settings.minBid,settings.maxBid,settings.maxChange].every(v=>Number.isInteger(v)&&v>=10&&v<=100000&&v%10===0)||settings.minBid<50||settings.maxBid<50||settings.minBid>settings.maxBid||!validTimeWindows(settings.windows,settings.minBid,settings.maxBid))return false;
 return s.stage==='approved'?integer(s.approvalExpiresAtMs)&&s.approvalExpiresAtMs>now&&s.approvalExpiresAtMs<=s.approvalExpiresAtMaxMs:s.approvalExpiresAtMs===null;
}
export function createAutobidRulePreparationStore({enabled=false,pool,trustedAdminActorId,now=Date.now}={}){
 if(enabled!==true)return Object.freeze({call:async()=>null});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||typeof now!=='function')throw TypeError('invalid_dependencies');
 return Object.freeze({async call({actor,connectionId,productId,action,input={},observation=null,signal}={}){
  actor={...actor};try{input=structuredClone(input);observation=structuredClone(observation);}catch{return null;}
  if(!uuid(actor.id)||actor.id.toLowerCase()!==trustedAdminActorId.toLowerCase()||!uuid(actor.sessionId)||!integer(actor.expiresAtMs)||!uuid(connectionId)||!/^nad-[A-Za-z0-9-]{1,100}$/.test(productId)||!['context','prepare','save','approve'].includes(action)||signal?.aborted)return null;
  let db,begun=false,committing=false;
  try{db=await pool.connect();await db.query('BEGIN');begun=true;await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='10s'");if(signal?.aborted)throw Error('cancelled');
   const state=(await db.query('SELECT kitsnode_autobid_admin.rule_preparation($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) AS state',[actor.id,actor.sessionId,actor.expiresAtMs,connectionId,productId,action,JSON.stringify(input),observation===null?null:JSON.stringify(observation)])).rows[0]?.state;
   if(state===null||state===undefined||signal?.aborted||action!=='context'&&!validRulePreparationState(state,now()))throw Error('preparation_unavailable');
   committing=true;await db.query('COMMIT');begun=false;return state;
  }catch{if(begun&&!committing)try{await db?.query('ROLLBACK');begun=false;}catch{}return null;}finally{db?.release(begun?Error('preparation_transaction_unconfirmed'):undefined);}
 }});
}
