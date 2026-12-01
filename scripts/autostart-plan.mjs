import {readFile,lstat,readdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash,X509Certificate} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createAutostartPlan,autostartTaskSpec,validAutostartPlan} from '../keyword-api/src/autobid-autostart-plan.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url);
async function regular(file){let ancestor=file;while(ancestor){const info=await lstat(ancestor);if(info.isSymbolicLink())throw Error('invalid_path');const parent=path.dirname(ancestor);if(parent===ancestor)break;ancestor=parent;}const info=await lstat(file);if(!info.isFile()||info.size<1||info.size>536870912)throw Error('invalid_file');}
async function gather(directory,filter){const values=[];for(const entry of await readdir(directory,{withFileTypes:true})){if(entry.isSymbolicLink())throw Error('invalid_path');const file=path.join(directory,entry.name);if(entry.isDirectory())values.push(...await gather(file,filter));else if(entry.isFile()&&filter(file))values.push(file);}return values;}
export async function readAutostartPlan({settingsDirectory,powershellExecutable,nodeExecutable,ownerSid}={}){
 if(Number(process.versions.node.split('.')[0])<24)throw Error('node_24_required');
 const desktop=path.join(root,'desktop-admin'),assets=require('../desktop-admin/build.cjs').files;
 const clientPath=path.join(settingsDirectory,'admin-client.json'),serverPath=path.join(settingsDirectory,'admin-server.json');await regular(clientPath);await regular(serverPath);
 const client=require('../desktop-admin/configured-main.cjs').validateConfig(JSON.parse(await readFile(clientPath,'utf8'))),server=JSON.parse(await readFile(serverPath,'utf8')),target=new URL(client.serverOrigin);
 if(!['127.0.0.1','localhost'].includes(target.hostname)||!client.serverCertificatePath||server.publicOrigin!==client.serverOrigin||server.requestOrigin!==client.requestOrigin||server.administratorId!==client.trustedAdminActorId||server.projectRef!==client.trustedProjectRef||server.publishableKey!==client.publishableKey||server.certificatePath!==client.serverCertificatePath||server.port!==Number(target.port||443))throw Error('invalid_public_settings');
 await regular(client.serverCertificatePath);const certificate=new X509Certificate(await readFile(client.serverCertificatePath));if(createHash('sha256').update(certificate.raw).digest('hex')!==client.serverCertificateSha256.toLowerCase()||Date.parse(certificate.validFrom)>Date.now()||Date.parse(certificate.validTo)<=Date.now())throw Error('invalid_local_certificate');
 const files=[powershellExecutable,nodeExecutable,path.join(desktop,'node_modules','electron','dist','electron.exe'),path.join(desktop,'package.json'),path.join(root,'package.json'),path.join(root,'package-lock.json'),path.join(desktop,'package-lock.json'),...assets.map(file=>path.join(desktop,file)),...['admin-client.json','admin-server.json'].map(file=>path.join(settingsDirectory,file)),
  ...await gather(path.join(root,'scripts'),file=>/\.(?:mjs|ps1|cmd|cs)$/.test(file)),...await gather(path.join(root,'keyword-api','src'),file=>file.endsWith('.mjs')&&!file.endsWith('.test.mjs')),
  path.join(root,'keyword-api','admin-server.mjs'),...await gather(path.join(root,'src','lib'),file=>file.endsWith('.ts')),...await gather(path.join(root,'supabase','functions','kitsnode-ad-api','src'),file=>file.endsWith('.mjs')&&!file.endsWith('.test.mjs')),
  ...await gather(path.join(root,'supabase','migrations'),file=>/autobid_.*\.sql$/.test(file)),client.serverCertificatePath,...(server.databaseCertificatePath?[server.databaseCertificatePath]:[])];
 const hashed=[];for(const filename of [...new Set(files)]){await regular(filename);hashed.push({path:filename,sha256:createHash('sha256').update(await readFile(filename)).digest('hex')});}
 return createAutostartPlan({ownerSid,repositoryRoot:root.replace(/[\\/]$/,''),settingsDirectory,powershellExecutable,nodeExecutable,files:hashed});
}
export async function verifyAutostartPlan(plan){
 if(!validAutostartPlan(plan))return false;
 try{const actual=await readAutostartPlan(plan);return actual.sha256===plan.sha256;}catch{return false;}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const plan=['verify','spec'].includes(process.env.KITS_AUTOSTART_ACTION)?JSON.parse(await readFile(process.env.KITS_AUTOSTART_MANIFEST,'utf8')):await readAutostartPlan({settingsDirectory:process.env.KITS_AUTOSTART_SETTINGS,powershellExecutable:process.env.KITS_AUTOSTART_PWSH,nodeExecutable:process.execPath,ownerSid:process.env.KITS_AUTOSTART_SID});
  if(process.env.KITS_AUTOSTART_ACTION==='verify'&&!await verifyAutostartPlan(plan))throw Error('changed_bundle');
  console.log(JSON.stringify({ok:true,plan,spec:autostartTaskSpec(plan)}));
 }catch{console.log(JSON.stringify({ok:false,code:'autostart_plan_unavailable'}));process.exitCode=1;}
}
