import path from 'node:path';
import {createHash} from 'node:crypto';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const sha=v=>createHash('sha256').update(v).digest('hex');
const absolute=v=>typeof v==='string'&&path.win32.isAbsolute(v)&&!/[\u0000-\u001f"\u007f]/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const quoteWindowsArgument=value=>'"'+String(value).replace(/(\\*)"/g,'$1$1\\"').replace(/(\\+)$/,'$1$1')+'"';
export function createAutostartPlan({ownerSid,repositoryRoot,settingsDirectory,powershellExecutable,nodeExecutable,files}={}){
 if(typeof ownerSid!=='string'||!/^S-1-(?:[0-9]+-){1,14}[0-9]+$/.test(ownerSid)||['S-1-5-18','S-1-5-19','S-1-5-20'].includes(ownerSid)||![repositoryRoot,settingsDirectory,powershellExecutable,nodeExecutable].every(absolute)||path.win32.basename(powershellExecutable).toLowerCase()!=='pwsh.exe'||path.win32.basename(nodeExecutable).toLowerCase()!=='node.exe'||!Array.isArray(files)||files.length<1||files.length>2000)throw Error('invalid_autostart_plan');
 const copied=files.map(file=>{if(!exact(file,['path','sha256'])||!absolute(file.path)||!digest(file.sha256)||/\.(?:clixml|env|key)$/i.test(file.path))throw Error('invalid_autostart_plan');return {...file};}).sort((a,b)=>a.path.localeCompare(b.path,'en'));
 if(new Set(copied.map(file=>file.path.toLowerCase())).size!==copied.length)throw Error('invalid_autostart_plan');
 const result={version:1,ownerSid,repositoryRoot,settingsDirectory,powershellExecutable,nodeExecutable,files:copied};
 return Object.freeze({...result,sha256:sha(JSON.stringify(result))});
}
export function validAutostartPlan(value){
 if(!exact(value,['version','ownerSid','repositoryRoot','settingsDirectory','powershellExecutable','nodeExecutable','files','sha256'])||value.version!==1||!digest(value.sha256))return false;
 try{return createAutostartPlan(value).sha256===value.sha256;}catch{return false;}
}
const xml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
export function autostartTaskSpec(plan){
 if(!validAutostartPlan(plan))throw Error('invalid_autostart_plan');
 const taskName=`KitsnodeAdmin-Autostart-${sha(plan.ownerSid).slice(0,16)}`;
 const script=path.win32.join(plan.repositoryRoot,'scripts','run-admin-autostart-windows.ps1'),manifest=path.win32.join(plan.settingsDirectory,'autostart','manifest.json');
 const argumentsText=['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',quoteWindowsArgument(script),'-ManifestPath',quoteWindowsArgument(manifest)].join(' ');
 const description=`kitsnode-autostart-v1:${plan.sha256}`;
 const taskXml=`<?xml version="1.0" encoding="UTF-16"?><Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><RegistrationInfo><Description>${description}</Description></RegistrationInfo><Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(plan.ownerSid)}</UserId><Delay>PT15S</Delay></LogonTrigger></Triggers><Principals><Principal id="KitsnodeUser"><UserId>${xml(plan.ownerSid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><AllowHardTerminate>true</AllowHardTerminate><StartWhenAvailable>false</StartWhenAvailable><RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable><Enabled>false</Enabled><Hidden>true</Hidden><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Priority>7</Priority></Settings><Actions Context="KitsnodeUser"><Exec><Command>${xml(plan.powershellExecutable)}</Command><Arguments>${xml(argumentsText)}</Arguments><WorkingDirectory>${xml(plan.repositoryRoot)}</WorkingDirectory></Exec></Actions></Task>`;
 return Object.freeze({taskName,description,executable:plan.powershellExecutable,argumentsText,workingDirectory:plan.repositoryRoot,taskXml});
}
