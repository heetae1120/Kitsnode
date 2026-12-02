import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readInstalledWindowsRelease,inspectWindowsReleaseHost} from './windows-release-install.mjs';
import {readAdminOperationsPlan} from './admin-operations-plan.mjs';
import {installedLaunchEnvironment} from './windows-installed-launch.mjs';

async function readAutostart({releaseRoot,installRoot,settingsDirectory}){
 return new Promise((resolve,reject)=>{
  const child=spawn(path.join(releaseRoot,'runtime/powershell/pwsh.exe'),['-NoProfile','-NonInteractive','-File',path.join(releaseRoot,'app/scripts/manage-installed-autostart-windows.ps1'),'-Action','Preview','-InstallRoot',installRoot,'-SettingsDirectory',settingsDirectory],{windowsHide:true,env:installedLaunchEnvironment(),stdio:['ignore','pipe','pipe']});
  let output='';const timer=setTimeout(()=>{child.kill();reject(Error('autostart_inspection_unavailable'));},60000);
  child.stdout.on('data',data=>{output+=data;if(output.length>8192)child.kill();});child.stderr.resume();
  child.once('error',()=>{clearTimeout(timer);reject(Error('autostart_inspection_unavailable'));});
  child.once('close',code=>{clearTimeout(timer);try{if(code!==0||output.length>8192)throw Error();resolve(JSON.parse(output));}catch{reject(Error('autostart_inspection_unavailable'));}});
 });
}
/** Local installation checks only. No credential, DB, login, provider or program
 * startup is constructed. A disabled task cannot prove a login event occurred. */
export async function verifyWindowsOperations(options={},dependencies={}){
 const featureProfile=options.featureProfile??'off',featureCheck=featureProfile==='reports'?'local_read_only_reports':'local_features_off';
 const checks={reviewed_release:'unverified',installed_files:'unverified',public_settings:'unverified',[featureCheck]:'unverified',disabled_installed_autostart:'unverified',idle_host:'unverified'};
 const result={ok:false,phase:'attention',readOnly:true,startsProgram:false,changesSettings:false,changesDatabase:false,checks,unverified:['database_gate_and_administrator','actual_auth_and_naver','actual_windows_reboot_and_logon','power_loss_durability']};
 const inspectInstallation=dependencies.readInstallation??readInstalledWindowsRelease,inspectSettings=dependencies.readSettings??readAdminOperationsPlan,inspectTask=dependencies.readAutostart??readAutostart,inspectHost=dependencies.inspectHost??inspectWindowsReleaseHost;
 try{
  if(!['off','reports'].includes(featureProfile)||!/^[a-f0-9]{64}$/.test(options.expectedSha256??''))return result;
  result.expectedFeatureProfile=featureProfile;
  const installRoot=options.installRoot??path.join(process.env.LOCALAPPDATA??'','KitsnodeAdminProgram'),settingsDirectory=options.settingsDirectory??path.join(process.env.LOCALAPPDATA??'','KitsnodeAdmin');
  if(![installRoot,settingsDirectory].every(value=>typeof value==='string'&&path.isAbsolute(value)))return result;
  const installed=await inspectInstallation({installRoot,settingsDirectory});checks.installed_files='passed';
  checks.reviewed_release=installed.aggregateSha256===options.expectedSha256?'passed':'failed';if(checks.reviewed_release!=='passed')return result;
  result.releaseSha256=installed.aggregateSha256;
  const settings=await inspectSettings({settingsDirectory,releaseRoot:installed.releaseRoot,expectedSha256:options.expectedSha256});
  checks.public_settings=settings.ok===true&&settings.release?.status==='verified'?'passed':'failed';
  const reportFlags=['performanceReportsEnabled','performanceHistoryEnabled'],disabledFlags=['performanceCollectionEnabled','dailyBudgetEnabled','executionControlEnabled','rulePreparationEnabled','executionWorkerEnabled'];
  const featuresMatch=featureProfile==='off'
   ?settings.phase==='configured_only'&&Object.keys(settings.features??{}).length===7&&Object.values(settings.features).every(value=>value===false)
   :settings.phase==='requires_review'&&Object.keys(settings.features??{}).length===7&&reportFlags.every(key=>settings.features?.[key]===true)&&disabledFlags.every(key=>settings.features?.[key]===false);
  checks[featureCheck]=settings.ok===true&&featuresMatch?'passed':'failed';
  const task=await inspectTask({releaseRoot:installed.releaseRoot,installRoot,settingsDirectory});
  checks.disabled_installed_autostart=task.ok===true&&task.phase==='verified'&&task.enabled===false&&task.releaseSha256===options.expectedSha256&&/^[a-f0-9]{64}$/.test(task.manifestSha256??'')?'passed':'failed';
  if(checks.disabled_installed_autostart==='passed')result.autostartManifestSha256=task.manifestSha256;
  const host=await inspectHost({installRoot,settingsRoot:settingsDirectory,repositoryRoot:path.dirname(path.dirname(fileURLToPath(import.meta.url)))});
  checks.idle_host=host.idle===true&&Array.isArray(host.reasons)&&host.reasons.length===0?'passed':'failed';
  // Re-read after all checks to reject a pointer transition during inspection.
  if((await inspectInstallation({installRoot,settingsDirectory})).aggregateSha256!==options.expectedSha256)checks.reviewed_release='failed';
  result.ok=Object.values(checks).every(value=>value==='passed');result.phase=result.ok?'verified_disabled_installation':'attention';return result;
 }catch{return result;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const args=process.argv.slice(2),options={},keys={'--sha256':'expectedSha256','--install-root':'installRoot','--settings-directory':'settingsDirectory','--feature-profile':'featureProfile'};for(let i=0;i<args.length;i+=2){const key=keys[args[i]];if(!key||Object.hasOwn(options,key)||!args[i+1]||args[i+1].startsWith('--'))throw Error();options[key]=args[i+1];}const result=await verifyWindowsOperations(options);console.log(JSON.stringify(result));process.exitCode=result.ok?0:1;}
 catch{console.log(JSON.stringify({ok:false,phase:'attention',readOnly:true,code:'operating_verification_failed'}));process.exitCode=1;}
}
