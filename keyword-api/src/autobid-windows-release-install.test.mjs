import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import { launchPaths, writeWindowsReleaseManifest } from '../../scripts/windows-release-manifest.mjs';
import { previewWindowsInstall, applyWindowsInstall, rollbackWindowsInstall, readInstalledWindowsRelease, inspectWindowsReleaseHost } from '../../scripts/windows-release-install.mjs';

const idle = async () => ({ idle: true, reasons: [] });
test('installer detects a synthetic installed logon launcher before it starts a server or acquires its lock', {skip:process.platform!=='win32',timeout:30000}, async t => {
  const f=await fixture(t), script=path.join(f.options.installRoot,'run-installed-autostart-windows.ps1'), ready=path.join(f.root,'ready');
  await mkdir(f.options.installRoot); await writeFile(script,"param([string]$Ready) [IO.File]::WriteAllText($Ready,'ready'); Start-Sleep -Seconds 60");
  const executable=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const child=spawn(executable,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Ready',ready],{windowsHide:true,stdio:'ignore'});
  try {
    const deadline=Date.now()+10000;
    while(true){try{await readFile(ready);break;}catch{if(Date.now()>=deadline)throw Error('synthetic_launcher_timeout');await new Promise(resolve=>setTimeout(resolve,100));}}
    const state=await inspectWindowsReleaseHost({installRoot:f.options.installRoot,settingsRoot:f.settingsDirectory,repositoryRoot:f.options.repositoryRoot});
    assert.equal(state.idle,false); assert.ok(state.reasons.includes('program_running'));
  } finally {
    if(child.exitCode===null){const ended=new Promise(resolve=>child.once('exit',resolve));child.kill();await ended;}
  }
});
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kitsnode-install-'));
  t.after(async () => { assert.match(path.basename(root), /^kitsnode-install-/); await rm(root, { recursive: true, force: true }); });
  const settingsDirectory = path.join(root, 'settings'), installRoot = path.join(root, 'program'), repositoryRoot = path.join(root, 'repository');
  await mkdir(settingsDirectory);
  await writeFile(path.join(settingsDirectory, 'server-secrets.clixml'), 'test-only-protected-secret');
  const options = { installRoot, settingsDirectory, repositoryRoot, inspectHost: idle };
  const release = async name => {
    const releaseRoot = path.join(root, name);
    for (const relative of Object.values(launchPaths)) { const filename = path.join(releaseRoot, relative); await mkdir(path.dirname(filename), { recursive: true }); await writeFile(filename, `${name}:${relative}`); }
    const sql = path.join(releaseRoot, 'app', 'migration.sql');
    await writeFile(sql, 'SELECT 1;\r\nSELECT 2;\n');
    const manifest = await writeWindowsReleaseManifest(releaseRoot);
    return { ...options, releaseRoot, expectedSha256: manifest.aggregateSha256, manifest };
  };
  return { root, options, release, settingsDirectory };
}

test('release installation preview verifies all files without creating an installation or changing settings', async t => {
  const f = await fixture(t), release = await f.release('first');
  const before = await readdir(f.root);
  const preview = await previewWindowsInstall(release);
  assert.equal(preview.action, 'install'); assert.equal(preview.ready, true);
  assert.deepEqual(await readdir(f.root), before);
  assert.equal(await readFile(path.join(f.settingsDirectory, 'server-secrets.clixml'), 'utf8'), 'test-only-protected-secret');
});

test('release apply requires the exact reviewed digest and preserves raw SQL and external settings', async t => {
  const f = await fixture(t), release = await f.release('first');
  await assert.rejects(applyWindowsInstall({ ...release, expectedSha256: undefined }), /reviewed_sha256_required/);
  await assert.rejects(applyWindowsInstall({ ...release, expectedSha256: 'a'.repeat(64) }));
  const result = await applyWindowsInstall(release);
  assert.equal(result.startsProgram, false); assert.equal(result.previousSha256, null);
  const current = await readInstalledWindowsRelease(f.options);
  assert.equal(current.aggregateSha256, release.expectedSha256);
  assert.deepEqual(await readFile(path.join(current.releaseRoot, 'app', 'migration.sql')), Buffer.from('SELECT 1;\r\nSELECT 2;\n'));
  assert.equal(await readFile(path.join(f.settingsDirectory, 'server-secrets.clixml'), 'utf8'), 'test-only-protected-secret');
  assert.deepEqual((await readdir(f.options.installRoot)).sort(), ['current.json', 'releases']);
});

test('release update retains the prior verified version and rollback requires the current and immediate previous hashes', async t => {
  const f = await fixture(t), first = await f.release('first'), second = await f.release('second'), third = await f.release('third');
  await applyWindowsInstall(first); await applyWindowsInstall(second);
  const options = { ...f.options, expectedCurrentSha256: second.expectedSha256, targetSha256: first.expectedSha256 };
  await assert.rejects(rollbackWindowsInstall({ ...options, expectedCurrentSha256: first.expectedSha256 }), /installation_changed/);
  await assert.rejects(rollbackWindowsInstall({ ...options, targetSha256: third.expectedSha256 }), /rollback_target_not_previous/);
  await rollbackWindowsInstall(options);
  assert.equal((await readInstalledWindowsRelease(f.options)).aggregateSha256, first.expectedSha256);
  assert.equal((await readdir(path.join(f.options.installRoot, 'releases'))).length, 2);
});

test('release tampering and unlisted payload prevent apply without creating an installation', async t => {
  const f = await fixture(t), release = await f.release('first');
  await writeFile(path.join(release.releaseRoot, 'unlisted.txt'), 'not in manifest');
  await assert.rejects(applyWindowsInstall(release), /release_integrity_failed/);
  assert.ok(!(await readdir(f.root)).includes('program'));
});

test('running processes and enabled autostart tasks remain visible in preview and block all writes', async t => {
  const f = await fixture(t), release = await f.release('first');
  for (const reason of ['program_running', 'autostart_enabled']) {
    const options = { ...release, inspectHost: async () => ({ idle: false, reasons: [reason] }) };
    assert.deepEqual((await previewWindowsInstall(options)).blockedReasons, [reason]);
    await assert.rejects(applyWindowsInstall(options), new RegExp(reason));
  }
  assert.ok(!(await readdir(f.root)).includes('program'));
});

test('missing or malformed host metadata fails closed', async t => {
  const f = await fixture(t), release = await f.release('first');
  for (const inspectHost of [async () => { throw Error('unavailable'); }, async () => ({ idle: true, reasons: ['program_running'] }), async () => null]) {
    assert.equal((await previewWindowsInstall({ ...release, inspectHost })).ready, false);
    await assert.rejects(applyWindowsInstall({ ...release, inspectHost }), /host_inspection_unavailable/);
  }
});

test('an unknown or corrupt current pointer is never overwritten', async t => {
  const f = await fixture(t), release = await f.release('first');
  await mkdir(f.options.installRoot);
  const pointer = path.join(f.options.installRoot, 'current.json');
  for (const bytes of ['not json', '{"schemaVersion":1,"relativeRoot":"../settings"}']) {
    await writeFile(pointer, bytes);
    await assert.rejects(applyWindowsInstall(release), /install_pointer_invalid/);
    assert.equal(await readFile(pointer, 'utf8'), bytes);
  }
});

test('a missing pointer with an existing nonstaging release requires explicit recovery', async t => {
  const f = await fixture(t), release = await f.release('first');
  await mkdir(path.join(f.options.installRoot, 'releases', release.expectedSha256), { recursive: true });
  await assert.rejects(applyWindowsInstall(release), /install_pointer_missing/);
});

test('an installed corrupted release is neither updated over nor rolled back into', async t => {
  const f = await fixture(t), first = await f.release('first'), second = await f.release('second');
  await applyWindowsInstall(first); await applyWindowsInstall(second);
  const pointerBefore = await readFile(path.join(f.options.installRoot, 'current.json'));
  await writeFile(path.join(f.options.installRoot, 'releases', first.expectedSha256, 'app', 'migration.sql'), 'changed');
  await assert.rejects(rollbackWindowsInstall({ ...f.options, expectedCurrentSha256: second.expectedSha256, targetSha256: first.expectedSha256 }), /release_integrity_failed/);
  assert.deepEqual(await readFile(path.join(f.options.installRoot, 'current.json')), pointerBefore);
});

test('installer and launcher share an exclusive lock and never remove an existing lock', async t => {
  const f = await fixture(t), release = await f.release('first');
  await mkdir(f.options.installRoot);
  const lock = path.join(f.options.installRoot, '.install.lock'); await writeFile(lock, 'existing launcher');
  await assert.rejects(applyWindowsInstall(release), /installation_locked/);
  assert.equal(await readFile(lock, 'utf8'), 'existing launcher');
});

test('a process starting during staging blocks pointer switching and retains the previous version', async t => {
  const f = await fixture(t), first = await f.release('first'), second = await f.release('second');
  await applyWindowsInstall(first);
  let calls = 0;
  await assert.rejects(applyWindowsInstall({ ...second, inspectHost: async () => ++calls < 3 ? { idle: true, reasons: [] } : { idle: false, reasons: ['program_running'] } }), /program_running/);
  assert.equal((await readInstalledWindowsRelease(f.options)).aggregateSha256, first.expectedSha256);
  assert.ok(!(await readdir(f.options.installRoot)).includes('.install.lock'));
});

test('settings/source overlap and linked installation parents are rejected', async t => {
  const f = await fixture(t), release = await f.release('first');
  await assert.rejects(previewWindowsInstall({ ...release, installRoot: f.settingsDirectory }), /install_settings_overlap/);
  await assert.rejects(previewWindowsInstall({ ...release, installRoot: path.join(f.options.repositoryRoot, 'nested') }), /install_repository_overlap/);
  const alias = path.join(f.root, 'alias'); await symlink(f.settingsDirectory, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(previewWindowsInstall({ ...release, installRoot: path.join(alias, 'program') }), /install_path_unsafe/);
});

test('repeated application of the same verified version preserves rollback history', async t => {
  const f = await fixture(t), first = await f.release('first'), second = await f.release('second');
  await applyWindowsInstall(first); await applyWindowsInstall(second); await applyWindowsInstall(second);
  assert.equal((await readInstalledWindowsRelease(f.options)).previousSha256, first.expectedSha256);
});
