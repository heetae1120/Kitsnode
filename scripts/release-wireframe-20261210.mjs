import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {writeWindowsReleaseManifest,verifyWindowsRelease} from './windows-release-manifest.mjs';
const repo=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url);
const base=await readInstalledWindowsRelease(),task=path.join(repo,'tmp/wireframe-refactor-20261210');
const output=await fs.mkdtemp(path.join(repo,'dist/releases/wireframe-'));
await fs.cp(base.releaseRoot,output,{recursive:true,force:false});
const stage=await fs.mkdtemp(path.join(repo,'tmp/wireframe-asar-'));
const asar=require('../desktop-admin/node_modules/@electron/asar/lib/asar.js');
asar.extractAll(path.join(base.releaseRoot,'desktop/resources/app.asar'),stage);
const reviewed=['portfolio-schedule.cjs','advertising-schedule-status-bridge.cjs','schedule-occurrence-journal.cjs','ui/request.bundle.js','ui/operations-flow.css'];
for(const relative of reviewed){
 await fs.copyFile(path.join(repo,'desktop-admin',relative),path.join(stage,relative));
 await fs.copyFile(path.join(repo,'desktop-admin',relative),path.join(output,'app/desktop-admin',relative));
}
await asar.createPackage(stage,path.join(output,'desktop/resources/app.asar'));
const old=JSON.parse(await fs.readFile(path.join(base.releaseRoot,'release-manifest.json'),'utf8'));
const {files,aggregateSha256,...metadata}=old;
const manifest=await writeWindowsReleaseManifest(output,{...metadata,sourcePolicy:'installed-release-plus-reviewed-wireframe-and-stale-occurrence-fix'});
await verifyWindowsRelease(output,{expectedSha256:manifest.aggregateSha256});
const changed=manifest.files.filter(x=>old.files.find(y=>y.path===x.path)?.sha256!==x.sha256).map(x=>x.path).sort();
const expected=[...reviewed.map(p=>'app/desktop-admin/'+p),'desktop/resources/app.asar'].sort();
if(JSON.stringify(changed)!==JSON.stringify(expected))throw Error('unexpected_release_changes');
const result={releaseRoot:output,sha256:manifest.aggregateSha256,baseSha256:base.aggregateSha256,changed};
await fs.writeFile(path.join(task,'candidate.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
