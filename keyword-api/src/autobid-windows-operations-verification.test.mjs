import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {verifyWindowsOperations} from '../../scripts/verify-windows-operations.mjs';
const sha='a'.repeat(64),other='b'.repeat(64),options={installRoot:path.resolve('fixture-install'),settingsDirectory:path.resolve('fixture-settings'),expectedSha256:sha};
function dependencies(){return {readInstallation:async()=>({aggregateSha256:sha,releaseRoot:path.resolve('fixture-release')}),readSettings:async()=>({ok:true,phase:'configured_only',release:{status:'verified'},features:Object.fromEntries(Array.from({length:7},(_,i)=>[String(i),false]))}),readAutostart:async()=>({ok:true,phase:'verified',enabled:false,releaseSha256:sha,manifestSha256:other}),inspectHost:async()=>({idle:true,reasons:[]})};}
test('verified disabled installation never claims DB, real login or reboot verification',async()=>{const result=await verifyWindowsOperations(options,dependencies());assert.equal(result.ok,true);assert.equal(result.startsProgram,false);assert.equal(result.phase,'verified_disabled_installation');assert.ok(result.unverified.includes('actual_windows_reboot_and_logon'));assert.ok(result.unverified.includes('database_gate_and_administrator'));});
test('an absent task, an enabled task or a task for another release cannot pass installation verification',async()=>{for(const change of [{phase:'preview'},{enabled:true},{releaseSha256:other}]){const d=dependencies(),read=d.readAutostart;d.readAutostart=async()=>({...await read(),...change});assert.equal((await verifyWindowsOperations(options,d)).ok,false);}});
test('worker activation, a busy host, an unreviewed version and concurrent pointer switching are rejected',async()=>{let d=dependencies();d.readSettings=async()=>({ok:true,phase:'requires_review',features:{executionWorkerEnabled:true},release:{status:'verified'}});assert.equal((await verifyWindowsOperations(options,d)).ok,false);d=dependencies();d.inspectHost=async()=>({idle:false,reasons:['program_running']});assert.equal((await verifyWindowsOperations(options,d)).ok,false);d=dependencies();assert.equal((await verifyWindowsOperations({...options,expectedSha256:other},d)).ok,false);d=dependencies();let calls=0;d.readInstallation=async()=>({aggregateSha256:++calls===1?sha:other,releaseRoot:path.resolve('fixture-release')});assert.equal((await verifyWindowsOperations(options,d)).ok,false);});
test('missing review and inspection errors remain bounded and do not expose raw secret errors',async()=>{assert.equal((await verifyWindowsOperations({},{})).ok,false);const d=dependencies();d.readSettings=async()=>{throw Error('PRIVATE postgresql://credential');};const result=await verifyWindowsOperations(options,d);assert.equal(result.ok,false);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|postgresql/);});

const reportFlags={performanceReportsEnabled:true,performanceHistoryEnabled:true,performanceCollectionEnabled:false,dailyBudgetEnabled:false,executionControlEnabled:false,rulePreparationEnabled:false,executionWorkerEnabled:false};
test('read-only reports profile is explicit and accepts exactly reports and history while retaining all six checks',async()=>{
 const d=dependencies();d.readSettings=async()=>({ok:true,phase:'requires_review',release:{status:'verified'},features:reportFlags});
 const report=await verifyWindowsOperations({...options,featureProfile:'reports'},d);
 assert.equal(report.ok,true);assert.equal(report.expectedFeatureProfile,'reports');assert.equal(report.checks.local_read_only_reports,'passed');assert.equal(Object.keys(report.checks).length,6);assert.equal('local_features_off' in report.checks,false);assert.equal(report.changesSettings,false);assert.equal(report.changesDatabase,false);
 assert.equal((await verifyWindowsOperations(options,d)).ok,false);
 assert.equal((await verifyWindowsOperations({...options,featureProfile:'reports'},dependencies())).ok,false);
});

test('reports verification rejects execution, collection, missing, unknown and non-boolean feature flags',async()=>{
 for(const changes of [{performanceReportsEnabled:false},{performanceHistoryEnabled:false},{performanceCollectionEnabled:true},{dailyBudgetEnabled:true},{executionControlEnabled:true},{rulePreparationEnabled:true},{executionWorkerEnabled:true},{performanceHistoryEnabled:'true'},{extra:true}]){
  const d=dependencies();d.readSettings=async()=>({ok:true,phase:'requires_review',release:{status:'verified'},features:{...reportFlags,...changes}});
  assert.equal((await verifyWindowsOperations({...options,featureProfile:'reports'},d)).checks.local_read_only_reports,'failed');
 }
 const d=dependencies();d.readSettings=async()=>({ok:true,phase:'requires_review',release:{status:'verified'},features:{...reportFlags,executionWorkerEnabled:undefined}});
 assert.equal((await verifyWindowsOperations({...options,featureProfile:'reports'},d)).ok,false);
 let calls=0;assert.equal((await verifyWindowsOperations({...options,featureProfile:'worker'},{readInstallation:async()=>{calls++;}})).ok,false);assert.equal(calls,0);
});
