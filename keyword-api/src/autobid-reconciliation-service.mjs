import {createHash} from 'node:crypto';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const fingerprint=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const result=(status,reason,extra={})=>Object.freeze({status,reason,retry:'manual_only',...extra});

// Server-only manual workflow, not an HTTP route. Actor comes from a verified
// request-local server context. No provider I/O is constructed implicitly.
// A current bid cannot prove an old timed-out PUT will not execute later:
// verifyAttemptSettled MUST establish independent durable settlement evidence.
// No default live implementation exists until provider finality/worker fencing
// is independently demonstrated. Never implement it by accepting a body flag.
export function createAutobidReconciliationService({enabled=false,store,resolveActor,readTrustedSnapshot,verifyAttemptSettled,now=Date.now}={}) {
  if(enabled!==true)return async()=>result('blocked','disabled');
  if(![store?.loadReconciliationContext,store?.commitReconciliation,resolveActor,readTrustedSnapshot,verifyAttemptSettled,now].every(fn=>typeof fn==='function'))throw TypeError('invalid_dependencies');
  return async input=>{
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'attemptId')||!Object.hasOwn(input,'operationId')||!uuid(input.attemptId)||!uuid(input.operationId))return result('blocked','invalid_context');
    const attemptId=input.attemptId,operationId=input.operationId;
    try {
      const actor=Object.freeze({...await resolveActor()});
      const context=await store.loadReconciliationContext({actor,attemptId});
      if(!context)return result('blocked','context_unavailable');
      const request=Object.freeze({attemptId:context.attemptId,ruleId:context.ruleId,connectionId:context.connectionId,customerId:context.customerId,campaignId:context.campaignId,groupId:context.groupId,productId:context.productId,connectionGeneration:context.connectionGeneration,delegationGeneration:context.delegationGeneration});
      const startedAt=now();if(!Number.isSafeInteger(startedAt)||startedAt<0)return result('blocked','clock_unavailable');
      const observation=structuredClone(await readTrustedSnapshot(request));
      const contextFingerprint=fingerprint(context);
      const settlement=structuredClone(await verifyAttemptSettled(Object.freeze({context:structuredClone(context),contextFingerprint,observation:structuredClone(observation)})));
      const finishedAt=now();if(!Number.isSafeInteger(finishedAt)||finishedAt<startedAt)return result('blocked','clock_unavailable');
      if(settlement?.settled!==true||settlement.contextFingerprint!==contextFingerprint)return result('blocked','settlement_unverified');
      const committed=await store.commitReconciliation({actor,operationId,context,observation,settlement});
      if(committed?.recorded!==true)return result('blocked','context_changed_or_unverified');
      return result('reconciled','current_observation_recorded',{...committed,requires:['review_rule_approval','explicit_start']});
    } catch {return result('attention','observation_or_record_unavailable');}
  };
}
