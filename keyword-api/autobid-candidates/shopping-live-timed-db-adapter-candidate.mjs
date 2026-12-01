// Unmounted server adapter contract. The transport must execute only the
// named, service-only RPCs over a private authenticated channel. A Supabase
// public Data API wrapper does not yet exist; never expose service credentials.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export function createTimedLiveDbAdapter({enabled=false,invoke,loadRevision,newId}={}){
 if(enabled!==true)return Object.freeze({reserveTimed:async()=>null,markSending:async()=>false,finish:async()=>false});
 if(![invoke,loadRevision,newId].every(x=>typeof x==='function'))throw TypeError('invalid_dependencies');
 const call=async(name,args)=>{const r=await invoke(name,args);if(!r||r.error||!Object.hasOwn(r,'data'))throw Error('timed_ledger_unavailable');return r.data};
 return Object.freeze({
  async reserveTimed({ruleId,tick}={}){
   if(!uuid(ruleId)||!Number.isSafeInteger(tick)||tick<0||tick%600000!==0)return null;
   const ruleVersion=await loadRevision(ruleId),attemptId=newId(),slotId=newId();
   if(!Number.isSafeInteger(ruleVersion)||ruleVersion<0||!uuid(attemptId)||!uuid(slotId)||attemptId===slotId)return null;
   const claim=await call('reserve_timed',{p_id:attemptId,p_rule:ruleId,p_slot:slotId,p_revision:ruleVersion,p_tick_ms:tick});
   if(claim===null)return null;
   if(!claim||claim.ruleId!==ruleId||claim.slotId!==slotId||claim.attemptId!==attemptId||claim.ruleVersion!==ruleVersion||claim.tick!==tick)throw Error('timed_ledger_mismatch');
   return claim;
  },
  async markSending(x={}){
   if(!uuid(x.attemptId)||!uuid(x.ruleId)||!uuid(x.slotId)||!Number.isSafeInteger(x.ruleVersion)||!Number.isSafeInteger(x.beforeBid)||!Number.isSafeInteger(x.proposedBid))return false;
   return await call('mark_sending',{p_id:x.attemptId,p_rule:x.ruleId,p_slot:x.slotId,p_revision:x.ruleVersion,p_before:x.beforeBid,p_after:x.proposedBid})===true;
  },
  async finish(x={}){
   if(!uuid(x.attemptId)||!['blocked','paused','unchanged','unconfirmed','applied'].includes(x.status))return false;
   return await call('finish',{p_id:x.attemptId,p_state:x.status})===true;
  }
 });
}
