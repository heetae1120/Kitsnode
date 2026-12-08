import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {runMaintenanceRule} from '../../scripts/maintenance-rule-runner.mjs';

async function fixture(t){
 const dir=await mkdtemp(path.join(os.tmpdir(),'kits-maintenance-runner-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const admin=randomUUID(),connection=randomUUID(),group=randomUUID(),legacy={id:randomUUID(),connection_id:connection,group_id:'grp-legacy',product_id:'nad-legacy',campaign_id:'cmp-one',customer_id:'111',rule_version:1,control_version:4,running:true,connection_generation:group,delegation_generation:group,min_bid:50,max_bid:1000,max_change:100,confirmed_bid:50,daily_budget_won:10000,single_writer_agreement:true,windows:[{day:4,startMinute:1080,endMinute:1380,pcRank:1,mobileRank:1,maxBid:1000}]},observed={...legacy,id:randomUUID(),group_id:'grp-profile',product_id:'nad-profile',control_version:2};
 const snapshot={schemaVersion:1,rules:[legacy,observed],approvals:[],permissions:[],selectedProfiles:[{id:randomUUID(),connection_id:connection,group_id:observed.group_id}],maintenanceChanges:[]},file=path.join(dir,'snapshot.json');await writeFile(file,JSON.stringify(snapshot));
 const calls=[];const manager={manageRuleMaintenance:async input=>{calls.push(input);const original=snapshot.rules.find(r=>r.id===input.ruleId),rule={...original,...(input.action==='restore'?{running:false,control_version:original.control_version+1}:{})};if(!input.apply)return {ok:true,phase:'preview',snapshot:{rule},reviewDigest:'b'.repeat(64),reviewedAtMs:100};assert.equal(input.reviewDigest,'b'.repeat(64));assert.equal(input.reviewedAtMs,100);return {ok:true,phase:'applied',running:input.action==='restore',controlVersion:rule.control_version+1};}};
 const base={pool:{connect(){}},trustedAdminActorId:admin,snapshotPath:file,expectedReleaseSha256:'a'.repeat(64),readInstalledRelease:async()=>({aggregateSha256:'a'.repeat(64),releaseRoot:dir}),loadManager:async()=>manager};
 return {dir,file,legacy,observed,snapshot,calls,base,manager};
}
test('default previews preserve local file and two independent pause applies use exact current review',async t=>{
 const f=await fixture(t),before=await readFile(f.file,'utf8');let r=await runMaintenanceRule({...f.base,ruleId:f.legacy.id});assert.equal(r.phase,'preview');assert.equal(f.calls.length,1);assert.equal(f.calls[0].apply,undefined);assert.equal(await readFile(f.file,'utf8'),before);
 for(const rule of [f.legacy,f.observed]){r=await runMaintenanceRule({...f.base,ruleId:rule.id,apply:true});assert.equal(r.phase,'applied');assert.equal(r.running,false);assert.equal(r.controlVersion,rule.control_version+1);}
 const saved=JSON.parse(await readFile(f.file,'utf8'));assert.deepEqual(saved.rules,f.snapshot.rules);assert.equal(saved.maintenanceChanges.length,2);
});
test('saved-profile restore is refused before loading a core, while legacy restore uses injected strict checker',async t=>{
 const f=await fixture(t);let loaded=0;let result=await runMaintenanceRule({...f.base,ruleId:f.observed.id,action:'restore',apply:true,loadManager:async()=>{loaded++;throw Error();}});assert.equal(result.code,'profile_restore_requires_authenticated_ui');assert.equal(loaded,0);assert.equal(f.calls.length,0);
 const verifier=async()=>false;result=await runMaintenanceRule({...f.base,ruleId:f.legacy.id,action:'restore',createRestoreChecker:()=>({verify:verifier,status:()=>({readyForRestore:false})})});assert.equal(f.calls[0].verifyRestoreReadiness,verifier);assert.equal(result.phase,'preview');
});
test('scope, installed release, stale current version and local audit ambiguity all stop automatic continuation',async t=>{
 const f=await fixture(t);assert.equal((await runMaintenanceRule({...f.base,ruleId:randomUUID()})).code,'snapshot_rule_not_original_running');assert.equal((await runMaintenanceRule({...f.base,ruleId:f.legacy.id,readInstalledRelease:async()=>({aggregateSha256:'c'.repeat(64)})})).code,'installed_release_changed');
 assert.equal((await runMaintenanceRule({...f.base,ruleId:f.legacy.id,loadManager:async()=>({manageRuleMaintenance:async()=>({ok:true,phase:'preview',snapshot:{rule:{...f.legacy,control_version:99}}})})})).code,'original_rule_changed');
 const original=f.manager.manageRuleMaintenance;f.manager.manageRuleMaintenance=async input=>{const r=await original(input);if(input.apply){const altered={...f.snapshot,rules:[{...f.legacy,max_bid:2000},f.observed]};await writeFile(f.file,JSON.stringify(altered));}return r;};const r=await runMaintenanceRule({...f.base,ruleId:f.legacy.id,apply:true});assert.equal(r.phase,'applied_local_audit_unconfirmed');assert.equal(r.code,'do_not_repeat_check_durable_db_audit');assert.equal(r.running,false);
});
test('Windows wrapper rejects profile restore before accessing an absent protected vault',{skip:process.platform!=='win32'},async t=>{
 const f=await fixture(t),exe=process.env.KITS_PWSH_PATH??path.join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe');const r=spawnSync(exe,['-NoProfile','-NonInteractive','-File',path.resolve('scripts/manage-maintenance-rule-windows.ps1'),'-RuleId',f.observed.id,'-ExpectedReleaseSha256','a'.repeat(64),'-SnapshotPath',f.file,'-Action','restore','-SettingsDirectory',path.join(f.dir,'absent-private-vault')],{encoding:'utf8',windowsHide:true});assert.notEqual(r.status,0);assert.match(r.stderr,/profile_restore_requires_authenticated_ui/);assert.doesNotMatch(r.stderr,/server-secrets/);
});
