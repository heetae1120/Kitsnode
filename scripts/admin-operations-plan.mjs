import { lstat, realpath, open } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyWindowsRelease } from './windows-release-manifest.mjs';

const featureNames = Object.freeze(['performanceReportsEnabled', 'performanceHistoryEnabled', 'performanceCollectionEnabled', 'dailyBudgetEnabled', 'executionControlEnabled', 'rulePreparationEnabled', 'executionWorkerEnabled']);
const operationNames=['groupAdvertisingEnabled','groupAdvertisingWriteEnabled','advertisingProfilesEnabled','campaignBudgetEnabled','campaignBudgetWriteEnabled','crossExclusionsEnabled','crossExclusionsWriteEnabled','rankObservationsEnabled'];
const clientOperationNames=['shoppingRankCollectorEnabled','rankObservationPublishingEnabled'];
const clientFields = Object.freeze(['serverOrigin', 'requestOrigin', 'supabaseOrigin', 'trustedProjectRef', 'publishableKey', 'trustedAdminActorId', 'serverCertificatePath', 'serverCertificateSha256', 'performanceCollectionEnabled','administratorLogin','rankCollectorSource',...clientOperationNames]);
const serverFields = Object.freeze(['port', 'publicOrigin', 'requestOrigin', 'projectRef', 'publishableKey', 'administratorId', 'certificatePath', 'privateKeyPath', 'databaseCertificatePath', 'databaseCertificateSha256', 'retentionEnabled', ...featureNames,...operationNames, 'workerEstimatePolicy', 'workerDeviceBindingPolicy', 'workerMaxRefreshTargets','rankCollectorSource']);
const checkIds = Object.freeze(['settings_files', 'public_settings_schema', 'project_binding', 'administrator_binding', 'publishable_key_binding', 'loopback_origin_binding', 'tls_configuration_binding', 'database_ca_configuration', 'feature_flag_types', 'feature_dependencies', 'foreground_collection_binding', 'separate_maintenance_disabled', 'worker_policy', 'local_execution_worker_disabled']);
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const has = (value, key) => Object.hasOwn(value, key);
const validLogin=value=>object(value)&&Object.keys(value).sort().join(',')==='email,id'&&typeof value.id==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(value.id)&&typeof value.email==='string'&&value.email.length<=254&&/^\S+@\S+\.\S+$/.test(value.email);
const absolute = value => typeof value === 'string' && path.isAbsolute(value);
const origin = value => { try { const url = new URL(value); return typeof value === 'string' && url.protocol === 'https:' && url.origin === value && !url.username && !url.password; } catch { return false; } };

function policies() {
  return {
    performanceRetentionDays: 365,
    metricsStorage: 'supabase_database',
    collectionRequiresForegroundClient: true,
    expiryDeletionRequiresVerifiedDatabaseSchedule: true,
    budget: { timezone: 'Asia/Seoul', currency: 'KRW', vatIncluded: true, ruleDailyBudgetRequired: true, basis: 'reported_cumulative', coverage: 'unverified', mayBeDelayed: true, stopCondition: 'reported_spend_greater_than_or_equal_to_budget', missingCostIsZero: false, nextDayRestart: 'explicit_administrator_review' },
    execution: { slotMinutes: 10, defaultMaxRefreshTargets: 5, everyTargetTenMinuteGuarantee: false, uncertainResultAutomaticRetry: false },
  };
}

/** Pure report. Never grants approval or constructs any service, pool or timer. */
export function createAdminOperationsPlan({ serverSettings, clientSettings, filesVerified = true } = {}) {
  const checks = Object.fromEntries(checkIds.map(id => [id, 'unverified']));
  checks.settings_files = filesVerified ? 'passed' : 'failed';
  const features = Object.fromEntries(featureNames.map(name => [name, object(serverSettings) && has(serverSettings, name) ? typeof serverSettings[name] === 'boolean' ? serverSettings[name] : null : false]));
  let worker = { enabled: features.executionWorkerEnabled, estimatePolicy: 'not_selected', deviceBindingPolicy: 'not_selected', maxRefreshTargets: null };
  if (object(serverSettings) && object(clientSettings) && filesVerified) {
    const server = serverSettings, client = clientSettings;
    const set = (id, passed) => { checks[id] = passed ? 'passed' : 'failed'; };
    set('public_settings_schema', Object.keys(server).every(key => serverFields.includes(key)) && Object.keys(client).every(key => clientFields.includes(key)) &&
      ['port', 'publicOrigin', 'requestOrigin', 'projectRef', 'publishableKey', 'administratorId', 'certificatePath', 'privateKeyPath'].every(key => has(server, key)) &&
      ['serverOrigin', 'requestOrigin', 'supabaseOrigin', 'trustedProjectRef', 'publishableKey', 'trustedAdminActorId', 'serverCertificatePath', 'serverCertificateSha256'].every(key => has(client, key))&&(!has(client,'administratorLogin')||validLogin(client.administratorLogin)));
    set('project_binding', typeof server.projectRef === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(server.projectRef) && server.projectRef === client.trustedProjectRef && client.supabaseOrigin === `https://${server.projectRef}.supabase.co`);
    set('administrator_binding', uuid(server.administratorId) && uuid(client.trustedAdminActorId) && server.administratorId.toLowerCase() === client.trustedAdminActorId.toLowerCase());
    set('publishable_key_binding', typeof server.publishableKey === 'string' && /^sb_publishable_[A-Za-z0-9_-]{10,200}$/.test(server.publishableKey) && server.publishableKey === client.publishableKey);
    let loopback = false;
    if (origin(server.publicOrigin) && origin(server.requestOrigin) && origin(client.serverOrigin) && origin(client.requestOrigin)) {
      const url = new URL(server.publicOrigin);
      loopback = ['localhost', '127.0.0.1'].includes(url.hostname) && Number.isInteger(server.port) && server.port >= 1 && server.port <= 65535 && Number(url.port || 443) === server.port && server.publicOrigin === client.serverOrigin && server.requestOrigin === client.requestOrigin;
    }
    set('loopback_origin_binding', loopback);
    set('tls_configuration_binding', absolute(server.certificatePath) && absolute(server.privateKeyPath) && absolute(client.serverCertificatePath) && server.certificatePath === client.serverCertificatePath && hash(client.serverCertificateSha256));
    const hasCaPath = server.databaseCertificatePath !== undefined && server.databaseCertificatePath !== null;
    const hasCaHash = server.databaseCertificateSha256 !== undefined && server.databaseCertificateSha256 !== null;
    set('database_ca_configuration', hasCaPath === hasCaHash && (!hasCaPath || absolute(server.databaseCertificatePath) && hash(server.databaseCertificateSha256)));
    set('feature_flag_types',operationNames.every(name=>!has(server,name)||typeof server[name]==='boolean')&&clientOperationNames.every(name=>!has(client,name)||typeof client[name]==='boolean')&&featureNames.every(name => !has(server, name) || typeof server[name] === 'boolean') && (!has(client, 'performanceCollectionEnabled') || typeof client.performanceCollectionEnabled === 'boolean') && (!has(server, 'retentionEnabled') || typeof server.retentionEnabled === 'boolean'));
    // Same dependency order as Set-KitsnodePerformanceEnvironment. No flag is enabled here.
    set('feature_dependencies',(!server.groupAdvertisingWriteEnabled||server.groupAdvertisingEnabled===true)&&(!server.campaignBudgetWriteEnabled||server.campaignBudgetEnabled===true)&&(!server.crossExclusionsWriteEnabled||server.crossExclusionsEnabled===true)&&(!(server.crossExclusionsEnabled||server.rankObservationsEnabled)||server.advertisingProfilesEnabled===true)&&(!client.rankObservationPublishingEnabled||client.shoppingRankCollectorEnabled===true&&server.rankObservationsEnabled===true)&&(!features.performanceHistoryEnabled || features.performanceReportsEnabled === true) &&
      (!features.performanceCollectionEnabled || features.performanceHistoryEnabled === true) &&
      (!features.dailyBudgetEnabled || features.performanceCollectionEnabled === true) &&
      (!features.executionControlEnabled || features.dailyBudgetEnabled === true) &&
      (!features.rulePreparationEnabled || features.executionControlEnabled === true) &&
      (!features.executionWorkerEnabled || features.rulePreparationEnabled === true));
    const serverRankSource=has(server,'rankCollectorSource')?server.rankCollectorSource:'desktop-isolated-pc-v1',clientRankSource=has(client,'rankCollectorSource')?client.rankCollectorSource:'desktop-isolated-pc-v1';
    set('foreground_collection_binding', (client.performanceCollectionEnabled === true) === (features.performanceCollectionEnabled === true)&&['desktop-isolated-pc-v1','chrome-existing-pc-v1'].includes(serverRankSource)&&serverRankSource===clientRankSource);
    set('separate_maintenance_disabled', server.retentionEnabled !== true);
    const binding = server.workerDeviceBindingPolicy === undefined || server.workerDeviceBindingPolicy === null ? 'provider_echo' : server.workerDeviceBindingPolicy;
    const capacity = server.workerMaxRefreshTargets === undefined || server.workerMaxRefreshTargets === null ? 5 : server.workerMaxRefreshTargets;
    const observedPolicy=server.workerEstimatePolicy==='observed_keyword_rank_pc_v1';
    const workerPolicyValid = (server.workerEstimatePolicy === 'naver_average_position_bid_v1'||observedPolicy&&server.advertisingProfilesEnabled===true&&server.rankObservationsEnabled===true&&client.shoppingRankCollectorEnabled===true&&client.rankObservationPublishingEnabled===true) && ['provider_echo', 'reviewed_request_contract'].includes(binding) && Number.isInteger(capacity) && capacity >= 1 && capacity <= 100;
    set('worker_policy', features.executionWorkerEnabled !== true || workerPolicyValid);
    if (features.executionWorkerEnabled === true && workerPolicyValid) worker = { enabled: true, estimatePolicy: server.workerEstimatePolicy, deviceBindingPolicy: binding, maxRefreshTargets: capacity };
    checks.local_execution_worker_disabled = features.executionWorkerEnabled === true ? 'review_required' : features.executionWorkerEnabled === false ? 'passed' : 'failed';
  } else checks.public_settings_schema = 'failed';
  const blocked = Object.values(checks).some(status => status === 'failed');
  return {
    schemaVersion: 1, ok: !blocked, phase: blocked ? 'blocked' : Object.values(features).some(value => value === true) ? 'requires_review' : 'configured_only',
    readOnly: true, startsProgram: false, changesSettings: false, requestsExternalServices: false,
    checks, features, worker,...(object(serverSettings)&&operationNames.some(k=>has(serverSettings,k))?{keywordOperations:Object.fromEntries([...operationNames.map(k=>[k,serverSettings[k]===true]),...clientOperationNames.map(k=>[k,clientSettings?.[k]===true])])}:{}), policies: policies(),
    release: { status: 'unverified', reviewedDigestProvided: false },
    unverified: ['database_schema_and_receipts', 'administrator_registry_and_gate', 'database_role_and_vault_binding', 'expiry_deletion_schedule', 'tls_certificate_bytes_and_validity', 'active_process_configuration', 'auth_login_and_session', 'naver_permission_and_api_responses', 'approved_rules_and_current_day_cost', 'uncertain_request_settlement'],
  };
}

async function boundedPublicJson(filename, limit) {
  let cursor = path.resolve(filename);
  while (true) {
    const info = await lstat(cursor);
    if (info.isSymbolicLink() || path.resolve(await realpath(cursor)).toLowerCase() !== cursor.toLowerCase()) throw Error('invalid_public_settings_path');
    if (cursor === path.resolve(filename) ? !info.isFile() || info.size < 2 || info.size > limit : !info.isDirectory()) throw Error('invalid_public_settings_file');
    const parent = path.dirname(cursor); if (parent === cursor) break; cursor = parent;
  }
  const file = await open(filename, 'r');
  try {
    const info = await file.stat(); if (!info.isFile() || info.size < 2 || info.size > limit) throw Error('invalid_public_settings_file');
    const buffer = Buffer.alloc(limit + 1); let count = 0;
    while (count < buffer.length) { const read = await file.read(buffer, count, buffer.length - count, count); if (!read.bytesRead) break; count += read.bytesRead; }
    if (count > limit) throw Error('invalid_public_settings_file');
    const parsed = JSON.parse(buffer.subarray(0, count).toString('utf8'));
    if (!object(parsed)) throw Error('invalid_public_settings_file');
    return parsed;
  } finally { await file.close(); }
}

export async function readAdminOperationsPlan({ settingsDirectory, releaseRoot, expectedSha256 } = {}) {
  const directory = settingsDirectory || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'KitsnodeAdmin') : null);
  let serverSettings, clientSettings, filesVerified = false;
  try {
    if (!absolute(directory)) throw Error('invalid_public_settings_path');
    try { await lstat(path.join(directory, '.operations-change.json')); throw Error('settings_change_unconfirmed'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    serverSettings = await boundedPublicJson(path.join(directory, 'admin-server.json'), 32768);
    clientSettings = await boundedPublicJson(path.join(directory, 'admin-client.json'), 8192);
    try { await lstat(path.join(directory, '.operations-change.json')); throw Error('settings_change_unconfirmed'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    filesVerified = true;
  } catch { /* Never return file contents, exception text, paths or unknown fields. */ }
  const result = createAdminOperationsPlan({ serverSettings, clientSettings, filesVerified });
  if (releaseRoot !== undefined || expectedSha256 !== undefined) {
    try {
      if (!absolute(releaseRoot) || expectedSha256 !== undefined && (typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSha256))) throw Error('invalid_release');
      const manifest = await verifyWindowsRelease(releaseRoot, { expectedSha256 });
      result.release = { status: 'verified', aggregateSha256: manifest.aggregateSha256, reviewedDigestProvided: expectedSha256 !== undefined };
    } catch { result.release = { status: 'failed', reviewedDigestProvided: expectedSha256 !== undefined }; result.ok = false; result.phase = 'blocked'; }
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), values = {}, allowed = ['--settings-directory', '--release', '--sha256'];
    for (let index = 0; index < args.length; index += 2) {
      if (!allowed.includes(args[index]) || !args[index + 1] || args[index + 1].startsWith('--') || has(values, args[index])) throw Error('invalid_arguments');
      values[args[index]] = args[index + 1];
    }
    const result = await readAdminOperationsPlan({ settingsDirectory: values['--settings-directory'], releaseRoot: values['--release'], expectedSha256: values['--sha256'] });
    console.log(JSON.stringify(result)); process.exitCode = result.ok ? 0 : 1;
  } catch { console.log(JSON.stringify({ ok: false, phase: 'blocked', readOnly: true, code: 'operations_plan_unavailable' })); process.exitCode = 1; }
}
