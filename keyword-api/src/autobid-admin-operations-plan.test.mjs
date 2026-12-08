import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAdminOperationsPlan, readAdminOperationsPlan } from '../../scripts/admin-operations-plan.mjs';
import { launchPaths, writeWindowsReleaseManifest } from '../../scripts/windows-release-manifest.mjs';

const features = ['performanceReportsEnabled', 'performanceHistoryEnabled', 'performanceCollectionEnabled', 'dailyBudgetEnabled', 'executionControlEnabled', 'rulePreparationEnabled', 'executionWorkerEnabled'];
function config() {
  const serverSettings = { port: 8790, publicOrigin: 'https://127.0.0.1:8790', requestOrigin: 'https://kitsnode-admin.local', projectRef: 'test-project', publishableKey: 'sb_publishable_1234567890', administratorId: '11111111-1111-4111-8111-111111111111', certificatePath: path.resolve('test-certificate.pem'), privateKeyPath: path.resolve('test-private.pem'), retentionEnabled: false };
  const clientSettings = { serverOrigin: serverSettings.publicOrigin, requestOrigin: serverSettings.requestOrigin, supabaseOrigin: 'https://test-project.supabase.co', trustedProjectRef: serverSettings.projectRef, publishableKey: serverSettings.publishableKey, trustedAdminActorId: serverSettings.administratorId, serverCertificatePath: serverSettings.certificatePath, serverCertificateSha256: 'a'.repeat(64) };
  return { serverSettings, clientSettings };
}

test('observed worker policy requires saved profiles and signed desktop publishing on both sides',()=>{
 const input=config();for(const name of features)input.serverSettings[name]=true;input.clientSettings.performanceCollectionEnabled=true;
 Object.assign(input.serverSettings,{workerEstimatePolicy:'observed_keyword_rank_pc_v1',workerDeviceBindingPolicy:'provider_echo',workerMaxRefreshTargets:5,advertisingProfilesEnabled:true,rankObservationsEnabled:true});
 Object.assign(input.clientSettings,{shoppingRankCollectorEnabled:true,rankObservationPublishingEnabled:true});
 assert.equal(createAdminOperationsPlan(input).ok,true);assert.equal(createAdminOperationsPlan(input).worker.estimatePolicy,'observed_keyword_rank_pc_v1');
 for(const [side,key] of [['serverSettings','advertisingProfilesEnabled'],['serverSettings','rankObservationsEnabled'],['clientSettings','shoppingRankCollectorEnabled'],['clientSettings','rankObservationPublishingEnabled']]){const changed=structuredClone(input);changed[side][key]=false;assert.equal(createAdminOperationsPlan(changed).ok,false);}
});

test('source selection cannot silently disagree between the desktop and rank source server',()=>{
 const input=config();assert.equal(createAdminOperationsPlan(input).ok,true);
 input.serverSettings.rankCollectorSource='chrome-existing-pc-v1';assert.equal(createAdminOperationsPlan(input).ok,false);
 input.clientSettings.rankCollectorSource='chrome-existing-pc-v1';assert.equal(createAdminOperationsPlan(input).ok,true);
 input.clientSettings.rankCollectorSource='automatic';assert.equal(createAdminOperationsPlan(input).ok,false);
 for(const [server,client] of [[null,null],[null,'desktop-isolated-pc-v1'],['desktop-isolated-pc-v1',null]]){
  const invalid=config();invalid.serverSettings.rankCollectorSource=server;invalid.clientSettings.rankCollectorSource=client;assert.equal(createAdminOperationsPlan(invalid).ok,false);
 }
});

test('program login aliases are validated without exposing the internal Auth email in a report',()=>{
 const value=config();value.clientSettings.administratorLogin={id:'kitsnode',email:'private-auth@example.invalid'};
 const result=createAdminOperationsPlan(value);assert.equal(result.ok,true);assert.ok(Object.values(result.features).every(x=>x===false));assert.doesNotMatch(JSON.stringify(result),/private-auth@example/);
 for(const mapping of [null,{},[],{id:'kitsnode',email:'invalid'},{id:'kitsnode',email:'private-auth@example.invalid',password:'forbidden'},{id:'kit s',email:'private-auth@example.invalid'}]){
  value.clientSettings.administratorLogin=mapping;assert.equal(createAdminOperationsPlan(value).ok,false);
 }
});
async function files(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kitsnode-ops-plan-'));
  t.after(async () => { assert.match(path.basename(root), /^kitsnode-ops-plan-/); await rm(root, { recursive: true, force: true }); });
  const value = config(), settingsDirectory = path.join(root, 'settings'); await mkdir(settingsDirectory);
  const save = async () => { await writeFile(path.join(settingsDirectory, 'admin-server.json'), JSON.stringify(value.serverSettings)); await writeFile(path.join(settingsDirectory, 'admin-client.json'), JSON.stringify(value.clientSettings)); };
  await save(); return { root, value, settingsDirectory, save };
}

test('default public configuration stays OFF and one-year metrics and delayed daily-budget policies remain explicit', () => {
  const result = createAdminOperationsPlan(config());
  assert.equal(result.phase, 'configured_only'); assert.equal(result.ok, true);
  assert.ok(Object.values(result.features).every(value => value === false));
  assert.equal(result.policies.performanceRetentionDays, 365); assert.equal(result.policies.metricsStorage, 'supabase_database');
  assert.equal(result.policies.budget.coverage, 'unverified'); assert.equal(result.policies.budget.mayBeDelayed, true);
  assert.equal(result.policies.budget.missingCostIsZero, false); assert.equal(result.policies.budget.nextDayRestart, 'explicit_administrator_review');
  assert.equal(result.worker.enabled, false); assert.ok(result.unverified.includes('administrator_registry_and_gate'));
  assert.equal(Object.hasOwn(result, 'ready'), false); assert.equal(result.requestsExternalServices, false);
});

test('worker enabled plans require the exact server feature chain, explicit model policy and reviewed capacity', () => {
  const input = config(); for (const key of features) input.serverSettings[key] = true;
  input.clientSettings.performanceCollectionEnabled = true;
  assert.equal(createAdminOperationsPlan(input).phase, 'blocked');
  input.serverSettings.workerEstimatePolicy = 'naver_average_position_bid_v1';
  let result = createAdminOperationsPlan(input);
  assert.equal(result.phase, 'requires_review'); assert.equal(result.worker.deviceBindingPolicy, 'provider_echo'); assert.equal(result.worker.maxRefreshTargets, 5);
  assert.equal(result.checks.local_execution_worker_disabled, 'review_required');
  input.serverSettings.workerDeviceBindingPolicy = 'reviewed_request_contract'; input.serverSettings.workerMaxRefreshTargets = 100;
  assert.equal(createAdminOperationsPlan(input).worker.maxRefreshTargets, 100);
  for (const invalid of [0, 101, 1.5, '5']) { input.serverSettings.workerMaxRefreshTargets = invalid; assert.equal(createAdminOperationsPlan(input).phase, 'blocked'); }
});

test('feature type and every dependency edge match the Windows launcher contract', () => {
  for (const key of features) {
    const input = config(); input.serverSettings[key] = 'true';
    assert.equal(createAdminOperationsPlan(input).checks.feature_flag_types, 'failed');
    input.serverSettings[key] = null; assert.equal(createAdminOperationsPlan(input).checks.feature_flag_types, 'failed');
  }
  for (let index = 1; index < features.length; index++) {
    const input = config(); input.serverSettings[features[index]] = true;
    assert.equal(createAdminOperationsPlan(input).checks.feature_dependencies, 'failed');
  }
  const input = config(); input.serverSettings.retentionEnabled = true;
  assert.equal(createAdminOperationsPlan(input).checks.separate_maintenance_disabled, 'failed');
});

test('cross-project, administrator, key, endpoint and foreground mismatches block without returning raw values', () => {
  for (const [field, value, check] of [['trustedProjectRef', 'another-project', 'project_binding'], ['trustedAdminActorId', '22222222-2222-4222-8222-222222222222', 'administrator_binding'], ['publishableKey', 'sb_publishable_ABCDEFGHIJKL', 'publishable_key_binding'], ['serverOrigin', 'https://localhost:8790', 'loopback_origin_binding'], ['performanceCollectionEnabled', true, 'foreground_collection_binding']]) {
    const input = config(); input.clientSettings[field] = value;
    const result = createAdminOperationsPlan(input); assert.equal(result.checks[check], 'failed'); assert.equal(result.phase, 'blocked');
    const output = JSON.stringify(result); if (typeof value === 'string') assert.ok(!output.includes(value)); assert.ok(!output.includes(input.serverSettings.administratorId));
  }
});

test('unrecognized API or secret-like public fields block and never appear in report values or field names', () => {
  const input = config(); input.serverSettings.futureApiToken = 'PRIVATE-DO-NOT-RETURN'; input.clientSettings.extraApiKey = 'PRIVATE-OTHER';
  const output = JSON.stringify(createAdminOperationsPlan(input));
  assert.match(output, /blocked/); assert.doesNotMatch(output, /PRIVATE|futureApiToken|extraApiKey|sb_publishable_1234567890|11111111-1111/);
});

test('reports read only two bounded public JSON files and never inspect DPAPI or private-key content', async t => {
  const f = await files(t);
  await writeFile(path.join(f.settingsDirectory, 'server-secrets.clixml'), 'PRIVATE-VAULT');
  const before = await readdir(f.settingsDirectory), inputBytes = await readFile(path.join(f.settingsDirectory, 'admin-server.json'));
  const result = await readAdminOperationsPlan(f);
  assert.equal(result.phase, 'configured_only'); assert.equal(result.release.status, 'unverified');
  assert.deepEqual(await readdir(f.settingsDirectory), before); assert.deepEqual(await readFile(path.join(f.settingsDirectory, 'admin-server.json')), inputBytes);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE-VAULT|test-project|sb_publishable_|private.pem|certificate.pem/);
});

test('oversized, missing, malformed and linked public settings fail closed with no exception text leakage', async t => {
  const f = await files(t), serverFile = path.join(f.settingsDirectory, 'admin-server.json');
  for (const value of ['x'.repeat(32769), '{PRIVATE-broken', 'null', '[]']) { await writeFile(serverFile, value); assert.equal((await readAdminOperationsPlan(f)).checks.settings_files, 'failed'); }
  await f.save();
  const alias = path.join(f.root, 'settings-alias'); await symlink(f.settingsDirectory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await readAdminOperationsPlan({ settingsDirectory: alias })).phase, 'blocked');
  assert.equal((await readAdminOperationsPlan({ settingsDirectory: path.join(f.root, 'missing') })).phase, 'blocked');
});

test('optional release evidence verifies the full file inventory and never changes the external-service unverified checks', async t => {
  const f = await files(t), releaseRoot = path.join(f.root, 'release');
  for (const relative of Object.values(launchPaths)) { const file = path.join(releaseRoot, relative); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, relative); }
  const manifest = await writeWindowsReleaseManifest(releaseRoot);
  const options = { ...f, releaseRoot, expectedSha256: manifest.aggregateSha256 }, result = await readAdminOperationsPlan(options);
  assert.equal(result.release.status, 'verified'); assert.equal(result.release.reviewedDigestProvided, true); assert.equal(result.phase, 'configured_only');
  assert.ok(result.unverified.includes('database_schema_and_receipts')); assert.ok(result.unverified.includes('naver_permission_and_api_responses'));
  await writeFile(path.join(releaseRoot, launchPaths.node), 'tampered');
  assert.equal((await readAdminOperationsPlan(options)).release.status, 'failed'); assert.equal((await readAdminOperationsPlan(options)).phase, 'blocked');
});
