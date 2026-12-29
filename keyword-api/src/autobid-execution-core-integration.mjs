import {createAutobidExecutionCore} from './autobid-execution-core.mjs';
import {calculateTimedBidProposal} from './autobid-core-decision.mjs';

// Explicit assembly only: no route, scheduler, credentials, DB or provider
// transport is created here. adapterFor must construct a server-only adapter
// whose verifyIntent atomically consumes the durable sending intent. A real
// store must perform its own transactional claim/stop/consent/limit checks.
// No external provider CAS is assumed. Default off never constructs adapters.
export function createAutobidCoreAssembly({enabled=false,store,read,estimate,adapterFor,verifyAuthority,verifyEstimateBasis,verifyFinalBidLimit,now=Date.now,estimateDeviceBindingPolicy='provider_echo'}={}){
 if(enabled!==true)return createAutobidExecutionCore({enabled:false,store});
 if(!['provider_echo','reviewed_request_contract'].includes(estimateDeviceBindingPolicy)||![read,estimate,adapterFor,verifyAuthority,verifyEstimateBasis,verifyFinalBidLimit,now].every(f=>typeof f==='function'))throw TypeError('invalid_dependencies');
 return createAutobidExecutionCore({enabled:true,store,read,verifyAuthority,verifyEstimateBasis,verifyFinalBidLimit,now,
  async plan({claim,snapshot}){
   const quote=await estimate({claim,snapshot});
   const decision=calculateTimedBidProposal({enabled:true,running:true,rule:{productId:claim.productId,timezone:'Asia/Seoul',minBid:claim.minBid,maxBid:claim.maxBid,maxChange:claim.maxChange,windows:claim.windows},nowMs:now(),currentBid:snapshot.bid,pcEstimate:quote?.pc,mobileEstimate:quote?.mobile,estimateDeviceBindingPolicy});
   if(!['proposed','unchanged'].includes(decision.status)||decision.windowMaxBid!==claim.windowMaxBid||decision.execution!=='disabled'||decision.rankGuaranteed!==false)throw Error('decision_unavailable');
   return {bid:decision.proposedBid,decision};
  },
  async write(x){
   // The factory can bind the verifier to this attempt/slot without exposing
   // credentials or accepting a client-supplied authorisation assertion.
   const adapter=await adapterFor(Object.freeze({...x}));
   if(typeof adapter?.changeAndVerify!=='function')throw Error('adapter_unavailable');
   const response=await adapter.changeAndVerify({intentId:x.attemptId,targetId:x.productId,groupId:x.groupId,expectedBid:x.expectedBid,desiredBid:x.newBid});
   if(response?.status==='not_dispatched'&&response.reason==='write_not_dispatched'&&response.retry==='disabled')return {status:'not_dispatched',reason:'write_not_dispatched'};
   if(response?.status!=='observed_applied'||response.previousBid!==x.expectedBid||response.appliedBid!==x.newBid||response.retry!=='disabled')return {status:'unconfirmed'};
   return {status:'accepted'};
  },
 });
}
