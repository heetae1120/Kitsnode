import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {readFile,lstat} from 'node:fs/promises';
import pg from 'pg';
import {createClient} from '@supabase/supabase-js';
import {createAutobidPersistentAdminService} from './src/autobid-persistent-admin-service.mjs';
import {createAutobidNodeServer} from './src/autobid-node-server.mjs';
import {createAutobidRetentionMaintenance} from './src/autobid-retention-maintenance.mjs';
import {createAdminDatabasePoolConfig} from './src/autobid-database-pool-config.mjs';
import {inspectAdminReadiness} from './src/autobid-admin-readiness.mjs';
import {inspectPerformanceHistory} from './src/autobid-performance-history-readiness.mjs';
import {inspectRulePreparationReadiness} from './src/autobid-rule-preparation-readiness.mjs';
import {inspectAdminControlsReadiness} from './src/autobid-admin-controls-readiness.mjs';
import {inspectDailyBudgetReadiness} from './src/autobid-daily-budget-readiness.mjs';
import {readRankCollectorSourceConfig} from './src/autobid-rank-source-config.mjs';
import {createExecutionWorkerService} from './src/autobid-worker-server.mjs';
import {openPerformanceCache} from './src/autobid-performance-cache.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
/** Explicit configuration only. No .env or credential file is auto-discovered.
 * Configuration/read APIs run by default. A separate reviewed worker pool is
 * required before the explicit worker option can construct a scheduler. */
export function readAdminServerConfig(env) {
  if(env.KITS_ADMIN_SERVER_ENABLED!=='configuration_only')return null;
  const config={databaseUrl:env.KITS_AUTOBID_DATABASE_URL,origin:env.KITS_ADMIN_REQUEST_ORIGIN,
    publicOrigin:env.KITS_ADMIN_PUBLIC_ORIGIN,trustedProjectRef:env.KITS_ADMIN_SUPABASE_REF,
    publishableKey:env.KITS_ADMIN_PUBLISHABLE_KEY,trustedAdminActorId:env.KITS_ADMIN_ACTOR_ID,
    port:env.KITS_ADMIN_SERVER_PORT===undefined?8790:Number(env.KITS_ADMIN_SERVER_PORT),retentionEnabled:env.KITS_ADMIN_RETENTION_ENABLED==='true',
    certificatePath:env.KITS_ADMIN_TLS_CERTIFICATE_PATH,privateKeyPath:env.KITS_ADMIN_TLS_PRIVATE_KEY_PATH,
    databaseCertificatePath:env.KITS_ADMIN_DATABASE_CA_PATH,databaseCertificateSha256:env.KITS_ADMIN_DATABASE_CA_SHA256,
    runtimeOperationId:env.KITS_ADMIN_RUNTIME_OPERATION_ID};
  if(typeof config.databaseUrl!=='string'||!/^postgres(?:ql)?:\/\//.test(config.databaseUrl)||!uuid(config.trustedAdminActorId)
    ||typeof config.trustedProjectRef!=='string'||!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(config.trustedProjectRef)
    ||typeof config.publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(config.publishableKey)
    ||!Number.isInteger(config.port)||config.port<1||config.port>65535)throw Error('invalid_server_configuration');
  let database;try{database=new URL(config.databaseUrl);}catch{throw Error('invalid_server_configuration');}
  if(!database.hostname)throw Error('invalid_server_configuration');
  if(!['127.0.0.1','localhost','[::1]'].includes(database.hostname)){
    const sslmode=database.searchParams.get('sslmode');
    if(sslmode!==null&&sslmode!=='verify-full')throw Error('invalid_server_configuration');
    database.searchParams.set('sslmode','verify-full');config.databaseUrl=database.href;
  }
  for(const value of [config.origin,config.publicOrigin]){let u;try{u=new URL(value);}catch{throw Error('invalid_server_configuration');}if(u.protocol!=='https:'||u.origin!==value||u.username||u.password)throw Error('invalid_server_configuration');}
  if(config.certificatePath!==undefined||config.privateKeyPath!==undefined){const local=new URL(config.publicOrigin);if(![config.certificatePath,config.privateKeyPath].every(x=>typeof x==='string'&&path.isAbsolute(x))||!['localhost','127.0.0.1'].includes(local.hostname)||Number(local.port||443)!==config.port)throw Error('invalid_server_configuration');}
  if(config.databaseCertificatePath!==undefined||config.databaseCertificateSha256!==undefined){if(typeof config.databaseCertificatePath!=='string'||!path.isAbsolute(config.databaseCertificatePath)||typeof config.databaseCertificateSha256!=='string'||!/^[a-f0-9]{64}$/i.test(config.databaseCertificateSha256))throw Error('invalid_server_configuration');}
  if(config.runtimeOperationId!==undefined&&(!uuid(config.runtimeOperationId)||config.runtimeOperationId!==config.runtimeOperationId.toLowerCase()))throw Error('invalid_server_configuration');
  return Object.freeze(config);
}
export async function closeAdminServices({workerService,maintenance,handle,server,pool}={}){
  let failed=false;
  for(const close of [()=>workerService?.close(),()=>maintenance?.stop(),()=>handle?.close?.(),()=>server?.close(),()=>pool?.end()])try{await close();}catch{failed=true;}
  if(failed)throw Error('server_shutdown_unconfirmed');
}
export async function startAdminServer({env=process.env,transport=fetch,createPool=options=>new pg.Pool(options),inspectReadiness=inspectAdminReadiness}={}) {
  const config=readAdminServerConfig(env);if(!config)return null;
  const rankSource=readRankCollectorSourceConfig(env);
  const pool=createPool(createAdminDatabasePoolConfig(config));let workerService,server,handle,performanceCache;
  try{
    if(config.certificatePath&&env.KITS_ADMIN_PERFORMANCE_REPORTS==='read_only'){
      performanceCache=openPerformanceCache(env.KITS_ADMIN_PERFORMANCE_CACHE);
    }
    const authFetch=(input,init={})=>transport(input,{...init,signal:init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000)});
    const authClient=createClient(`https://${config.trustedProjectRef}.supabase.co`,config.publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:authFetch}});
    handle=createAutobidPersistentAdminService({...config,enabled:true,pool,authClient,fetcher:transport,advertisingProfilesEnabled:env.KITS_ADMIN_ADVERTISING_PROFILES==='saved_profiles',campaignBudgetEnabled:['read_only','reviewed_write'].includes(env.KITS_ADMIN_CAMPAIGN_BUDGET),campaignBudgetWriteEnabled:env.KITS_ADMIN_CAMPAIGN_BUDGET==='reviewed_write',groupAdvertisingEnabled:['read_only','reviewed_write'].includes(env.KITS_ADMIN_GROUP_ADVERTISING),groupAdvertisingWriteEnabled:env.KITS_ADMIN_GROUP_ADVERTISING==='reviewed_write',crossExclusionsEnabled:['read_only','reviewed_write'].includes(env.KITS_ADMIN_CROSS_EXCLUSIONS),crossExclusionsWriteEnabled:env.KITS_ADMIN_CROSS_EXCLUSIONS==='reviewed_write',rankObservationsEnabled:env.KITS_ADMIN_RANK_OBSERVATIONS==='signed_desktop',rankCollectorId:rankSource.collectorId,getRankCollectorSecret:rankSource.getCollectorSecret,performanceReportsEnabled:env.KITS_ADMIN_PERFORMANCE_REPORTS==='read_only',performanceHistoryEnabled:env.KITS_ADMIN_PERFORMANCE_HISTORY==='persist_365_days',performanceCollectionEnabled:env.KITS_ADMIN_PERFORMANCE_COLLECTION==='foreground_hourly',dailyBudgetEnabled:env.KITS_ADMIN_DAILY_BUDGET==='reported_stop',executionControlEnabled:env.KITS_ADMIN_EXECUTION_CONTROL==='reviewed_rules',rulePreparationEnabled:env.KITS_ADMIN_RULE_PREPARATION==='reviewed_draft',getExecutionHostStatus:()=>workerService?.status()??{enabled:false,state:'disabled'},
      observedRankExecutionEnabled:env.KITS_ADMIN_WORKER_ESTIMATE_POLICY==='observed_keyword_rank_pc_v1'&&env.KITS_ADMIN_EXECUTION_WORKER==='approved_rules'&&env.KITS_ADMIN_RANK_OBSERVATIONS==='signed_desktop'&&env.KITS_ADMIN_ADVERTISING_PROFILES==='saved_profiles'&&env.KITS_ADMIN_RULE_PREPARATION==='reviewed_draft'&&env.KITS_ADMIN_EXECUTION_CONTROL==='reviewed_rules'&&['read_only','reviewed_write'].includes(env.KITS_ADMIN_CROSS_EXCLUSIONS),
      performanceCache,getOperatorCredentials:async()=>({apiKey:env.KITS_NAVER_OPERATOR_API_KEY,secretKey:env.KITS_NAVER_OPERATOR_SECRET_KEY,principalCustomerId:env.KITS_NAVER_OPERATOR_CUSTOMER_ID})});
    let tls;
    if(config.certificatePath){
      const readPem=async file=>{const info=await lstat(file);if(!info.isFile()||info.isSymbolicLink()||info.size<1||info.size>32768)throw Error('invalid_tls_configuration');return readFile(file,'utf8');};
      const [cert,key]=await Promise.all([readPem(config.certificatePath),readPem(config.privateKeyPath)]);tls={cert,key};
    }
    server=createAutobidNodeServer({handle,publicOrigin:config.publicOrigin,healthEnabled:true,executionEnabled:env.KITS_ADMIN_EXECUTION_WORKER==='approved_rules',healthCheck:()=>!workerService||workerService.status().state==='running',...(tls?{tls}:{})});
    // A privileged installer connection must not become the application pool.
    // This probe is read-only and never initializes authority or starts work.
    const readiness=await inspectReadiness({pool,trustedAdminActorId:config.trustedAdminActorId,allowExecution:env.KITS_ADMIN_EXECUTION_WORKER==='approved_rules'&&env.KITS_ADMIN_EXECUTION_CONTROL==='reviewed_rules'});
    if(readiness?.ready!==true)throw Error('server_readiness_failed');
    if(env.KITS_ADMIN_PERFORMANCE_HISTORY==='persist_365_days'&&(await inspectPerformanceHistory({pool})).ready!==true)throw Error('performance_history_not_ready');
    if(env.KITS_ADMIN_DAILY_BUDGET==='reported_stop'&&(await inspectDailyBudgetReadiness({pool})).ready!==true)throw Error('daily_budget_not_ready');
    if(env.KITS_ADMIN_EXECUTION_CONTROL==='reviewed_rules'&&(await inspectAdminControlsReadiness({pool})).ready!==true)throw Error('admin_controls_not_ready');
    if(env.KITS_ADMIN_RULE_PREPARATION==='reviewed_draft'&&(await inspectRulePreparationReadiness({pool})).ready!==true)throw Error('rule_preparation_not_ready');
    if(config.retentionEnabled)throw Error('separate_maintenance_role_required');
    if(config.runtimeOperationId){
      const marker=await pool.query("SELECT current_user='kitsnode_autobid_runtime' AND EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=current_user AND pg_catalog.shobj_description(r.oid,'pg_authid') ~ $1) AS ok",[`^kitsnode_runtime_v1:${config.runtimeOperationId}:[a-f0-9]{64}$`]);
      if(marker.rows[0]?.ok!==true)throw Error('runtime_credential_binding_failed');
    }
    workerService=await createExecutionWorkerService({env,adminConfig:config,transport,createPool});
    const port=await server.listen(config.port);
    if(workerService&&workerService.start()!==true)throw Error('worker_start_failed');
    const maintenance=createAutobidRetentionMaintenance({enabled:config.retentionEnabled,pool});maintenance.start();
    return {port,close:async()=>{try{await closeAdminServices({workerService,maintenance,handle,server,pool});}finally{performanceCache?.close();}}};
  }catch(error){try{await workerService?.close();}catch{}try{await handle?.close?.();}catch{}try{await server?.close();}catch{}try{performanceCache?.close();}catch{}await pool.end();throw error;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try{
    const running=await startAdminServer();
    if(!running)console.log('관리자 서버는 비활성 상태입니다. 명시적인 서버 설정이 필요합니다.');
    else{
      console.log(`관리자 서버가 127.0.0.1:${running.port}에서 실행 중입니다. 실행 호스트는 검토한 설정과 DB 조건을 따릅니다.`);
      let closing=false;const close=()=>{if(closing)return;closing=true;void running.close().catch(()=>{process.exitCode=1;});};
      process.once('SIGINT',close);process.once('SIGTERM',close);
    }
  }catch{console.error('관리자 서버를 시작하지 못했습니다. 서버 설정과 저장소 준비 상태를 확인해 주세요.');process.exitCode=1;}
}
