import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {isDeepStrictEqual} from 'node:util';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {regularSource} from './windows-release-manifest.mjs';
import {createRuleMaintenanceRestoreReadiness} from './rule-maintenance-restore-readiness.mjs';
import {readAdminServerConfig} from '../keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from '../keyword-api/src/autobid-database-pool-config.mjs';

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const sameOriginal=(a,b)=>['id','connection_id','customer_id','campaign_id','group_id','product_id','rule_version','connection_generation','delegation_generation','min_bid','max_bid','max_change','confirmed_bid','daily_budget_won','single_writer_agreement'].every(k=>a[k]===b[k])&&isDeepStrictEqual(a.windows,b.windows);
const profiled=(snapshot,rule)=>(snapshot.selectedProfiles??[]).some(p=>p.connection_id===rule.connection_id&&p.group_id===rule.group_id);
export function validateMaintenanceSnapshot(snapshot,ruleId,action){
 if(!snapshot||snapshot.schemaVersion!==1||!Array.isArray(snapshot.rules)||!Array.isArray(snapshot.approvals)||!Array.isArray(snapshot.permissions)||!Array.isArray(snapshot.selectedProfiles)||!Array.isArray(snapshot.maintenanceChanges))return {ok:false,code:'invalid_maintenance_snapshot'};
 const matches=snapshot.rules.filter(r=>r.id===ruleId);if(matches.length!==1||matches[0].running!==true||!Number.isSafeInteger(matches[0].control_version)||!Number.isSafeInteger(matches[0].rule_version))return {ok:false,code:'snapshot_rule_not_original_running'};
 if(action==='restore'&&profiled(snapshot,matches[0]))return {ok:false,code:'profile_restore_requires_authenticated_ui'};
 return {ok:true,original:matches[0]};
}

/** Explicit maintenance of a rule named by a previously captured snapshot.
 * Saved-profile restoration is deliberately absent: the real authenticated UI
 * must revalidate its current profile and session-bound cross-plan proof. */
export async function runMaintenanceRule({pool,trustedAdminActorId,snapshotPath,ruleId,action='pause',apply=false,expectedReleaseSha256,settingsDirectory,installRoot,workerPool,workerOperationId,getOperatorCredentials,fetcher=fetch,readInstalledRelease=readInstalledWindowsRelease,loadManager=async release=>import(pathToFileURL(path.join(release.releaseRoot,'app/scripts/manage-rule-maintenance.mjs'))),createRestoreChecker=createRuleMaintenanceRestoreReadiness}={}){
 const failure=code=>({ok:false,phase:'blocked',code,ruleId,action,requestsAdvertising:false});
 if(typeof pool?.connect!=='function'||!uuid(trustedAdminActorId)||!uuid(ruleId)||!['pause','restore'].includes(action)||typeof apply!=='boolean'||!path.isAbsolute(snapshotPath??'')||!/^[a-f0-9]{64}$/.test(expectedReleaseSha256??''))return failure('invalid_configuration');
 try{
  const info=await regularSource(snapshotPath);if(info.size<2||info.size>2000000)return failure('invalid_maintenance_snapshot');
  const snapshot=JSON.parse(await readFile(snapshotPath,'utf8')),valid=validateMaintenanceSnapshot(snapshot,ruleId,action);if(!valid.ok)return failure(valid.code);
  const installed=await readInstalledRelease({installRoot,settingsDirectory});if(installed.aggregateSha256!==expectedReleaseSha256)return failure('installed_release_changed');
  const manager=await loadManager(installed);if(typeof manager.manageRuleMaintenance!=='function')return failure('maintenance_core_unavailable');
  const checker=action==='restore'?createRestoreChecker({trustedAdminActorId,ruleId,workerPool,workerOperationId,settingsDirectory,installRoot,expectedReleaseSha256,getOperatorCredentials,fetcher}):null;
  const input={pool,trustedAdminActorId,ruleId,operationId:randomUUID(),action,...(checker?{verifyRestoreReadiness:checker.verify}:{})};
  const preview=await manager.manageRuleMaintenance(input);
  const status=()=>checker?.status()??null;
  if(!preview.ok||preview.phase!=='preview')return {...failure(preview.code??'maintenance_preview_failed'),readiness:status()};
  const current=preview.snapshot?.rule,original=valid.original;
  if(!current||!sameOriginal(current,original)||current.control_version!==original.control_version+(action==='restore'?1:0)||current.running!==(action==='pause'))return failure('original_rule_changed');
  if(!apply)return {ok:true,phase:'preview',ruleId,action,controlVersion:current.control_version,readiness:status(),requestsAdvertising:false,changesDatabase:false};
  const result=await manager.manageRuleMaintenance({...input,apply:true,reviewDigest:preview.reviewDigest,reviewedAtMs:preview.reviewedAtMs});
  const outcome={...result,ruleId,action,readiness:status(),requestsAdvertising:false};
  if(result.ok&&result.phase==='applied'){
   try{const latest=JSON.parse(await readFile(snapshotPath,'utf8'));if(!validateMaintenanceSnapshot(latest,ruleId,action).ok||!isDeepStrictEqual(latest.rules,snapshot.rules))throw Error();latest.maintenanceChanges.push({at:new Date().toISOString(),action:'reviewed_rule_'+action,result:outcome,installedReleaseSha256:expectedReleaseSha256,reviewDigest:preview.reviewDigest,reviewedAtMs:preview.reviewedAtMs});await writeFile(snapshotPath,JSON.stringify(latest,null,2)+'\n');}
   catch{return {...outcome,ok:false,phase:'applied_local_audit_unconfirmed',code:'do_not_repeat_check_durable_db_audit'};}
  }
  return outcome;
 }catch{return failure('maintenance_runner_failed');}
}

export async function runMaintenanceRuleEnvironment(env=process.env){
 let pool,workerPool;try{
  if(env.KITS_MAINTENANCE_RULE_TOOL!=='reviewed_snapshot_rule')throw Error();
  const config=readAdminServerConfig({...env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'}),action=env.KITS_MAINTENANCE_ACTION,apply=env.KITS_MAINTENANCE_APPLY==='reviewed_change';if(env.KITS_MAINTENANCE_APPLY!==undefined&&!apply)throw Error();
  pool=new pg.Pool(createAdminDatabasePoolConfig(config,{readOnly:!apply}));
  if(action==='restore')workerPool=new pg.Pool(createAdminDatabasePoolConfig({...config,databaseUrl:env.KITS_AUTOBID_WORKER_DATABASE_URL},{readOnly:true}));
  return await runMaintenanceRule({pool,trustedAdminActorId:config.trustedAdminActorId,snapshotPath:env.KITS_MAINTENANCE_SNAPSHOT,ruleId:env.KITS_MAINTENANCE_RULE_ID,action,apply,expectedReleaseSha256:env.KITS_MAINTENANCE_EXPECTED_RELEASE,settingsDirectory:env.KITS_MAINTENANCE_SETTINGS,installRoot:env.KITS_MAINTENANCE_INSTALL,workerPool,workerOperationId:env.KITS_ADMIN_WORKER_OPERATION_ID,getOperatorCredentials:async()=>({apiKey:env.KITS_NAVER_OPERATOR_API_KEY,secretKey:env.KITS_NAVER_OPERATOR_SECRET_KEY,principalCustomerId:env.KITS_NAVER_OPERATOR_CUSTOMER_ID})});
 }catch{return {ok:false,phase:'blocked',code:'maintenance_environment_invalid',requestsAdvertising:false};}finally{await workerPool?.end();await pool?.end();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const result=await runMaintenanceRuleEnvironment();console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;}
