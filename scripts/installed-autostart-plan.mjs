import {readFile,lstat} from 'node:fs/promises';
import path from 'node:path';
import {createHash,X509Certificate} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {regularSource,verifyWindowsRelease} from './windows-release-manifest.mjs';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {createAdminOperationsPlan} from './admin-operations-plan.mjs';
import {quoteWindowsArgument} from '../keyword-api/src/autobid-autostart-plan.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const absolute=value=>typeof value==='string'&&value.length<=1024&&/^[a-z]:\\/i.test(value)&&path.win32.normalize(value)===value&&!/[\u0000-\u001f"<>|?*\u007f]/.test(value)&&!value.slice(2).includes(':');
const requiredScripts=['run-installed-autostart-windows.ps1','manage-installed-autostart-windows.ps1','manage-installed-autostart-windows.cmd','installed-autostart-plan.mjs','autostart-common.ps1','admin-settings-guard.ps1','run-admin-installed-windows.ps1'];
const planKeys=['version','kind','ownerSid','installRoot','settingsDirectory','releaseSha256','files','sha256'];

/** Version 2 canonical contract. Ordinal path order and property order are also
 * reconstructed by the PowerShell launcher before it loads another code file. */
export function createInstalledAutostartPlan({ownerSid,installRoot,settingsDirectory,releaseSha256,files}={}){
 if(typeof ownerSid!=='string'||!/^S-1-(?:[0-9]+-){1,14}[0-9]+$/.test(ownerSid)||['S-1-5-18','S-1-5-19','S-1-5-20'].includes(ownerSid)||![installRoot,settingsDirectory].every(absolute)||!digest(releaseSha256)||!Array.isArray(files)||files.length<1||files.length>4096)throw Error('invalid_installed_autostart_plan');
 const releaseRoot=path.win32.join(installRoot,'releases',releaseSha256);
 const copied=files.map(file=>{if(!exact(file,['path','sha256'])||!absolute(file.path)||!digest(file.sha256)||/\.(?:clixml|env|key)$/i.test(file.path))throw Error('invalid_installed_autostart_plan');return {path:file.path,sha256:file.sha256};}).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 if(new Set(copied.map(file=>file.path.toLowerCase())).size!==copied.length)throw Error('invalid_installed_autostart_plan');
 const mandatory=[path.win32.join(installRoot,'current.json'),...['admin-client.json','admin-server.json'].map(file=>path.win32.join(settingsDirectory,file)),...['runtime/node/node.exe','runtime/powershell/pwsh.exe','desktop/KitsnodeAdmin.exe','app/keyword-api/admin-server.mjs','release-manifest.json',...requiredScripts.map(file=>'app/scripts/'+file)].map(file=>path.win32.join(releaseRoot,file))];
 if(!mandatory.every(filename=>copied.some(file=>file.path===filename)))throw Error('missing_installed_autostart_file');
 const value={version:2,kind:'installed_release',ownerSid,installRoot,settingsDirectory,releaseSha256,files:copied};
 return Object.freeze({...value,sha256:sha(JSON.stringify(value))});
}
export function validInstalledAutostartPlan(value){if(!exact(value,planKeys)||value.version!==2||value.kind!=='installed_release'||!digest(value.sha256))return false;try{return createInstalledAutostartPlan(value).sha256===value.sha256;}catch{return false;}}
const xml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
export function installedAutostartTaskSpec(plan){
 if(!validInstalledAutostartPlan(plan))throw Error('invalid_installed_autostart_plan');
 const releaseRoot=path.win32.join(plan.installRoot,'releases',plan.releaseSha256),executable=path.win32.join(releaseRoot,'runtime/powershell/pwsh.exe');
 const script=path.win32.join(releaseRoot,'app/scripts/run-installed-autostart-windows.ps1'),manifest=path.win32.join(plan.settingsDirectory,'installed-autostart/manifest.json');
 const argumentsText=['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',quoteWindowsArgument(script),'-ManifestPath',quoteWindowsArgument(manifest),'-ExpectedManifestSha256',plan.sha256].join(' ');
 const taskName=`KitsnodeAdmin-Autostart-${sha(plan.ownerSid).slice(0,16)}`,description=`kitsnode-installed-autostart-v2:${plan.sha256}`;
 const taskXml=`<?xml version="1.0" encoding="UTF-16"?><Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><RegistrationInfo><Description>${description}</Description></RegistrationInfo><Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(plan.ownerSid)}</UserId><Delay>PT15S</Delay></LogonTrigger></Triggers><Principals><Principal id="KitsnodeUser"><UserId>${xml(plan.ownerSid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowHardTerminate>true</AllowHardTerminate><StartWhenAvailable>false</StartWhenAvailable><RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable><Enabled>false</Enabled><Hidden>true</Hidden><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>7</Priority></Settings><Actions Context="KitsnodeUser"><Exec><Command>${xml(executable)}</Command><Arguments>${xml(argumentsText)}</Arguments><WorkingDirectory>${xml(releaseRoot)}</WorkingDirectory></Exec></Actions></Task>`;
 return {taskName,description,executable,argumentsText,workingDirectory:releaseRoot,taskXml};
}
async function bounded(filename,limit){const info=await regularSource(filename);if(info.size<1||info.size>limit)throw Error('invalid_public_file');const bytes=await readFile(filename);if(bytes.length>limit)throw Error('invalid_public_file');return bytes;}
async function noPending(settingsDirectory){try{await lstat(path.join(settingsDirectory,'.operations-change.json'));throw Error('settings_change_unconfirmed');}catch(error){if(error.code!=='ENOENT')throw error;}}
export async function readInstalledAutostartPlan({installRoot,settingsDirectory,ownerSid,expectedReleaseSha256}={}){
 if(Number(process.versions.node.split('.')[0])<24||![installRoot,settingsDirectory].every(absolute))throw Error('invalid_installed_autostart_configuration');
 await noPending(settingsDirectory);
 const installed=await readInstalledWindowsRelease({installRoot,settingsDirectory});
 if(expectedReleaseSha256!==undefined&&expectedReleaseSha256!==installed.aggregateSha256)throw Error('installed_release_changed');
 const manifest=await verifyWindowsRelease(installed.releaseRoot,{expectedSha256:installed.aggregateSha256});
 const clientPath=path.join(settingsDirectory,'admin-client.json'),serverPath=path.join(settingsDirectory,'admin-server.json');
 const clientBytes=await bounded(clientPath,8192),serverBytes=await bounded(serverPath,32768),client=JSON.parse(clientBytes),server=JSON.parse(serverBytes);
 if(createAdminOperationsPlan({serverSettings:server,clientSettings:client}).ok!==true)throw Error('invalid_public_settings');
 const certificateBytes=await bounded(client.serverCertificatePath,32768),certificate=new X509Certificate(certificateBytes);
 if(sha(certificate.raw)!==client.serverCertificateSha256.toLowerCase()||Date.parse(certificate.validFrom)>Date.now()||Date.parse(certificate.validTo)<=Date.now())throw Error('invalid_local_certificate');
 const extras=[{path:clientPath,bytes:clientBytes},{path:serverPath,bytes:serverBytes},{path:client.serverCertificatePath,bytes:certificateBytes},{path:path.join(installRoot,'current.json'),bytes:await bounded(path.join(installRoot,'current.json'),4096)},{path:path.join(installed.releaseRoot,'release-manifest.json'),bytes:await bounded(path.join(installed.releaseRoot,'release-manifest.json'),8388608)}];
 if(server.databaseCertificatePath){
  const bytes=await bounded(server.databaseCertificatePath,32768),pem=bytes.toString('utf8');
  if(!/^\s*-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----\s*$/.test(pem))throw Error('invalid_database_certificate');
  const certificate=new X509Certificate(pem),now=Date.now();
  // The public settings pin identifies the certificate's DER bytes, matching
  // the existing pool/import contract. Plan.files separately pins the PEM file.
  if(certificate.ca!==true||sha(certificate.raw)!==server.databaseCertificateSha256.toLowerCase()||Date.parse(certificate.validFrom)>now||Date.parse(certificate.validTo)<=now)throw Error('invalid_database_certificate');
  extras.push({path:server.databaseCertificatePath,bytes});
 }
 const files=new Map(manifest.files.map(file=>[path.join(installed.releaseRoot,file.path),{path:path.join(installed.releaseRoot,file.path),sha256:file.sha256}]));
 for(const file of extras)files.set(file.path,{path:file.path,sha256:sha(file.bytes)});
 await noPending(settingsDirectory);
 return createInstalledAutostartPlan({ownerSid,installRoot,settingsDirectory,releaseSha256:installed.aggregateSha256,files:[...files.values()]});
}
export async function verifyInstalledAutostartPlan(plan){if(!validInstalledAutostartPlan(plan))return false;try{return (await readInstalledAutostartPlan({...plan,expectedReleaseSha256:plan.releaseSha256})).sha256===plan.sha256;}catch{return false;}}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const action=process.env.KITS_INSTALLED_AUTOSTART_ACTION??'preview';if(!['preview','spec','verify'].includes(action))throw Error('invalid_action');
  const plan=action==='preview'?await readInstalledAutostartPlan({installRoot:process.env.KITS_INSTALLED_AUTOSTART_ROOT,settingsDirectory:process.env.KITS_INSTALLED_AUTOSTART_SETTINGS,ownerSid:process.env.KITS_INSTALLED_AUTOSTART_SID}):JSON.parse(await bounded(process.env.KITS_INSTALLED_AUTOSTART_MANIFEST,2097152));
  if(!validInstalledAutostartPlan(plan)||action==='verify'&&!await verifyInstalledAutostartPlan(plan))throw Error('changed_installed_bundle');
  console.log(JSON.stringify({ok:true,plan,spec:installedAutostartTaskSpec(plan)}));
 }catch{console.log(JSON.stringify({ok:false,code:'installed_autostart_plan_unavailable'}));process.exitCode=1;}
}
