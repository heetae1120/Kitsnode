import {createAutobidExecutionPostgresStore} from './autobid-execution-postgres-store.mjs';
import {createAutobidServerRuntime} from './autobid-server-runtime.mjs';
import {createNaverProductBidAdapter} from './autobid-naver-product-adapter.mjs';
import {createAccountResolver} from './naver-account-map.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);

// Explicit composition only. No pool, credentials, provider request or timer is
// created by import or when disabled. Neither database migration nor Windows
// service installation is performed. The process owner must separately enable
// the private DB gate after isolated validation and actual account permission.
export function createAutobidPersistentServerRuntime({enabled=false,pool,trustedAdminActorId,
  resolveActor,getOperatorCredentials,fetcher,read,estimate,verifyEstimateBasis,
  verifyFinalBidLimit,refreshTargetProofs,now=Date.now,setTimer=setTimeout,
  clearTimer=clearTimeout,newId,pageSize=100,maxRules=1000,maxLatenessMs=60000,reportedBudgetEnabled=false,estimateDeviceBindingPolicy='provider_echo'}={}) {
  if(enabled!==true){
    // Keep authenticated persistent stopping available when a stop store can
    // be constructed. Construction opens no pool connection or transport.
    const executionStore=typeof pool?.connect==='function'&&uuid(trustedAdminActorId)&&typeof resolveActor==='function'
      ?createAutobidExecutionPostgresStore({pool,trustedAdminActorId,resolveActor,newId,maxLatenessMs,reportedBudgetEnabled}):undefined;
    return createAutobidServerRuntime({executionStore});
  }
  if(![getOperatorCredentials,fetcher,read,estimate,verifyEstimateBasis,verifyFinalBidLimit,refreshTargetProofs].every(fn=>typeof fn==='function'))throw new TypeError('invalid_dependencies');
  const store=createAutobidExecutionPostgresStore({pool,trustedAdminActorId,resolveActor,newId,maxLatenessMs,reportedBudgetEnabled});
  const discovery={async listDue(input) {
    // Proofs commonly expire before the next ten-minute boundary. Refresh the
    // trusted catalog first; DB eligibility additionally requires verified_at
    // from this very slot, current expiry and exact generations/hierarchy.
    if(input.cursor===null&&(await refreshTargetProofs({scheduledAtMs:input.scheduledAtMs}))?.ok!==true)throw Error('target_refresh_unavailable');
    return store.listDue(input);
  }};
  return createAutobidServerRuntime({enabled:true,executionStore:store,discoveryStore:discovery,
    observe:store.observe,verifyBudget:store.verifyBudget,verifyAuthority:store.verifyAuthority,
    read,estimate,verifyEstimateBasis,verifyFinalBidLimit,now,setTimer,clearTimer,newId,pageSize,maxRules,maxLatenessMs,estimateDeviceBindingPolicy,
    async adapterFor(intention) {
      const binding=await store.resolveIntentBinding(intention);if(!binding)throw Error('intent_unavailable');
      const supplied=await getOperatorCredentials();
      const credentials={apiKey:supplied?.apiKey,secretKey:supplied?.secretKey,principalCustomerId:supplied?.principalCustomerId};
      const resolve=createAccountResolver({...credentials,fetcher,now,includeManagerAccounts:true});
      const account=await resolve(binding.adAccountId);
      if(!account.ok||account.adAccountId!==binding.adAccountId||account.customerId!==binding.customerId||!['OWNER','MASTER'].includes(account.role))throw Error('write_access_unverified');
      const current=await store.resolveIntentBinding(intention);
      if(!current||Object.keys(binding).some(key=>binding[key]!==current[key]))throw Error('intent_unavailable');
      return createNaverProductBidAdapter({enabled:true,apiKey:credentials.apiKey,secretKey:credentials.secretKey,
        customerId:binding.customerId,fetcher,now,
        verifyIntent:input=>store.consumeIntent({...input,attemptId:intention.attemptId}),
      });
    },
  });
}
