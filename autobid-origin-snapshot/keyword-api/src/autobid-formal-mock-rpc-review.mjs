// Isolated review adapter only. This module has no bid writer and does not
// register a cron job. Its RPCs are not installed in the production DB.
export function createFormalMockRpcReview({enabled=false,serviceClient}={}) {
 if(enabled!==true)return null;
 if(typeof serviceClient?.rpc!=='function')throw TypeError('invalid_configuration');
 const call=async(name,args)=>{const r=await serviceClient.rpc(name,args);if(r?.error)throw Error('unavailable');return r?.data};
 const identity=c=>({p_claim:c.claimId,p_scope:c.ruleId,p_revision:c.ruleVersion,p_tick:c.tickMs});
 return Object.freeze({
  store:Object.freeze({
   claim:async c=>call('kits_formal_mock_claim',{p_claim:c.claimId,p_scope:c.ruleId,p_revision:c.ruleVersion}),
   append:async c=>call('kits_formal_mock_append',{...identity(c),p_result:{status:c.result?.status,execution:c.result?.execution,currentBid:c.result?.currentBid??null,proposedBid:c.result?.proposedBid??null,blockers:c.result?.blockers}}),
  }),
  loadClaim:async c=>call('kits_formal_mock_load',identity(c)),
 });
}
