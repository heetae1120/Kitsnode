import {readFile,open,unlink,lstat} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {verifyWindowsRelease,regularSource} from './windows-release-manifest.mjs';

const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const osKeys=new Set(['SYSTEMROOT','WINDIR','SYSTEMDRIVE','COMSPEC','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','USERNAME','USERDOMAIN','PATH','PATHEXT','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS','HOMEDRIVE','HOMEPATH','OS']);
export function installedLaunchEnvironment(source=process.env){return Object.fromEntries(Object.entries(source).filter(([key,value])=>osKeys.has(key.toUpperCase())&&typeof value==='string'));}
export function defaultInstallRoot(){if(!process.env.LOCALAPPDATA)throw Error('installed_launch_unavailable');return path.join(process.env.LOCALAPPDATA,'KitsnodeAdminProgram');}
const absolute=value=>{if(typeof value!=='string'||!path.isAbsolute(value))throw Error('installed_launch_unavailable');return path.resolve(value);};
export async function previewInstalledLaunch({installRoot=defaultInstallRoot(),settingsDirectory=path.join(process.env.LOCALAPPDATA||'','KitsnodeAdmin'),expectedSha256}={}){
 installRoot=absolute(installRoot);settingsDirectory=absolute(settingsDirectory);
 try{await lstat(path.join(settingsDirectory,'.operations-change.json'));throw Error('settings_change_unconfirmed');}catch(error){if(error.code!=='ENOENT')throw error;}
 const currentPath=path.join(installRoot,'current.json');await regularSource(currentPath);const current=JSON.parse(await readFile(currentPath,'utf8'));
 if(current?.schemaVersion!==1||!hash(current.aggregateSha256)||current.relativeRoot!==`releases/${current.aggregateSha256}`||
  current.previousSha256!==null&&!hash(current.previousSha256)||Object.keys(current).length!==4||Object.keys(current).some(key=>!['schemaVersion','aggregateSha256','relativeRoot','previousSha256'].includes(key)))throw Error('installed_launch_unavailable');
 if(expectedSha256!==undefined&&(!hash(expectedSha256)||current.aggregateSha256!==expectedSha256))throw Error('installed_release_changed');
 const releaseRoot=path.join(installRoot,'releases',current.aggregateSha256),manifest=await verifyWindowsRelease(releaseRoot,{expectedSha256:current.aggregateSha256});
 const flags={};for(const name of ['admin-server.json','admin-client.json']){const filename=path.join(settingsDirectory,name);await regularSource(filename);const config=JSON.parse(await readFile(filename,'utf8'));for(const field of ['executionWorkerEnabled','performanceCollectionEnabled'])if(Object.hasOwn(config,field)){if(typeof config[field]!=='boolean')throw Error('invalid_launch_settings');flags[`${name}:${field}`]=config[field];}}
 return {schemaVersion:1,phase:'preview',installRoot,settingsDirectory,releaseRoot,aggregateSha256:manifest.aggregateSha256,
  nodeExecutable:path.join(releaseRoot,manifest.launchPaths.node),powershellExecutable:path.join(releaseRoot,manifest.launchPaths.powershell),desktopExecutable:path.join(releaseRoot,manifest.launchPaths.desktop),
  supervisor:path.join(releaseRoot,'app','scripts','run-admin-installed-windows.ps1'),flags};
}
export async function startInstalledLaunch(options={}){
 if(process.platform!=='win32'||!hash(options.expectedSha256))throw Error('explicit_installed_start_required');
 const installRoot=absolute(options.installRoot??defaultInstallRoot()),lockPath=path.join(installRoot,'.install.lock'),nonce=randomUUID();
 // A crashed holder leaves a stale lock for deliberate recovery; never remove
 // an unknown lock or silently retry while installation might be in progress.
 let lock;try{await regularSource(path.join(installRoot,'current.json'));lock=await open(lockPath,'wx');}catch{throw Error('installed_launch_locked');}
 try{
  await lock.writeFile(JSON.stringify({schemaVersion:1,pid:process.pid,nonce,purpose:'launch'}));await lock.sync();
  const plan=await previewInstalledLaunch({...options,installRoot});
  const args=['-NoProfile','-NonInteractive','-File',plan.supervisor,'-InstallRoot',plan.installRoot,'-SettingsDirectory',plan.settingsDirectory,'-ExpectedSha256',plan.aggregateSha256,'-LaunchLockNonce',nonce];
  const code=await new Promise((resolve,reject)=>{const child=spawn(plan.powershellExecutable,args,{windowsHide:true,stdio:'ignore',env:installedLaunchEnvironment()});child.once('error',()=>reject(Error('installed_launch_failed')));child.once('exit',value=>resolve(value));});
  if(Number.isInteger(code)&&code>=20&&code<=26){process.exitCode=code;throw Error('installed_launch_failed')}if(code!==0)throw Error('installed_launch_failed');return {ok:true,phase:'stopped',aggregateSha256:plan.aggregateSha256};
 }finally{await lock?.close();try{const own=JSON.parse(await readFile(lockPath,'utf8'));if(own.nonce===nonce)await unlink(lockPath);}catch{}}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const args=process.argv.slice(2),options={};let start=false;for(let i=0;i<args.length;i++){const flag=args[i];if(flag==='--start'){if(start)throw Error();start=true;}else{const key={'--install-root':'installRoot','--settings-directory':'settingsDirectory','--expected-sha256':'expectedSha256'}[flag];if(!key||options[key]!==undefined||!args[i+1]||args[i+1].startsWith('--'))throw Error();options[key]=args[++i];}}
  console.log(JSON.stringify(start?await startInstalledLaunch(options):await previewInstalledLaunch(options)));
 }catch{console.log(JSON.stringify({ok:false,code:'installed_launch_blocked'}));process.exitCode??=1;}
}
