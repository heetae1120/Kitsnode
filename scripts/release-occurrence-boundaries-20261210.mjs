// Finalize stable calendar-day identities, retaining all installed bytes.
import fs from 'node:fs/promises';import path from 'node:path';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {readInstalledWindowsRelease} from './windows-release-install.mjs';
import {writeWindowsReleaseManifest,verifyWindowsRelease} from './windows-release-manifest.mjs';
const repo=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url),asar=require('../desktop-admin/node_modules/@electron/asar/lib/asar.js');
const install=await readInstalledWindowsRelease();if(install.aggregateSha256!=='9d6f7310fb3467891bd70b00a1389397addaa60621bc8df96b7292258f1f6194')throw Error('installed_baseline_changed');
const output=await fs.mkdtemp(path.join(repo,'dist/releases/occurrence-boundaries-'));await fs.cp(install.releaseRoot,output,{recursive:true,force:false,errorOnExist:false});
const stage=await fs.mkdtemp(path.join(repo,'tmp/occurrence-boundaries-stage-'));asar.extractAll(path.join(install.releaseRoot,'desktop/resources/app.asar'),stage);
const name='schedule-occurrence-journal.cjs';await fs.copyFile(path.join(repo,'desktop-admin',name),path.join(stage,name));await fs.copyFile(path.join(repo,'desktop-admin',name),path.join(output,'app/desktop-admin',name));
await asar.createPackage(stage,path.join(output,'desktop/resources/app.asar'));
const old=JSON.parse(await fs.readFile(path.join(install.releaseRoot,'release-manifest.json'),'utf8')),{files,aggregateSha256,...metadata}=old;
const manifest=await writeWindowsReleaseManifest(output,{...metadata,sourcePolicy:'installed-release-plus-stable-dated-occurrence-boundaries'});await verifyWindowsRelease(output,{expectedSha256:manifest.aggregateSha256});
const changed=manifest.files.filter(x=>old.files.find(y=>y.path===x.path)?.sha256!==x.sha256).map(x=>x.path).sort();if(JSON.stringify(changed)!==JSON.stringify(['app/desktop-admin/'+name,'desktop/resources/app.asar']))throw Error('unexpected_release_changes');
const result={releaseRoot:output,sha256:manifest.aggregateSha256,baseSha256:install.aggregateSha256,changed};await fs.writeFile(path.join(repo,'tmp/occurrence-keywords-20261210/final-candidate.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
