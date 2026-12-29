import pg from 'pg';
import {createAdminDatabasePoolConfig} from './autobid-database-pool-config.mjs';
import {inspectExecutionWorkerReadiness} from './autobid-worker-readiness.mjs';
import {createAutobidExecutionWorkerRuntime} from './autobid-execution-worker-runtime.mjs';
import {createAutobidExecutionProvider} from './autobid-execution-provider.mjs';
import {createAutobidObservedStateProvider} from './autobid-observed-state-provider.mjs';
import {createAutobidRankObservationReader} from './autobid-rank-observation-store.mjs';
import {validConfiguredRankCollectorId,isolatedRankCollectorId} from './autobid-rank-source-config.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x);
export function readExecutionWorkerConfig(env,adminConfig){
 if(env.KITS_ADMIN_EXECUTION_WORKER!=='approved_rules')return null;
 let url,admin;try{url=new URL(env.KITS_AUTOBID_WORKER_DATABASE_URL);admin=new URL(adminConfig.databaseUrl);}catch{throw Error('invalid_worker_configuration');}
 const maxTargets=env.KITS_ADMIN_WORKER_MAX_TARGETS??'5';if(!/^(?:[1-9][0-9]?|100)$/.test(maxTargets))throw Error('invalid_worker_configuration');
 const pooler=url.hostname.endsWith('.pooler.supabase.com'),username=pooler?'kitsnode_autobid_worker.'+adminConfig.trustedProjectRef:'kitsnode_autobid_worker';
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!==admin.hostname||url.port!==admin.port||url.pathname!==admin.pathname||decodeURIComponent(url.username)!==username||!url.password||url.hash||url.searchParams.has('options')||url.searchParams.has('application_name')||!uuid(env.KITS_ADMIN_WORKER_OPERATION_ID)
  ||!['naver_average_position_bid_v1','observed_keyword_rank_pc_v1'].includes(env.KITS_ADMIN_WORKER_ESTIMATE_POLICY)||!['provider_echo','reviewed_request_contract'].includes(env.KITS_ADMIN_WORKER_DEVICE_BINDING??'provider_echo')
  ||env.KITS_ADMIN_EXECUTION_CONTROL!=='reviewed_rules'||env.KITS_ADMIN_DAILY_BUDGET!=='reported_stop')throw Error('invalid_worker_configuration');
 if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)){if(url.searchParams.getAll('sslmode').some(x=>x!=='verify-full'))throw Error('invalid_worker_configuration');url.searchParams.set('sslmode','verify-full');}
 const observed=env.KITS_ADMIN_WORKER_ESTIMATE_POLICY==='observed_keyword_rank_pc_v1';
 if(observed&&(env.KITS_ADMIN_RANK_OBSERVATIONS!=='signed_desktop'||env.KITS_ADMIN_ADVERTISING_PROFILES!=='saved_profiles'||env.KITS_ADMIN_RULE_PREPARATION!=='reviewed_draft'))throw Error('invalid_worker_configuration');
 return Object.freeze({databaseUrl:url.href,operationId:env.KITS_ADMIN_WORKER_OPERATION_ID,maxRefreshTargets:Number(maxTargets),estimatePolicy:env.KITS_ADMIN_WORKER_ESTIMATE_POLICY,estimateDeviceBindingPolicy:env.KITS_ADMIN_WORKER_DEVICE_BINDING??'provider_echo'});
}
/** Optional worker in the owning server process. Uses a different, RPC-only
 * pool and never changes the gate, approval, rule state or Windows login. */
export async function createExecutionWorkerService({env=process.env,adminConfig,transport=fetch,now=Date.now,createPool=options=>new pg.Pool(options),inspectReadiness=inspectExecutionWorkerReadiness,createRuntime=createAutobidExecutionWorkerRuntime,createProvider=createAutobidExecutionProvider,createObservedProvider=createAutobidObservedStateProvider}={}){
 const config=readExecutionWorkerConfig(env,adminConfig);if(!config)return null;
 let pool,runtime,closing;
 try{
  pool=createPool({...createAdminDatabasePoolConfig({...adminConfig,databaseUrl:config.databaseUrl}),max:3,idleTimeoutMillis:1000});
  const observed=config.estimatePolicy==='observed_keyword_rank_pc_v1';
  const collectorId=env.KITS_ADMIN_RANK_COLLECTOR_SOURCE??isolatedRankCollectorId;
  if(observed&&!validConfiguredRankCollectorId(collectorId))throw Error('worker_not_ready');
  if((await inspectReadiness({pool,operationId:config.operationId,observedRankEnabled:observed,noDispatchReceiptRequired:true})).ready!==true)throw Error('worker_not_ready');
  const getOperatorCredentials=async()=>({apiKey:env.KITS_NAVER_OPERATOR_API_KEY,secretKey:env.KITS_NAVER_OPERATOR_SECRET_KEY,principalCustomerId:env.KITS_NAVER_OPERATOR_CUSTOMER_ID});
  if(typeof createProvider!=='function'||observed&&typeof createObservedProvider!=='function')throw Error('worker_not_ready');
  const legacyProviderFactory=({resolveBinding})=>createProvider({enabled:true,resolveBinding,getOperatorCredentials,fetcher:transport,now,estimatePolicy:'naver_average_position_bid_v1',estimateDeviceBindingPolicy:config.estimateDeviceBindingPolicy});
  // These providers are distinct capabilities. Only the private worker-pool
  // classifier may select legacy for a rule with no profile history. Missing
  // observed data or source failures must never choose the NPLA capability.
  const providerOptions=observed?{executionMode:'observed_keyword_rank_pc_v1',rankSourceFactory:options=>createAutobidRankObservationReader({...options,collectorId}),providerFactories:Object.freeze({legacy:legacyProviderFactory,observed_keyword_rank_pc_v1:({resolveBinding})=>createObservedProvider({enabled:true,resolveBinding,getOperatorCredentials,fetcher:transport,now})})}:{providerFactory:legacyProviderFactory};
  runtime=createRuntime({enabled:true,pool,trustedAdminActorId:adminConfig.trustedAdminActorId,getOperatorCredentials,fetcher:transport,now,maxRefreshTargets:config.maxRefreshTargets,estimateDeviceBindingPolicy:config.estimateDeviceBindingPolicy,...providerOptions});
  if(!runtime||!['start','stop','status'].every(k=>typeof runtime[k]==='function'))throw Error('worker_not_ready');
  return Object.freeze({start:()=>runtime.start(),status:()=>({enabled:true,state:['idle','running','attention','stopped'].includes(runtime.status())?runtime.status():'attention'}),close(){if(!closing)closing=(async()=>{try{await runtime.stop();}finally{await pool.end();}})();return closing;}});
 }catch{try{await runtime?.stop();}catch{}try{await pool?.end();}catch{}throw Error('execution_worker_unavailable');}
}
