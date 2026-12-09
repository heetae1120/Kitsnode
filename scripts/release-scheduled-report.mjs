// Preserve the installed release; publish only the reviewed report changes.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {writeWindowsReleaseManifest,verifyWindowsRelease} from './windows-release-manifest.mjs';
const require=createRequire(import.meta.url),repo=fileURLToPath(new URL('../',import.meta.url));
const asar=require('../desktop-admin/node_modules/@electron/asar/lib/asar.js');
const install=await readInstalledWindowsRelease(),base=install.releaseRoot;
const baseline=await fs.readFile(path.join(repo,'tmp/scheduled-baseline-bundle.js'),'utf8');
if(baseline!==await fs.readFile(path.join(base,'app/desktop-admin/ui/request.bundle.js'),'utf8'))throw Error('installed_ui_changed');
const output=await fs.mkdtemp(path.join(repo,'dist/releases/scheduled-report-'));
await fs.cp(base,output,{recursive:true,errorOnExist:false,force:false});
const stage=await fs.mkdtemp(path.join(repo,'tmp/scheduled-report-stage-'));
asar.extractAll(path.join(base,'desktop/resources/app.asar'),stage);
const names=['runtime.cjs','performance-report-bridge.cjs','report-html.cjs','report-presentation.cjs','scheduled-report.cjs','ui/request.bundle.js'];
const runtime=await fs.readFile(path.join(repo,'desktop-admin/runtime.cjs'),'utf8');
const previous=await fs.readFile(path.join(stage,'runtime.cjs'),'utf8');
if(runtime.replace('readScheduleRecords:()=>advertisingScheduleRuntime?.host.status().records,','').replaceAll('\r\n','\n')!==previous.replaceAll('\r\n','\n'))throw Error('unreviewed_runtime_changes');
for(const name of names){
 await fs.copyFile(path.join(repo,'desktop-admin',name),path.join(stage,name));
 await fs.copyFile(path.join(repo,'desktop-admin',name),path.join(output,'app/desktop-admin',name));
}
await asar.createPackage(stage,path.join(output,'desktop/resources/app.asar'));
const old=JSON.parse(await fs.readFile(path.join(base,'release-manifest.json'),'utf8'));
const {files,aggregateSha256,...metadata}=old;
const manifest=await writeWindowsReleaseManifest(output,{...metadata,sourcePolicy:'installed-release-plus-reviewed-scheduled-report'});
await verifyWindowsRelease(output,{expectedSha256:manifest.aggregateSha256});
const changed=manifest.files.filter(x=>old.files.find(y=>y.path===x.path)?.sha256!==x.sha256).map(x=>x.path);
const result={releaseRoot:output,sha256:manifest.aggregateSha256,baseSha256:install.aggregateSha256,changed};
await fs.writeFile(path.join(repo,'tmp/scheduled-report-release-20261209.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
