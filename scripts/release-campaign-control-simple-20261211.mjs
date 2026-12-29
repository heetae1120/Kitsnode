import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {writeWindowsReleaseManifest,verifyWindowsRelease} from './windows-release-manifest.mjs';
const repo=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url),task=path.join(repo,'tmp/campaign-control-simple-20261211');
const base=await readInstalledWindowsRelease(),plan=JSON.parse(await fs.readFile(path.join(task,'bundle-review.json'),'utf8'));
if(base.aggregateSha256!==plan.baseRelease)throw Error('installed_baseline_changed');
const output=await fs.mkdtemp(path.join(repo,'dist/releases/campaign-control-simple-'));
await fs.cp(base.releaseRoot,output,{recursive:true,force:false});
const stage=await fs.mkdtemp(path.join(repo,'tmp/campaign-control-simple-asar-')),asar=require('../desktop-admin/node_modules/@electron/asar/lib/asar.js');
asar.extractAll(path.join(base.releaseRoot,'desktop/resources/app.asar'),stage);
for(const name of ['request.bundle.js','operations-flow.css']){await fs.copyFile(path.join(repo,'desktop-admin/ui',name),path.join(stage,'ui',name));await fs.copyFile(path.join(repo,'desktop-admin/ui',name),path.join(output,'app/desktop-admin/ui',name));}
await asar.createPackage(stage,path.join(output,'desktop/resources/app.asar'));
for(const name of plan.native){await fs.copyFile(path.join(repo,'desktop-admin',name),path.join(stage,name));await fs.copyFile(path.join(repo,'desktop-admin',name),path.join(output,'app/desktop-admin',name));}
await asar.createPackage(stage,path.join(output,'desktop/resources/app.asar'));
const old=JSON.parse(await fs.readFile(path.join(base.releaseRoot,'release-manifest.json'),'utf8'));
const {files,aggregateSha256,...metadata}=old;
const manifest=await writeWindowsReleaseManifest(output,{...metadata,sourcePolicy:'installed-release-plus-campaign-control-simple-list'});
await verifyWindowsRelease(output,{expectedSha256:manifest.aggregateSha256});
const changed=manifest.files.filter(x=>old.files.find(y=>y.path===x.path)?.sha256!==x.sha256).map(x=>x.path).sort();
if(JSON.stringify(changed)!==JSON.stringify(plan.expectedChanges??[...plan.native.map(name=>'app/desktop-admin/'+name),'app/desktop-admin/ui/operations-flow.css','app/desktop-admin/ui/request.bundle.js','desktop/resources/app.asar'].sort()))throw Error('unexpected_release_changes');
const result={releaseRoot:output,sha256:manifest.aggregateSha256,baseSha256:base.aggregateSha256,changed};
await fs.writeFile(path.join(task,'candidate.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
