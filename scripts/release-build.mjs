import {lstat,readdir,readFile,writeFile,mkdir,mkdtemp,copyFile,realpath,rename,rm} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execute=promisify(execFile);

// Release builds must regenerate renderer assets before their bytes are
// inventoried and copied. A prior developer build is not a source of truth.
export async function buildReleaseDesktopUi({repoRoot,nodePath,env}={}){
 const script=path.join(repoRoot,'desktop-admin','build-ui.cjs');
 await regularSource(script);
 await execute(nodePath,[script],{cwd:repoRoot,env,timeout:120000,windowsHide:true});
}

const root=fileURLToPath(new URL('../',import.meta.url));
import {validateReleasePath,regularSource,inventory,inventoryDigest,verifyWindowsRelease,writeWindowsReleaseManifest} from './windows-release-manifest.mjs';
export {validateReleasePath,regularSource,inventory,inventoryDigest} from './windows-release-manifest.mjs';
export const chromeRankExtensionFiles=Object.freeze(['manifest.json','background.mjs','source-controller.mjs','ad-rank-page.mjs'].map(x=>'browser-extension/chrome-rank-source/'+x));
export function validateRuntimeSourcePath(file){validateReleasePath(file);if(chromeRankExtensionFiles.includes(file)||file==='browser-extension/shopping-capture/ad-rank-page.mjs')return file;if(!/^(?:scripts\/|keyword-api\/|src\/lib\/|supabase\/|desktop-admin\/)/.test(file)||! /\.(?:mjs|ts|cjs|ps1|cmd|cs|js|css|html|sql)$/.test(file)||/\.(?:test|spec)\./.test(file)||/\/(?:node_modules|secrets|settings|dist|tests?)\//i.test(file))throw Error('unexpected_runtime_source');return file;}
const scripts=Object.freeze(['confirm-admin-session-absent','terminate-admin-recovery-session','autostart-health','windows-installed-launch','windows-release-install','manage-admin-settings','installed-autostart-plan','verify-windows-operations','install-managed-connection','install-connection-authorization','update-standing-connection','update-online-enrollment','update-supervision-cloud','update-registered-overview','install-keyword-operations','manage-rule-maintenance']);
const supportScripts=Object.freeze(['update-chrome-rank-extension-windows.ps1','install-chrome-rank-source-windows.ps1','provision-rank-source-windows.ps1','install-keyword-operations-windows.ps1','install-keyword-operations-windows.cmd','update-standing-connection-windows.ps1','update-online-enrollment-windows.ps1','update-supervision-cloud-windows.ps1','update-registered-overview-windows.ps1','admin-performance-settings.ps1','admin-settings-guard.ps1','admin-settings-write-lease.ps1','manage-admin-settings-windows.ps1','manage-admin-settings-windows.cmd','autostart-job.cs',
 'confirm-journal-session-windows.ps1','read-admin-runtime-credential.ps1','read-admin-worker-credential.ps1','update-admin-naver-windows.ps1','update-admin-naver-windows.cmd','set-admin-password-windows.ps1','set-admin-password-windows.cmd','install-managed-connection-windows.ps1','install-managed-connection-windows.cmd','install-connection-authorization-windows.ps1','install-connection-authorization-windows.cmd','provision-admin-standalone-windows.ps1',
 'start-admin-server-windows.ps1','run-admin-installed-windows.ps1','recover-installed-session-at-startup.ps1','manage-installed-autostart-windows.ps1','manage-installed-autostart-windows.cmd','run-installed-autostart-windows.ps1','observe-installed-reboot-windows.ps1','autostart-common.ps1','recover-windows-install-lock.ps1','recover-windows-install-lock.cmd','install-lock-recovery.cs']);
export const immutableSql=Object.freeze([
 'keyword-api/sql/autobid-standalone-bootstrap.sql',
 ...['20261201124325_autobid_admin_persistent_store','20261201125651_autobid_persistent_execution_ledger',
 '20261201130302_autobid_member_retention_lifecycle','20261201131013_autobid_attempt_reconciliation',
 '20261201144336_autobid_configuration_server_role','20261201155955_autobid_performance_history',
 '20261201162043_autobid_performance_daily_cleanup','20261201164202_autobid_daily_reported_budget',
 '20261201171741_autobid_execution_control','20261201171840_autobid_exact_session_recovery',
 '20261201172800_autobid_execution_control_budget_latch','20261202005139_autobid_rule_preparation',
 '20261202012142_autobid_execution_worker','20261202012206_autobid_independent_budget_day_latch']
 .map(name=>`supabase/migrations/${name}.sql`),
]);

async function copyTree(source,destination,accept){
 for(const entry of await readdir(source,{withFileTypes:true})){
  const filename=path.join(source,entry.name);if(entry.isSymbolicLink())throw Error('linked_release_source');
  if(entry.isDirectory()){if(accept(entry.name,true)){await mkdir(path.join(destination,entry.name),{recursive:true});await copyTree(filename,path.join(destination,entry.name),accept);}}
  else if(accept(entry.name,false)){await regularSource(filename);await mkdir(destination,{recursive:true});await copyFile(filename,path.join(destination,entry.name));}
 }
}
/** Package resolution follows only installed production dependency edges, never devDependencies. */
export async function productionPackages(repoRoot,names=['pg','@supabase/supabase-js']){
 const lock=JSON.parse(await readFile(path.join(repoRoot,'package-lock.json'),'utf8')),found=new Map();
 async function visit(name,from){
  if(!/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i.test(name))throw Error('invalid_dependency_name');
  let directory=from,source;
  while(directory.startsWith(repoRoot)){
   const candidate=path.join(directory,'node_modules',name,'package.json');
   try{await lstat(candidate);source=path.dirname(candidate);break;}catch(error){if(error.code!=='ENOENT')throw error;}
   const parent=path.dirname(directory);if(parent===directory)break;directory=parent;
  }
  if(!source)throw Error('missing_production_dependency:'+name);
  const relative=path.relative(repoRoot,source).replaceAll('\\','/');validateReleasePath(relative);
  if(found.has(relative))return;
  await regularSource(path.join(source,'package.json'));const metadata=JSON.parse(await readFile(path.join(source,'package.json'),'utf8'));
  const pinned=lock.packages?.[relative];if(!pinned||pinned.version!==metadata.version||pinned.dev===true)throw Error('unlocked_production_dependency');
  found.set(relative,{source,path:relative,name:metadata.name,version:metadata.version,integrity:pinned.integrity??null});
  for(const dependency of Object.keys(metadata.dependencies??{}))await visit(dependency,source);
  for(const dependency of Object.keys(metadata.optionalDependencies??{})){try{await visit(dependency,source);}catch(error){if(!error.message.startsWith('missing_production_dependency:'))throw error;}}
 }
 for(const name of names)await visit(name,repoRoot);return [...found.values()].sort((a,b)=>a.path.localeCompare(b.path,'en'));
}

export async function buildWindowsRelease({repoRoot=root,nodePath,powershellRoot,outputParent=path.join(repoRoot,'dist','releases')}={}){
 if(process.platform!=='win32'||process.arch!=='x64'||Number(process.versions.node.split('.')[0])!==24)throw Error('windows_x64_node24_required');
 repoRoot=path.resolve(repoRoot);
 if(path.resolve(outputParent)!==path.join(repoRoot,'dist','releases'))throw Error('fixed_release_output_required');
 outputParent=path.resolve(outputParent);
 await regularSource(nodePath);await regularSource(path.join(powershellRoot,'pwsh.exe'));
 const neutralEnv={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP};
 const nodeVersion=(await execute(nodePath,['--version'],{env:neutralEnv,timeout:15000,windowsHide:true})).stdout.trim();
 const powershellVersion=(await execute(path.join(powershellRoot,'pwsh.exe'),['--version'],{env:neutralEnv,timeout:15000,windowsHide:true})).stdout.trim();
 if(!/^v24\.\d+\.\d+$/.test(nodeVersion)||!/^PowerShell 7\.\d+\.\d+$/.test(powershellVersion))throw Error('unsupported_runtime_version');
 const require=createRequire(path.join(repoRoot,'package.json')),desktopRequire=createRequire(path.join(repoRoot,'desktop-admin','package.json'));
 const {build}=desktopRequire('esbuild'),{packager}=desktopRequire('@electron/packager');
 const desktopBuilder=require('./desktop-admin/build.cjs'),desktopManifest=require('./desktop-admin/package.json');
 await buildReleaseDesktopUi({repoRoot,nodePath,env:neutralEnv});
 const entries=['keyword-api/admin-server.mjs',...scripts.map(name=>`scripts/${name}.mjs`)];
 const traced=await build({absWorkingDir:repoRoot,entryPoints:entries,bundle:true,packages:'external',platform:'node',format:'esm',outdir:'unused',write:false,metafile:true,logLevel:'silent'});
 for(const output of Object.values(traced.metafile.outputs))for(const item of output.imports??[]){
  if(item.external&&!item.path.startsWith('node:')&&!['pg','@supabase/supabase-js'].includes(item.path))throw Error('unexpected_external_dependency');
 }
 const sourceFiles=new Set([...Object.keys(traced.metafile.inputs),...immutableSql,'supabase/migrations/20261208013308_autobid_supervision_cloud.sql','supabase/migrations/20261207161807_autobid_online_advertiser_enrollment.sql','supabase/migrations/20261202105356_autobid_managed_connection.sql','supabase/migrations/20261202163832_autobid_connection_authorization.sql','supabase/migrations/20261203022617_autobid_standing_connection.sql','supabase/migrations/20261203033651_autobid_registered_product_overview.sql','supabase/migrations/20261204021355_autobid_advertising_profiles.sql','supabase/migrations/20261204021657_autobid_campaign_budget_intents.sql','supabase/migrations/20261204023528_autobid_cross_exclusion_plans.sql','supabase/migrations/20261204023703_autobid_rank_observation_source.sql','supabase/migrations/20261204030306_autobid_profile_start_guard.sql','supabase/migrations/20261204030938_autobid_group_advertising_intents.sql','supabase/migrations/20261204075802_autobid_campaign_advertising_intents.sql','supabase/migrations/20261204162847_autobid_scheduled_advertising_control.sql',...supportScripts.map(x=>'scripts/'+x),
  'scripts/windows-release-manifest.mjs',
  ...desktopBuilder.files.map(file=>'desktop-admin/'+file),...chromeRankExtensionFiles,'browser-extension/shopping-capture/ad-rank-page.mjs']);
 for(const file of sourceFiles){validateRuntimeSourcePath(file);await regularSource(path.join(repoRoot,file));}
 const packages=await productionPackages(repoRoot);
 let existing=outputParent;
 while(true){try{const info=await lstat(existing);if(!info.isDirectory()||info.isSymbolicLink()||path.resolve(await realpath(existing)).toLowerCase()!==existing.toLowerCase())throw Error('linked_release_output');break;}catch(error){if(error.code!=='ENOENT')throw error;existing=path.dirname(existing);}}
 await mkdir(outputParent,{recursive:true});
 // Check every output ancestor before making a new, never-overwritten release.
 if(path.resolve(await realpath(outputParent)).toLowerCase()!==path.resolve(outputParent).toLowerCase())throw Error('linked_release_output');
 const releaseRoot=await mkdtemp(path.join(outputParent,'windows-x64-'));
 const appRoot=path.join(releaseRoot,'app');await mkdir(appRoot);
 for(const file of sourceFiles){const target=path.join(appRoot,file);await mkdir(path.dirname(target),{recursive:true});await copyFile(path.join(repoRoot,file),target);}
 await writeFile(path.join(appRoot,'desktop-admin','package.json'),JSON.stringify({name:'kitsnode-admin-desktop',version:desktopManifest.version,main:'main.cjs',private:true},null,2)+'\n');
 await writeFile(path.join(appRoot,'package.json'),JSON.stringify({name:'kitsnode-admin-runtime',version:desktopManifest.version,private:true},null,2)+'\n');
 const packageAccept=(name,directory)=>directory?!/^(?:node_modules|tests?|__tests__|fixtures?|examples?|docs?|coverage|settings|secrets|\.git|\.github)$/i.test(name):
  !/(?:^\.|\.(?:test|spec)\.|(?:^|[-_])test(?:\.|[-_])|(?:settings|secrets|credentials)\.json$)/i.test(name)&&(/\.(?:js|cjs|mjs|json|node|wasm|txt|md)$/i.test(name)||/^(?:license|licence|copying|notice)(?:\..*)?$/i.test(name));
 for(const pkg of packages)await copyTree(pkg.source,path.join(appRoot,pkg.path),packageAccept);
 await mkdir(path.join(releaseRoot,'runtime','node'),{recursive:true});await copyFile(nodePath,path.join(releaseRoot,'runtime','node','node.exe'));
 const nodeLicense=path.join(path.dirname(nodePath),'LICENSE');await regularSource(nodeLicense);await copyFile(nodeLicense,path.join(releaseRoot,'runtime','node','LICENSE'));
 // Only root runtime binaries and built-in administration modules are required.
 const psDestination=path.join(releaseRoot,'runtime','powershell');await mkdir(psDestination,{recursive:true});
 const psModules=new Set(['CimCmdlets','Microsoft.PowerShell.Archive','Microsoft.PowerShell.Diagnostics','Microsoft.PowerShell.Host',
  'Microsoft.PowerShell.Management','Microsoft.PowerShell.Security','Microsoft.PowerShell.Utility','Microsoft.WSMan.Management']);
 for(const entry of await readdir(powershellRoot,{withFileTypes:true})){
  const source=path.join(powershellRoot,entry.name);if(entry.isSymbolicLink())throw Error('linked_release_source');
  if(entry.isFile()&&(/\.dll$/i.test(entry.name)||['pwsh.exe','createdump.exe','pwsh.deps.json','pwsh.runtimeconfig.json','LICENSE.txt','ThirdPartyNotices.txt','Microsoft.PowerShell.GraphicalHost.dll.config'].includes(entry.name))){await regularSource(source);await copyFile(source,path.join(psDestination,entry.name));}
 }
 // Fixed vendor-compatible runtime policy; never inherit the build machine's
 // powershell.config.json, profiles or user settings. Restricted skips even the
 // built-in signed type-data modules on an otherwise clean Windows machine.
 await writeFile(path.join(psDestination,'powershell.config.json'),JSON.stringify({'Microsoft.PowerShell:ExecutionPolicy':'RemoteSigned'},null,2)+'\n');
 // Add-Type compiles the reviewed Windows Job Object supervisor and resolves
 // framework reference assemblies from this vendor runtime directory.
 await copyTree(path.join(powershellRoot,'ref'),path.join(psDestination,'ref'),(name,directory)=>!directory&&/\.dll$/i.test(name));
 for(const module of psModules)await copyTree(path.join(powershellRoot,'Modules',module),path.join(psDestination,'Modules',module),
  (name,directory)=>directory||/\.(?:dll|psm1|psd1|ps1xml|xml|txt|mof|mfl)$/i.test(name));
 const stageRoot=await mkdtemp(path.join(outputParent,'.desktop-stage-'));
 await desktopBuilder.stage(path.join(repoRoot,'desktop-admin'),stageRoot);
 const [desktopOutput]=await packager({dir:stageRoot,name:'KitsnodeAdmin',platform:'win32',arch:'x64',electronVersion:desktopManifest.devDependencies.electron,
  out:await mkdtemp(path.join(outputParent,'.desktop-package-')),overwrite:false,asar:true,prune:false});
 await rename(desktopOutput,path.join(releaseRoot,'desktop'));
 const {extractFile}=desktopRequire('@electron/asar');
 const recoveryModule='session-recovery.cjs';
 const desktopArchive=path.join(releaseRoot,'desktop','resources','app.asar');
 const stagedRecovery=await readFile(path.join(appRoot,'desktop-admin',recoveryModule));
 if(!extractFile(desktopArchive,recoveryModule).equals(stagedRecovery))throw Error('session_recovery_package_mismatch');
 const packageStaging=path.dirname(desktopOutput);
 for(const temporary of [stageRoot,packageStaging]){if(path.dirname(temporary)!==outputParent||!path.basename(temporary).startsWith('.desktop-'))throw Error('unsafe_stage_cleanup');await rm(temporary,{recursive:true,force:true});}
 const files=await inventory(releaseRoot);
 const manifest=await writeWindowsReleaseManifest(releaseRoot,{version:desktopManifest.version,runtimes:{node:nodeVersion,powershell:powershellVersion},
  sourcePolicy:'reviewed-working-tree-raw-bytes',codeSigning:'unsigned',
  dependencies:packages.map(({source,...pkg})=>pkg),
  immutableSources:files.filter(file=>immutableSql.includes(file.path.replace(/^app\//,'')))});
 await verifyWindowsRelease(releaseRoot);return {releaseRoot,manifest};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const result=await buildWindowsRelease({nodePath:process.env.KITS_RELEASE_NODE,powershellRoot:process.env.KITS_RELEASE_PWSH});console.log(JSON.stringify({releaseRoot:result.releaseRoot,sha256:result.manifest.aggregateSha256}));}
 catch{console.error('Release build failed. Runtime sources or packaging validation did not pass.');process.exitCode=1;}
}
