#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[string]$InstallRoot=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'),[Parameter(Mandatory)][string]$ExpectedReleaseSha256,[switch]$Apply)
$ErrorActionPreference='Stop'
$restoreMaintenanceApplyRequested=[bool]$Apply
if($ExpectedReleaseSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'reviewed_release_required'}
. (Join-Path $PSScriptRoot 'start-admin-server-windows.ps1') -SettingsDirectory $SettingsDirectory
$restoreServerInfo=New-KitsnodeAdminServerProcessInfo -SettingsDirectory $SettingsDirectory
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory
. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
$restoreInfo=New-KitsnodeStandaloneProcessInfo -Directory $SettingsDirectory
$restoreInfo.WorkingDirectory=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
foreach($name in @('KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID','KITS_AUTOBID_WORKER_DATABASE_URL','KITS_ADMIN_WORKER_OPERATION_ID')){if(-not $restoreServerInfo.Environment.ContainsKey($name)){throw 'protected_restore_credential_unavailable'};$restoreInfo.Environment[$name]=$restoreServerInfo.Environment[$name]}
$restoreInfo.Environment['KITS_MAINTENANCE_SETTINGS']=$SettingsDirectory;$restoreInfo.Environment['KITS_MAINTENANCE_INSTALL']=$InstallRoot;$restoreInfo.Environment['KITS_MAINTENANCE_EXPECTED_RELEASE']=$ExpectedReleaseSha256
$restoreInfo.Environment['KITS_MAINTENANCE_APPLY']=if($restoreMaintenanceApplyRequested){'reviewed_qpd_restore'}else{'preview'}
$restoreInfo.ArgumentList.Clear();$restoreInfo.ArgumentList.Add('--input-type=module');$restoreInfo.ArgumentList.Add('--eval');$restoreInfo.ArgumentList.Add(@'
import pg from 'pg';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {readAdminServerConfig} from './keyword-api/admin-server.mjs';
import {createAdminDatabasePoolConfig} from './keyword-api/src/autobid-database-pool-config.mjs';
import {readInstalledWindowsRelease} from './scripts/windows-release-install.mjs';
import {createRuleMaintenanceRestoreReadiness} from './scripts/rule-maintenance-restore-readiness.mjs';
let pool,workerPool;
try{
 const expected=process.env.KITS_MAINTENANCE_EXPECTED_RELEASE,settingsDirectory=process.env.KITS_MAINTENANCE_SETTINGS,installRoot=process.env.KITS_MAINTENANCE_INSTALL,apply=process.env.KITS_MAINTENANCE_APPLY==='reviewed_qpd_restore';
 const installed=await readInstalledWindowsRelease({installRoot,settingsDirectory});if(installed.aggregateSha256!==expected)throw Error();
 const {manageRuleMaintenance}=await import(pathToFileURL(path.join(installed.releaseRoot,'app/scripts/manage-rule-maintenance.mjs')));
 const config=readAdminServerConfig({...process.env,KITS_ADMIN_SERVER_ENABLED:'configuration_only'});
 pool=new pg.Pool(createAdminDatabasePoolConfig(config,{readOnly:!apply}));workerPool=new pg.Pool(createAdminDatabasePoolConfig({...config,databaseUrl:process.env.KITS_AUTOBID_WORKER_DATABASE_URL},{readOnly:true}));
 const ruleId='ba1d1146-f8ed-4188-85b0-0f9412260135';
 const checker=createRuleMaintenanceRestoreReadiness({trustedAdminActorId:config.trustedAdminActorId,ruleId,workerPool,workerOperationId:process.env.KITS_ADMIN_WORKER_OPERATION_ID,settingsDirectory,installRoot,expectedReleaseSha256:expected,getOperatorCredentials:async()=>({apiKey:process.env.KITS_NAVER_OPERATOR_API_KEY,secretKey:process.env.KITS_NAVER_OPERATOR_SECRET_KEY,principalCustomerId:process.env.KITS_NAVER_OPERATOR_CUSTOMER_ID})});
 const filename='docs/pilots/qp1000c-20261204-maintenance.json';let audit=JSON.parse(await readFile(filename,'utf8'));
 if(audit.rule.id!==ruleId||audit.rule.running!==true||audit.rule.control_version!==2||!audit.maintenanceChanges.some(x=>x.action==='qpd330_rule_paused'))throw Error();
 const input={pool,trustedAdminActorId:config.trustedAdminActorId,ruleId,operationId:randomUUID(),action:'restore',verifyRestoreReadiness:checker.verify};
 const preview=await manageRuleMaintenance(input);
 const result={step:'restore_preflight',ok:preview.ok,phase:preview.phase,code:preview.code??null,readiness:checker.status()};console.log(JSON.stringify(result));
 if(apply){audit.maintenanceChanges.push({at:new Date().toISOString(),action:'final_release_verified_for_qpd_restore',result:{installedSha256:expected,previousSha256:installed.previousSha256}});audit.maintenanceChanges.push({at:new Date().toISOString(),action:'qpd330_restore_preflight',result});await writeFile(filename,JSON.stringify(audit,null,2)+'\n');}
 if(preview.ok&&preview.phase==='preview'&&checker.status().readyForRestore===true){
  if(apply){const applied=await manageRuleMaintenance({...input,apply:true,reviewDigest:preview.reviewDigest,reviewedAtMs:preview.reviewedAtMs});audit=JSON.parse(await readFile(filename,'utf8'));audit.maintenanceChanges.push({at:new Date().toISOString(),action:'qpd330_rule_restored',result:applied,readiness:checker.status(),reviewDigest:preview.reviewDigest,reviewedAtMs:preview.reviewedAtMs});await writeFile(filename,JSON.stringify(audit,null,2)+'\n');console.log(JSON.stringify({step:'restore_apply',...applied,readiness:checker.status()}));if(!applied.ok||applied.running!==true)process.exitCode=1;}
 }else process.exitCode=1;
}catch{console.log(JSON.stringify({ok:false,code:'strict_qpd_restore_failed'}));process.exitCode=1;}finally{await workerPool?.end();await pool?.end();}
'@)
$restoreLease=$null;$restoreChild=$null
try{
 $restoreLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $SettingsDirectory
 $restoreChild=[Diagnostics.Process]::Start($restoreInfo)
 foreach($name in @('KITS_AUTOBID_DATABASE_URL','KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID','KITS_AUTOBID_WORKER_DATABASE_URL','KITS_ADMIN_RANK_COLLECTOR_SECRET')){$restoreInfo.Environment.Remove($name)|Out-Null;$restoreServerInfo.Environment.Remove($name)|Out-Null}
 $stdout=$restoreChild.StandardOutput.ReadToEndAsync();$stderr=$restoreChild.StandardError.ReadToEndAsync()
 if(-not $restoreChild.WaitForExit(120000)){$restoreChild.Kill();throw 'restore_timeout'}
 $output=$stdout.GetAwaiter().GetResult();$null=$stderr.GetAwaiter().GetResult();if($output.Length -gt 16384){throw 'restore_report_oversize'};Write-Output $output
 exit $restoreChild.ExitCode
}finally{if($null -ne $restoreChild){if(-not $restoreChild.HasExited){$restoreChild.Kill()};$restoreChild.Dispose()};Close-KitsnodePublicSettingsLease $restoreLease}
