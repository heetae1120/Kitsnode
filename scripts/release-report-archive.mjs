// Incremental local release: preserve every installed byte except reviewed files.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {writeWindowsReleaseManifest,verifyWindowsRelease} from './windows-release-manifest.mjs';
const require=createRequire(import.meta.url),repo=fileURLToPath(new URL('../',import.meta.url));
const asar=require('../desktop-admin/node_modules/@electron/asar/lib/asar.js');
const install=await readInstalledWindowsRelease(),base=install.releaseRoot;
const output=await fs.mkdtemp(path.join(repo,'dist/releases/report-archive-'));
await fs.cp(base,output,{recursive:true,errorOnExist:false,force:false});
const stage=await fs.mkdtemp(path.join(repo,'tmp/report-archive-stage-'));
asar.extractAll(path.join(base,'desktop/resources/app.asar'),stage);
const names=['operations-supervisor.cjs','managed-connection-bridge.cjs','runtime.cjs'];
// The runtime already contains other work. Reject accidental unrelated changes.
const runtime=await fs.readFile(path.join(repo,'desktop-admin/runtime.cjs'),'utf8');
const previous=await fs.readFile(path.join(stage,'runtime.cjs'),'utf8');
if(runtime.replaceAll('\r\n','\n')!==previous.replaceAll('\r\n','\n')&&runtime.replace('onConnected:()=>operationsSupervisor?.runNow(),','').replaceAll('\r\n','\n')!==previous.replaceAll('\r\n','\n'))throw Error('unreviewed_runtime_changes');
for(const name of names){
 await fs.copyFile(path.join(repo,'desktop-admin',name),path.join(stage,name));
 await fs.copyFile(path.join(repo,'desktop-admin',name),path.join(output,'app/desktop-admin',name));
}
await asar.createPackage(stage,path.join(output,'desktop/resources/app.asar'));
const old=JSON.parse(await fs.readFile(path.join(base,'release-manifest.json'),'utf8'));
const {files,aggregateSha256,...metadata}=old;
const manifest=await writeWindowsReleaseManifest(output,{...metadata,sourcePolicy:'installed-release-plus-reviewed-report-archive'});
await verifyWindowsRelease(output,{expectedSha256:manifest.aggregateSha256});
const changed=manifest.files.filter(x=>old.files.find(y=>y.path===x.path)?.sha256!==x.sha256).map(x=>x.path);
const result={releaseRoot:output,sha256:manifest.aggregateSha256,baseSha256:install.aggregateSha256,changed};
await fs.writeFile(path.join(repo,'tmp/report-archive-release-20261209.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
