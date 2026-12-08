import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {validateReleasePath,inventory,launchPaths,writeWindowsReleaseManifest,verifyWindowsRelease} from './windows-release-manifest.mjs';
import {productionPackages,immutableSql,validateRuntimeSourcePath,buildReleaseDesktopUi,chromeRankExtensionFiles} from './release-build.mjs';
async function fixture(t){const directory=await mkdtemp(path.join(os.tmpdir(),'kits-release-test-'));t.after(async()=>{if(path.dirname(directory)!==os.tmpdir()||!path.basename(directory).startsWith('kits-release-test-'))throw Error('unsafe_cleanup');await rm(directory,{recursive:true,force:true});});
 for(const relative of Object.values(launchPaths)){await mkdir(path.dirname(path.join(directory,relative)),{recursive:true});await writeFile(path.join(directory,relative),'inert test file');}return directory;}

test('release renderer build replaces stale assets and propagates build failures',async t=>{
 const root=await fixture(t),desktop=path.join(root,'desktop-admin');await mkdir(path.join(desktop,'ui'),{recursive:true});
 const output=path.join(desktop,'ui','request.bundle.js');await writeFile(output,'stale renderer');
 await writeFile(path.join(desktop,'renderer-source.txt'),'current diagnostic screen');
 const script=path.join(desktop,'build-ui.cjs');
 await writeFile(script,"const fs=require('node:fs'),path=require('node:path');fs.writeFileSync(path.join(__dirname,'ui/request.bundle.js'),fs.readFileSync(path.join(__dirname,'renderer-source.txt')));");
 await buildReleaseDesktopUi({repoRoot:root,nodePath:process.execPath,env:{}});
 assert.equal(await readFile(output,'utf8'),'current diagnostic screen');
 await writeFile(script,'process.exit(1)');
 await assert.rejects(buildReleaseDesktopUi({repoRoot:root,nodePath:process.execPath,env:{}}));
});
test('rejects traversal, ADS, DOS devices and ambiguous Windows paths',()=>{
 for(const item of ['../secret','.','/absolute','C:/file','a\\b','a//b','a/.','a/..','a:name','NUL.txt','con','a.','a ','a\u0000b'])assert.throws(()=>validateReleasePath(item));
 assert.equal(validateReleasePath('app/keyword-api/admin-server.mjs'),'app/keyword-api/admin-server.mjs');
});
test('runtime source policy accepts reviewed command launchers and rejects configuration, credentials and tests',()=>{
 assert.equal(validateRuntimeSourcePath('scripts/manage-installed-autostart-windows.cmd'),'scripts/manage-installed-autostart-windows.cmd');
 for(const file of ['scripts/local.env','scripts/server-secrets.clixml','scripts/admin-server.json','scripts/secrets/leak.mjs','scripts/example.test.mjs','desktop-admin/dist/old.cjs','node_modules/pg/index.js'])assert.throws(()=>validateRuntimeSourcePath(file));
});

test('Chrome extension packaging admits only its reviewed four public assets',()=>{
 assert.equal(chromeRankExtensionFiles.length,4);for(const file of chromeRankExtensionFiles)assert.equal(validateRuntimeSourcePath(file),file);
 for(const file of ['browser-extension/chrome-rank-source/secret.json','browser-extension/chrome-rank-source/test.mjs','browser-extension/other/manifest.json'])assert.throws(()=>validateRuntimeSourcePath(file));
});
test('manifest validates exact bytes, expected digest and complete inventory',async t=>{
 const directory=await fixture(t),sql=Buffer.from('one\r\ntwo\nthree\r\n');await writeFile(path.join(directory,'mixed.sql'),sql);
 const manifest=await writeWindowsReleaseManifest(directory);assert.equal((await verifyWindowsRelease(directory,{expectedSha256:manifest.aggregateSha256})).aggregateSha256,manifest.aggregateSha256);
 assert.equal(manifest.files.find(x=>x.path==='mixed.sql').sha256,createHash('sha256').update(sql).digest('hex'));
 await assert.rejects(verifyWindowsRelease(directory,{expectedSha256:'0'.repeat(64)}));
 await writeFile(path.join(directory,'unexpected.env'),'secret');await assert.rejects(verifyWindowsRelease(directory));await rm(path.join(directory,'unexpected.env'));
 await writeFile(path.join(directory,'mixed.sql'),'one\ntwo\nthree\n');await assert.rejects(verifyWindowsRelease(directory));
});
test('manifest rejects forged duplicate/case inventory and changed launch metadata',async t=>{
 const directory=await fixture(t),manifest=await writeWindowsReleaseManifest(directory);
 manifest.files.push({...manifest.files[0],path:manifest.files[0].path.toUpperCase()});await writeFile(path.join(directory,'release-manifest.json'),JSON.stringify(manifest));await assert.rejects(verifyWindowsRelease(directory));
 await writeWindowsReleaseManifest(directory);const forged=JSON.parse(await readFile(path.join(directory,'release-manifest.json')));forged.launchPaths.desktop='../escape.exe';await writeFile(path.join(directory,'release-manifest.json'),JSON.stringify(forged));await assert.rejects(verifyWindowsRelease(directory));
});
test('junction/symlink sources cannot enter inventory',async t=>{
 const directory=await fixture(t),target=await mkdtemp(path.join(os.tmpdir(),'kits-release-link-'));t.after(()=>rm(target,{recursive:true,force:true}));
 await symlink(target,path.join(directory,'linked'),'junction');await assert.rejects(inventory(directory),/linked_release_source/);
});
test('production dependency closure excludes framework and dev tooling',async()=>{
 const packages=await productionPackages(path.resolve(import.meta.dirname,'..'));assert.ok(packages.some(x=>x.name==='pg'));assert.ok(packages.some(x=>x.name==='@supabase/supabase-js'));
 assert.ok(packages.every(x=>!['next','react','typescript','esbuild','electron','tsx'].includes(x.name)));assert.equal(new Set(packages.map(x=>x.path)).size,packages.length);
 assert.equal(immutableSql.length,15);
});
