import {createAutobidCronTick} from './autobid-cron-tick-candidate.mjs';
import {createFormalMockRpcReview} from './autobid-formal-mock-rpc-review.mjs';
import {createTimedProviderRead} from './shopping-timed-provider-read-candidate.mjs';
import {createTimedMockRunner} from './shopping-timed-mock-runner-candidate.mjs';

// Unmounted review assembly. Trusted factories must enforce read-only egress;
// arbitrary injected functions here are not a network security boundary.
// Neither this assembly nor its worker contains a provider writer.
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
export function createFormalMockCronAssemblyReview({enabled=false,secret,serviceClient,scopeId,catalogForScope,estimateForScope,observe}={}){
 if(enabled!==true)return createAutobidCronTick();
 if(!uuid(scopeId)||typeof serviceClient?.rpc!=='function'||typeof catalogForScope!=='function'||typeof estimateForScope!=='function'||typeof observe!=='function')throw TypeError('invalid_configuration');
 const rpc=createFormalMockRpcReview({enabled:true,serviceClient});
 const provider=createTimedProviderRead({loadClaim:rpc.loadClaim,catalogForScope,estimateForScope});
 const run=createTimedMockRunner({enabled:true,store:rpc.store,provider});
 const listCandidates=async()=>{const {data,error}=await serviceClient.rpc('kits_formal_mock_discover',{p_scope:scopeId});if(error||!Array.isArray(data))throw Error('unavailable');return data};
 return createAutobidCronTick({enabled:true,secret,listCandidates,run,observe});
}
