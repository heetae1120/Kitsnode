import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {installPerformanceHistory,runPerformanceHistoryInstall,performanceHistorySource} from '../../scripts/install-performance-history.mjs';
const actor='11111111-1111-4111-8111-111111111111',operation='22222222-2222-4222-8222-222222222222';
const manifest=Array.from({length:6},(_,i)=>({source:`source-${i}`,sha256:String(i).repeat(64)})),sql='SELECT /* synthetic addon source */ 1',sourceSha256=createHash('sha256').update(sql).digest('hex');
const material={schema:'reviewed'},schemaSha256=createHash('sha256').update(JSON.stringify(material)).digest('hex');
function fixture({installed=false,changedSchema=false,changedSource=false,gate=false,ready=false,role=true,changedHealth=false,failSource=false,commitFail=false}={}){
 const log=[];let marker=installed,objects=installed,receipt=installed?{source:performanceHistorySource,source_sha256:changedSource?'a'.repeat(64):sourceSha256,schema_sha256:schemaSha256}:null,healthReads=0;
 const client={async query(text,args){log.push({sql:text,args});if(text===sql&&failSource||text==='COMMIT'&&commitFail)throw Error('PRIVATE credential');
  if(text.includes('history-addon:registry'))return {rows:[{singleton:true,ready,version:'0'}]};
  if(text.includes('history-addon:subjects'))return {rows:[{subject_id:actor}]};
  if(text.includes('history-addon:health'))return {rows:[{ok:!changedHealth||++healthReads===1}]};
  if(text.includes('history-addon:profile'))return {rows:[{singleton:true,profile:'standalone_v1',source_manifest:Object.fromEntries(manifest.map(x=>[x.source,x.sha256]))}]};
  if(text.includes('history-addon:gate'))return {rows:[{singleton:true,enabled:gate}]};
  if(text.includes('history-addon:roles'))return {rows:[{ok:role}]};
  if(text.includes('history-addon:presence'))return {rows:[{marker,objects}]};
  if(text.includes('history-addon:receipt'))return {rows:receipt?[receipt]:[]};
  if(text.includes('history-addon:shape'))return {rows:[{ok:true}]};
  if(text.includes('history-addon:catalog'))return {rows:[{material:changedSchema?{schema:'changed'}:material}]};
  if(text===sql)objects=true;
  if(text.startsWith('CREATE TABLE kitsnode_member_private.addon_installations'))marker=true;
  if(text.startsWith('INSERT INTO kitsnode_member_private.addon_installations'))receipt={source:args[0],source_sha256:args[1],schema_sha256:args[2]};
  return {rows:[]};
 },release(error){log.push({release:true,error:!!error});}};
 return {pool:{connect:async()=>client},log};
}
const input=f=>({pool:f.pool,trustedAdminActorId:actor,runtimeOperationId:operation,loadManifest:async()=>manifest,loadSource:async()=>({source:performanceHistorySource,sql})});

test('history add-on preview is read-only and leaves baseline, registry and gate untouched',async()=>{
 const f=fixture(),result=await installPerformanceHistory(input(f));assert.equal(result.phase,'preview');assert.equal(result.ok,true);assert.equal(result.sourceSha256,sourceSha256);assert.equal(f.log[0].sql,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(f.log.at(-2).sql,'ROLLBACK');assert.equal(f.log.some(x=>/^(CREATE|UPDATE|INSERT|COMMIT|LOCK TABLE)/.test(x.sql??'')),false);assert.equal(JSON.stringify(result).includes(actor),false);
});

test('only reviewed source applies once and writes its separate catalog receipt atomically',async()=>{
 const f=fixture(),result=await installPerformanceHistory({...input(f),apply:true,expectedSourceSha256:sourceSha256});assert.equal(result.phase,'applied',JSON.stringify(result));assert.equal(f.log.filter(x=>x.sql===sql).length,1);assert.equal(f.log.at(-2).sql,'COMMIT');assert.equal(f.log.some(x=>/^UPDATE/.test(x.sql??'')),false);assert.equal(f.log.some(x=>x.sql?.includes('pg_advisory_xact_lock')),true);assert.equal(f.log.some(x=>x.sql?.includes('FOR UPDATE')),true);
 const receipt=f.log.find(x=>x.sql?.startsWith('INSERT INTO kitsnode_member_private.addon_installations'));assert.deepEqual(receipt.args,[performanceHistorySource,sourceSha256,schemaSha256]);
 const changed=fixture();assert.equal((await installPerformanceHistory({...input(changed),apply:true,expectedSourceSha256:'b'.repeat(64)})).code,'performance_history_review_mismatch');assert.equal(changed.log.length,0);
});

test('an exact installed receipt verifies read-only while changed source or schema refuses overwrite',async()=>{
 const f=fixture({installed:true});assert.equal((await installPerformanceHistory({...input(f),apply:true,expectedSourceSha256:sourceSha256})).phase,'verified');assert.equal(f.log.filter(x=>x.sql?.startsWith('BEGIN')).length,1);assert.equal(f.log.some(x=>x.sql===sql),false);
 for(const mode of [{changedSchema:true},{changedSource:true}]){const bad=fixture({installed:true,...mode});assert.equal((await installPerformanceHistory({...input(bad),apply:true,expectedSourceSha256:sourceSha256})).phase,'blocked');assert.equal(bad.log.some(x=>x.sql===sql),false);}
});

test('active authority, enabled gate, unsafe role or a ban after preview prevent DDL',async()=>{
 for(const mode of [{ready:true},{gate:true},{role:false},{changedHealth:true}]){const f=fixture(mode),value=await installPerformanceHistory({...input(f),apply:true,expectedSourceSha256:sourceSha256});assert.equal(value.phase,'blocked');assert.equal(f.log.some(x=>x.sql===sql),false);assert.equal(f.log.at(-2).sql,'ROLLBACK');}
});

test('source failure rolls back and unknown COMMIT stays pending without guessed rollback',async()=>{
 const failed=fixture({failSource:true}),result=await installPerformanceHistory({...input(failed),apply:true,expectedSourceSha256:sourceSha256});assert.equal(result.phase,'failed');assert.equal(failed.log.at(-2).sql,'ROLLBACK');assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
 const unknown=fixture({commitFail:true}),pending=await installPerformanceHistory({...input(unknown),apply:true,expectedSourceSha256:sourceSha256});assert.equal(pending.phase,'install_commit_pending');assert.equal(unknown.log.at(-2).sql,'COMMIT');assert.equal(unknown.log.at(-1).error,true);
});

test('runner needs explicit opt-in and project binding and never prints unknown errors',async()=>{
 let pools=0;assert.equal((await runPerformanceHistoryInstall({env:{},createPool:()=>{pools++;}})).phase,'disabled');assert.equal(pools,0);
 const env={KITS_ADMIN_HISTORY_INSTALL:'reviewed_addon',KITS_ADMIN_HISTORY_ACTION:'apply',KITS_AUTOBID_DATABASE_URL:'postgresql://fixture:PRIVATE@127.0.0.1/postgres',KITS_ADMIN_REQUEST_ORIGIN:'https://kitsnode-admin.local',KITS_ADMIN_PUBLIC_ORIGIN:'https://127.0.0.1:8790',KITS_ADMIN_SUPABASE_REF:'example',KITS_ADMIN_PUBLISHABLE_KEY:'sb_publishable_abcdefghij',KITS_ADMIN_ACTOR_ID:actor,KITS_ADMIN_RUNTIME_OPERATION_ID:operation};
 assert.equal((await runPerformanceHistoryInstall({env,createPool:()=>{pools++;}})).ok,false);assert.equal(pools,0);
 const wrongProject={...env,KITS_ADMIN_HISTORY_SOURCE_SHA256:sourceSha256,KITS_AUTOBID_DATABASE_URL:'postgresql://postgres:PRIVATE@db.unrelated.supabase.co/postgres'};assert.equal((await runPerformanceHistoryInstall({env:wrongProject,createPool:()=>{pools++;}})).ok,false);assert.equal(pools,0);
 const pending=await runPerformanceHistoryInstall({env:{...env,KITS_ADMIN_HISTORY_SOURCE_SHA256:sourceSha256},createPool:()=>({end:async()=>{}}),install:async()=>{throw Error('PRIVATE commit?')}});assert.equal(pending.phase,'install_commit_pending');assert.equal(JSON.stringify(pending).includes('PRIVATE'),false);
});
