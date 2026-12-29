import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
import {readInstalledWindowsRelease,inspectWindowsReleaseHost} from './windows-release-install.mjs';
import {writeWindowsReleaseManifest,verifyWindowsRelease} from './windows-release-manifest.mjs';
const root=process.cwd(),require=createRequire(import.meta.url),task=path.join(root,'tmp/preflight-fix-20261217'),build=JSON.parse(await fs.readFile(path.join(task,'build.json'),'utf8')),base=await readInstalledWindowsRelease();
if(!build.baselineMatchesInstalled||base.aggregateSha256!==build.baseSha256)throw Error('installed_baseline_changed');
const hash=x=>createHash('sha256').update(x).digest('hex'),native=['configured-transport.cjs','profile-preflight-bridge.cjs'];
const asar=require('../desktop-admin/node_modules/@electron/asar/lib/asar.js');
for(const file of native){const old=spawnSync('git',['show','HEAD:desktop-admin/'+file],{encoding:'utf8',windowsHide:true});const installed=await fs.readFile(path.join(base.releaseRoot,'app/desktop-admin',file),'utf8');if(old.status!==0||hash(old.stdout.replaceAll('\r\n','\n'))!==hash(installed.replaceAll('\r\n','\n')))throw Error('native_baseline_changed:'+file);}
const output=await fs.mkdtemp(path.join(root,'dist/releases/preflight-fix-')),stage=await fs.mkdtemp(path.join(task,'asar-'));
await fs.cp(base.releaseRoot,output,{recursive:true,force:false});asar.extractAll(path.join(base.releaseRoot,'desktop/resources/app.asar'),stage);
for(const file of native){await fs.copyFile(path.join(root,'desktop-admin',file),path.join(stage,file));await fs.copyFile(path.join(root,'desktop-admin',file),path.join(output,'app/desktop-admin',file));}
for(const folder of [stage,path.join(output,'app/desktop-admin')])await fs.copyFile(path.join(task,'request.bundle.js'),path.join(folder,'ui/request.bundle.js'));
await asar.createPackage(stage,path.join(output,'desktop/resources/app.asar'));
const oldManifest=JSON.parse(await fs.readFile(path.join(base.releaseRoot,'release-manifest.json'),'utf8')),{files,aggregateSha256,...metadata}=oldManifest;
const manifest=await writeWindowsReleaseManifest(output,{...metadata,sourcePolicy:'installed-release-plus-preflight-timeout-fix-20261217'});await verifyWindowsRelease(output,{expectedSha256:manifest.aggregateSha256});
const changed=manifest.files.filter(x=>files.find(y=>y.path===x.path)?.sha256!==x.sha256).map(x=>x.path).sort(),expected=[...native.map(x=>'app/desktop-admin/'+x),'app/desktop-admin/ui/request.bundle.js','desktop/resources/app.asar'].sort();
if(JSON.stringify(changed)!==JSON.stringify(expected))throw Error('unexpected_release_changes');
const report={releaseRoot:output,sha256:manifest.aggregateSha256,baseSha256:base.aggregateSha256,changed,host:await inspectWindowsReleaseHost(),installed:false,reason:'preserve_live_advertising_and_reservations'};
await fs.writeFile(path.join(task,'candidate.json'),JSON.stringify(report,null,2)+'\n');await fs.copyFile(path.join(task,'request.bundle.js'),path.join(root,'desktop-admin/ui/request.bundle.js'));console.log(JSON.stringify(report));
