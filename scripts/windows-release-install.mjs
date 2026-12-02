import { lstat, mkdir, readFile, readdir, realpath, open, copyFile, rename, unlink, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyWindowsRelease } from './windows-release-manifest.mjs';

const HASH = /^[a-f0-9]{64}$/;
const scriptRoot = path.dirname(fileURLToPath(import.meta.url));
const fail = code => { throw Object.assign(new Error(code), { code }); };
const exists = async filename => { try { return await lstat(filename); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };
const isWithin = (parent, child) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)); };

async function safeAncestors(filename) {
  let cursor = path.resolve(filename);
  while (true) {
    const info = await exists(cursor);
    if (info && (info.isSymbolicLink() || !info.isDirectory() || path.resolve(await realpath(cursor)).toLowerCase() !== cursor.toLowerCase())) fail('install_path_unsafe');
    const parent = path.dirname(cursor);
    if (parent === cursor) return;
    cursor = parent;
  }
}

function locations(options) {
  const installRoot = path.resolve(options.installRoot || path.join(process.env.LOCALAPPDATA || fail('local_app_data_missing'), 'KitsnodeAdminProgram'));
  const settingsRoot = path.resolve(options.settingsDirectory || path.join(process.env.LOCALAPPDATA || path.dirname(installRoot), 'KitsnodeAdmin'));
  const repositoryRoot = path.resolve(options.repositoryRoot || path.join(scriptRoot, '..'));
  if (installRoot === path.parse(installRoot).root || isWithin(installRoot, settingsRoot) || isWithin(settingsRoot, installRoot)) fail('install_settings_overlap');
  const packagedScriptRoot = path.join(installRoot, 'releases');
  const executingInstalledCopy = isWithin(packagedScriptRoot, scriptRoot) && /[/\\]app[/\\]scripts$/.test(scriptRoot);
  if (!executingInstalledCopy && (isWithin(installRoot, repositoryRoot) || isWithin(repositoryRoot, installRoot))) fail('install_repository_overlap');
  return { installRoot, settingsRoot, repositoryRoot, releasesRoot: path.join(installRoot, 'releases'), pointerPath: path.join(installRoot, 'current.json') };
}

async function checkedManifest(root, expectedSha256) {
  if (expectedSha256 !== undefined && !HASH.test(expectedSha256)) fail('reviewed_sha256_required');
  await safeAncestors(root);
  const manifest = await verifyWindowsRelease(root, { expectedSha256 });
  if (!manifest || !HASH.test(manifest.aggregateSha256) || manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) fail('release_manifest_invalid');
  if (expectedSha256 && manifest.aggregateSha256 !== expectedSha256) fail('release_sha256_mismatch');
  return manifest;
}

async function readPointer(paths, { allowMissingWithReleases = false } = {}) {
  const info = await exists(paths.pointerPath);
  if (!info) {
    const directory = await exists(paths.releasesRoot);
    if (!allowMissingWithReleases && directory && (await readdir(paths.releasesRoot)).some(name => !name.startsWith('.staging-'))) fail('install_pointer_missing');
    return null;
  }
  if (!info.isFile() || info.isSymbolicLink() || info.size > 4096) fail('install_pointer_invalid');
  let value;
  try { value = JSON.parse(await readFile(paths.pointerPath, 'utf8')); } catch { fail('install_pointer_invalid'); }
  if (!value || Object.keys(value).sort().join(',') !== 'aggregateSha256,previousSha256,relativeRoot,schemaVersion' || value.schemaVersion !== 1 || !HASH.test(value.aggregateSha256) || value.relativeRoot !== `releases/${value.aggregateSha256}` || (value.previousSha256 !== null && !HASH.test(value.previousSha256))) fail('install_pointer_invalid');
  await checkedManifest(path.join(paths.releasesRoot, value.aggregateSha256), value.aggregateSha256);
  return value;
}

/** Query only local process/task metadata; command lines never leave the child. */
export async function inspectWindowsReleaseHost({ installRoot, settingsRoot, repositoryRoot } = {}) {
  if (process.platform !== 'win32') return { idle: false, reasons: ['windows_host_required'] };
  const source = String.raw`
$ErrorActionPreference='Stop'
try {
  $roots=@($env:KITS_INSTALL_INSPECT_ROOT,$env:KITS_INSTALL_INSPECT_SETTINGS,$env:KITS_INSTALL_INSPECT_REPOSITORY) | Where-Object { $_ }
  $busy=$false
  foreach($p in @(Get-CimInstance Win32_Process -ErrorAction Stop)) {
    if($p.ProcessId -eq [int]$env:KITS_INSTALL_INSPECT_PID -or $p.ProcessId -eq $PID) { continue }
    $name=[string]$p.Name; $cmd=[string]$p.CommandLine; $exe=[string]$p.ExecutablePath
    if($name -ieq 'KitsnodeAdmin.exe') { $busy=$true; continue }
    if($name -notmatch '^(node|electron|pwsh|powershell)\.exe$') { continue }
    $related=$false
    foreach($root in $roots) { if(($exe -and $exe.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0) -or ($cmd -and $cmd.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0)) { $related=$true } }
    if($related -and ($name -ieq 'electron.exe' -or $cmd -match '(admin-server\.mjs|start-admin-server-windows\.ps1|start-admin-windows\.ps1|run-admin-installed-windows\.ps1|run-installed-autostart-windows\.ps1|run-admin-autostart-windows\.ps1|autostart-supervisor|installed-release-host)')) { $busy=$true }
    if($related -and -not $cmd -and $name -match '^(node|electron)\.exe$') { throw 'process_metadata_unavailable' }
  }
  $activeTask=$false
  foreach($task in @(Get-ScheduledTask -ErrorAction Stop)) {
    if($task.TaskName -notlike 'KitsnodeAdmin*') { continue }
    if($task.Settings.Enabled) { $activeTask=$true }
    if([int]$task.State -notin @(1,2,3,4)) { throw 'task_activity_unavailable' }
    if([int]$task.State -in @(2,4)) { $busy=$true }
  }
  $reasons=@(); if($busy) { $reasons+='program_running' }; if($activeTask) { $reasons+='autostart_enabled' }
  @{idle=(-not $busy -and -not $activeTask);reasons=@($reasons)} | ConvertTo-Json -Compress
} catch { @{idle=$false;reasons=@('host_inspection_unavailable')} | ConvertTo-Json -Compress; exit 1 }
`;
  return await new Promise(resolve => {
    const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], {
      windowsHide: true,
      env: { ...process.env, KITS_INSTALL_INSPECT_ROOT: installRoot || '', KITS_INSTALL_INSPECT_SETTINGS: settingsRoot || '', KITS_INSTALL_INSPECT_REPOSITORY: repositoryRoot || '', KITS_INSTALL_INSPECT_PID: String(process.pid) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', finished = false;
    const done = value => { if (!finished) { finished = true; clearTimeout(timer); resolve(value); } };
    const timer = setTimeout(() => { child.kill(); done({ idle: false, reasons: ['host_inspection_unavailable'] }); }, 20000);
    child.stdout.on('data', data => { stdout += data; if (stdout.length > 8192) child.kill(); });
    child.stderr.resume();
    child.on('error', () => done({ idle: false, reasons: ['host_inspection_unavailable'] }));
    child.on('close', code => { try { const result = JSON.parse(stdout); done(code === 0 ? result : { idle: false, reasons: ['host_inspection_unavailable'] }); } catch { done({ idle: false, reasons: ['host_inspection_unavailable'] }); } });
  });
}

async function hostState(options, paths) {
  try {
    const result = await (options.inspectHost || inspectWindowsReleaseHost)(paths);
    if (!result || typeof result.idle !== 'boolean' || !Array.isArray(result.reasons) || result.reasons.some(value => !['program_running', 'autostart_enabled', 'host_inspection_unavailable', 'windows_host_required'].includes(value)) || (result.idle && result.reasons.length)) fail('host_inspection_unavailable');
    return result.idle ? { idle: true, reasons: [] } : { idle: false, reasons: result.reasons.length ? result.reasons : ['host_inspection_unavailable'] };
  } catch { return { idle: false, reasons: ['host_inspection_unavailable'] }; }
}

export async function previewWindowsInstall(options = {}) {
  const paths = locations(options);
  if (!options.releaseRoot) fail('release_root_required');
  const releaseRoot = path.resolve(options.releaseRoot);
  if (isWithin(paths.installRoot, releaseRoot) || isWithin(releaseRoot, paths.installRoot)) fail('install_release_overlap');
  await safeAncestors(paths.installRoot);
  await safeAncestors(paths.releasesRoot);
  const manifest = await checkedManifest(releaseRoot, options.expectedSha256);
  const current = await readPointer(paths);
  const host = await hostState(options, paths);
  return { schemaVersion: 1, action: current ? 'update' : 'install', installRoot: paths.installRoot, releaseRoot, aggregateSha256: manifest.aggregateSha256, currentSha256: current?.aggregateSha256 || null, ready: host.idle, blockedReasons: host.reasons, changesSettings: false, startsProgram: false };
}

async function withLock(paths, action) {
  await safeAncestors(paths.installRoot);
  await mkdir(paths.installRoot, { recursive: true });
  await safeAncestors(paths.installRoot);
  const lockPath = path.join(paths.installRoot, '.install.lock');
  const operationId = randomUUID();
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); } catch (error) { if (error.code === 'EEXIST') fail('installation_locked'); throw error; }
  try {
    await lock.writeFile(JSON.stringify({ schemaVersion: 1, pid: process.pid, operationId }));
    await lock.sync();
    return await action();
  } finally {
    await lock.close();
    const info = await lstat(lockPath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 1024) fail('installation_lock_changed');
    let stored;
    try { stored = JSON.parse(await readFile(lockPath, 'utf8')); } catch { fail('installation_lock_changed'); }
    if (stored.operationId !== operationId || stored.pid !== process.pid) fail('installation_lock_changed');
    await unlink(lockPath);
  }
}

async function writePointer(paths, pointer) {
  const temporary = path.join(paths.installRoot, `.current-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(pointer)}\n`);
    await handle.sync();
    await handle.close(); handle = null;
    await rename(temporary, paths.pointerPath);
  } finally {
    if (handle) await handle.close();
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function assertIdle(options, paths) {
  const state = await hostState(options, paths);
  if (!state.idle) fail(state.reasons.includes('program_running') ? 'program_running' : state.reasons.includes('autostart_enabled') ? 'autostart_enabled' : 'host_inspection_unavailable');
}

export async function applyWindowsInstall(options = {}) {
  if (!HASH.test(options.expectedSha256 || '')) fail('reviewed_sha256_required');
  const preview = await previewWindowsInstall(options), paths = locations(options);
  if (!preview.ready) await assertIdle(options, paths);
  return await withLock(paths, async () => {
    await safeAncestors(paths.releasesRoot);
    const current = await readPointer(paths);
    // Bind the application to the state that was reviewed, including first-install absence.
    if ((current?.aggregateSha256 || null) !== preview.currentSha256) fail('installation_changed');
    await assertIdle(options, paths);
    const manifest = await checkedManifest(preview.releaseRoot, options.expectedSha256);
    await mkdir(paths.releasesRoot, { recursive: true });
    const destination = path.join(paths.releasesRoot, manifest.aggregateSha256);
    if (await exists(destination)) {
      await checkedManifest(destination, manifest.aggregateSha256);
    } else {
      const stage = path.join(paths.releasesRoot, `.staging-${randomUUID()}`);
      await mkdir(stage);
      try {
        for (const entry of [...manifest.files, { path: 'release-manifest.json' }]) {
          const source = path.join(preview.releaseRoot, entry.path), target = path.join(stage, entry.path);
          const sourceInfo = await lstat(source);
          if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) fail('release_source_changed');
          await mkdir(path.dirname(target), { recursive: true });
          await copyFile(source, target, constants.COPYFILE_EXCL);
        }
        await checkedManifest(stage, manifest.aggregateSha256);
        await checkedManifest(preview.releaseRoot, manifest.aggregateSha256);
        await rename(stage, destination);
      } finally {
        // Only the unique staging child created above can be removed.
        if (path.dirname(stage) !== paths.releasesRoot || !path.basename(stage).startsWith('.staging-')) fail('staging_path_unsafe');
        await safeAncestors(stage);
        await rm(stage, { recursive: true, force: true });
      }
    }
    await assertIdle(options, paths);
    await checkedManifest(destination, manifest.aggregateSha256);
    if (JSON.stringify(await readPointer(paths, { allowMissingWithReleases: current === null })) !== JSON.stringify(current)) fail('installation_changed');
    await assertIdle(options, paths);
    const pointer = { schemaVersion: 1, aggregateSha256: manifest.aggregateSha256, relativeRoot: `releases/${manifest.aggregateSha256}`, previousSha256: current?.aggregateSha256 === manifest.aggregateSha256 ? current.previousSha256 : current?.aggregateSha256 || null };
    await writePointer(paths, pointer);
    return { ok: true, action: preview.action, ...pointer, installRoot: paths.installRoot, startsProgram: false, changesSettings: false };
  });
}

export async function rollbackWindowsInstall(options = {}) {
  if (!HASH.test(options.expectedCurrentSha256 || '') || !HASH.test(options.targetSha256 || '')) fail('reviewed_sha256_required');
  const paths = locations(options);
  await safeAncestors(paths.releasesRoot);
  return await withLock(paths, async () => {
    const current = await readPointer(paths);
    if (!current || current.aggregateSha256 !== options.expectedCurrentSha256) fail('installation_changed');
    if (current.previousSha256 !== options.targetSha256 || current.aggregateSha256 === options.targetSha256) fail('rollback_target_not_previous');
    await assertIdle(options, paths);
    await checkedManifest(path.join(paths.releasesRoot, options.targetSha256), options.targetSha256);
    if (JSON.stringify(await readPointer(paths)) !== JSON.stringify(current)) fail('installation_changed');
    await assertIdle(options, paths);
    const pointer = { schemaVersion: 1, aggregateSha256: options.targetSha256, relativeRoot: `releases/${options.targetSha256}`, previousSha256: current.aggregateSha256 };
    await writePointer(paths, pointer);
    return { ok: true, action: 'rollback', ...pointer, installRoot: paths.installRoot, startsProgram: false, changesSettings: false };
  });
}

export async function readInstalledWindowsRelease(options = {}) {
  const paths = locations(options);
  await safeAncestors(paths.installRoot);
  await safeAncestors(paths.releasesRoot);
  const pointer = await readPointer(paths);
  if (!pointer) fail('program_not_installed');
  return { ...pointer, installRoot: paths.installRoot, releaseRoot: path.join(paths.releasesRoot, pointer.aggregateSha256) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), mode = args[0] && !args[0].startsWith('--') ? args.shift() : 'preview', allowed = new Set(['--release', '--install-root', '--sha256', '--current-sha256', '--target-sha256']);
    const values = {};
    for (let index = 0; index < args.length; index += 2) { if (!allowed.has(args[index]) || !args[index + 1] || args[index + 1].startsWith('--') || Object.hasOwn(values, args[index])) fail('invalid_arguments'); values[args[index]] = args[index + 1]; }
    const options = { releaseRoot: values['--release'], installRoot: values['--install-root'], expectedSha256: values['--sha256'], expectedCurrentSha256: values['--current-sha256'], targetSha256: values['--target-sha256'] };
    if (!['preview', 'apply', 'rollback', 'current'].includes(mode)) fail('invalid_arguments');
    const result = await ({ preview: previewWindowsInstall, apply: applyWindowsInstall, rollback: rollbackWindowsInstall, current: readInstalledWindowsRelease })[mode](options);
    console.log(JSON.stringify(result));
  } catch (error) { console.log(JSON.stringify({ ok: false, code: /^[a-z][a-z0-9_]+$/.test(error.code || '') ? error.code : 'windows_install_failed' })); process.exitCode = 1; }
}
