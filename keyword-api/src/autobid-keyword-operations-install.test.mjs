import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readKeywordOperationsSources,keywordOperationsReviewManifest,keywordOperationsCheckIds,runKeywordOperationsInstall} from '../../scripts/install-keyword-operations.mjs';

test('review manifest binds exact fixed order and SQL bytes',async()=>{
 const sources=await readKeywordOperationsSources(),before=keywordOperationsReviewManifest(sources);
 assert.equal(before.sources.length,8);assert.match(before.sourceSha256,/^[a-f0-9]{64}$/);
 assert.throws(()=>keywordOperationsReviewManifest([...sources].reverse()),/invalid_source/);
 assert.throws(()=>keywordOperationsReviewManifest(sources.slice(0,6)),/invalid_source/,'public review always requires the complete eight-source target');
 assert.throws(()=>keywordOperationsReviewManifest(sources.slice(0,7)),/invalid_source/,'historical seven-source input cannot masquerade as the current target');
 assert.notEqual(keywordOperationsReviewManifest(sources.map((s,i)=>i? s:{...s,sql:s.sql+'\n'})).sourceSha256,before.sourceSha256,'even one reviewed SQL byte matters');
});
test('unreviewed apply and invalid settings never connect or expose errors',async()=>{
 let calls=0;for(const env of [{KITS_ADMIN_KEYWORD_OPERATIONS_ACTION:'apply'},{KITS_ADMIN_KEYWORD_OPERATIONS_ACTION:'PRIVATE postgres://secret'},{}]){
  const r=await runKeywordOperationsInstall({env,createPool:()=>{calls++;throw Error('PRIVATE postgres://secret');}});assert.equal(r.ok,false);assert.doesNotMatch(JSON.stringify(r),/PRIVATE|postgres:\/\//);
 }assert.equal(calls,0);
});
test('CLI default passes only read-only pool options and sanitizes returned metadata',async()=>{
 const env={KITS_AUTOBID_DATABASE_URL:'postgresql://installer:PRIVATE@127.0.0.1:5432/fixture',KITS_ADMIN_REQUEST_ORIGIN:'https://fixture.test',KITS_ADMIN_PUBLIC_ORIGIN:'https://fixture.test',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_fixtureexample',KITS_ADMIN_ACTOR_ID:'00000000-0000-4000-8000-000000000001',KITS_ADMIN_RUNTIME_OPERATION_ID:'00000000-0000-4000-8000-000000000002'};
 const manifest=keywordOperationsReviewManifest(await readKeywordOperationsSources());let options,ended=false;
 const r=await runKeywordOperationsInstall({env,createPool:x=>{options=x;return {end:async()=>{ended=true;}};},install:async x=>{assert.equal(x.apply,false);return {ok:true,phase:'preview',...manifest,upgradeFromSha256:'b'.repeat(64),checks:Object.fromEntries(keywordOperationsCheckIds.map(id=>[id,true])),secret:'PRIVATE'};}});
 assert.equal(r.ok,true);assert.equal(r.upgradeFromSha256,'b'.repeat(64));assert.equal(ended,true);assert.match(options.options,/default_transaction_read_only=on/);assert.doesNotMatch(JSON.stringify(r),/PRIVATE|postgresql/);
});
test('Windows wrapper sanitizer accepts only reviewed safe reports and drops arbitrary diagnostics',{skip:process.platform!=='win32'},async()=>{
 const wrapper=fileURLToPath(new URL('../../scripts/install-keyword-operations-windows.ps1',import.meta.url)).replaceAll("'","''");
 const good={ok:true,phase:'preview',sourceSha256:'a'.repeat(64),checks:Object.fromEntries(keywordOperationsCheckIds.map(x=>[x,true])),sources:keywordOperationsReviewManifest(await readKeywordOperationsSources()).sources,secret:'PRIVATE postgres://password',diagnostics:{stage:'PRIVATE'}};
 const data=Buffer.from(JSON.stringify(good)).toString('base64');
 const ps=`. '${wrapper}' -SettingsDirectory 'C:\\keyword-operations-fixture';$x=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))|ConvertFrom-Json;$a=ConvertTo-KitsnodeKeywordOperationsInstallReport -Value $x -ChildExitCode 0;$x.phase='PRIVATE postgres://secret';$b=ConvertTo-KitsnodeKeywordOperationsInstallReport -Value $x -ChildExitCode 0 -ApplyChanges;$x.phase='applied';$x.sources=@();$c=ConvertTo-KitsnodeKeywordOperationsInstallReport -Value $x -ChildExitCode 0 -ApplyChanges;@($a,$b,$c)|ConvertTo-Json -Depth 6 -Compress`;
 const r=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(ps,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true,timeout:20000});
 assert.equal(r.status,0,r.stderr);assert.doesNotMatch(r.stdout,/PRIVATE|postgres:\/\/|password/);const reports=JSON.parse(r.stdout);assert.equal(reports[0].ok,true);assert.equal(reports[0].sources.length,8);assert.equal(reports[1].phase,'keyword_operations_commit_pending');assert.equal(reports[2].ok,false);
});
