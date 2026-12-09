import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {writeWindowsReleaseManifest,verifyWindowsRelease} from './windows-release-manifest.mjs';
const require=createRequire(import.meta.url),repo=fileURLToPath(new URL('../',import.meta.url));
const asar=require('../desktop-admin/node_modules/@electron/asar/lib/asar.js');
const names=['runtime.cjs','configured-main.cjs','background-lifecycle.cjs','rui-control-host.cjs','main.cjs','existing-window-request.cjs'];
const install=await readInstalledWindowsRelease(),reviewedBase=JSON.parse(await fs.readFile(path.join(repo,'tmp/rui-control-installed-base.json'),'utf8'));
if(install.aggregateSha256!==reviewedBase.aggregateSha256)throw Error('installed_release_changed');
for(const name of names.slice(0,2))if(await fs.readFile(path.join(install.releaseRoot,'app/desktop-admin',name),'utf8')!==await fs.readFile(path.join(repo,'tmp','rui-base-'+name),'utf8'))throw Error('reviewed_base_changed');
// Capture the complete reviewed inputs before copying/repacking; an intervening
// edit fails this release rather than entering a previously tested package.
const inputs=new Map(await Promise.all(names.map(async name=>[name,await fs.readFile(path.join(repo,'desktop-admin',name))])));
const output=await fs.mkdtemp(path.join(repo,'dist/releases/rui-program-control-'));
await fs.cp(install.releaseRoot,output,{recursive:true,force:false,errorOnExist:false});
const stage=await fs.mkdtemp(path.join(repo,'tmp/rui-program-control-stage-'));
asar.extractAll(path.join(install.releaseRoot,'desktop/resources/app.asar'),stage);
for(const [name,bytes] of inputs){
 if(!bytes.equals(await fs.readFile(path.join(repo,'desktop-admin',name))))throw Error('reviewed_source_changed');
 await fs.writeFile(path.join(stage,name),bytes);await fs.writeFile(path.join(output,'app/desktop-admin',name),bytes);
}
await fs.copyFile(path.join(repo,'scripts/open-installed-admin.ps1'),path.join(output,'app/scripts/open-installed-admin.ps1'));
await asar.createPackage(stage,path.join(output,'desktop/resources/app.asar'));
const old=JSON.parse(await fs.readFile(path.join(install.releaseRoot,'release-manifest.json'),'utf8'));
const {files,aggregateSha256,...metadata}=old;
const manifest=await writeWindowsReleaseManifest(output,{...metadata,sourcePolicy:'installed-release-plus-reviewed-rui-program-control'});
await verifyWindowsRelease(output,{expectedSha256:manifest.aggregateSha256});
const result={releaseRoot:output,sha256:manifest.aggregateSha256,baseSha256:install.aggregateSha256,changed:manifest.files.filter(x=>old.files.find(y=>y.path===x.path)?.sha256!==x.sha256).map(x=>x.path),sources:Object.fromEntries([...inputs].map(([name,bytes])=>[name,createHash('sha256').update(bytes).digest('hex')]))};
await fs.writeFile(path.join(repo,'tmp/rui-program-control-release-20261209.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
