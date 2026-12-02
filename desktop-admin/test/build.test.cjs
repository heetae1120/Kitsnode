'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {stage, files} = require('../build.cjs');

test('packaging stage includes only executable assets and excludes local secrets and tests', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'kitsnode-stage-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const src=path.join(root,'src'), out=path.join(root,'out');
  await fs.mkdir(path.join(src,'ui'),{recursive:true});
  for(const file of files) await fs.writeFile(path.join(src,...file.split('/')),`asset ${file}`);
  for(const file of ['.env','credentials.json','private.pem','package.json','admin-config.example.json','admin-config.json']) await fs.writeFile(path.join(src,file),'SECRET_SHOULD_NOT_SHIP');
  for(const dir of ['node_modules','test','dist','dev']) {await fs.mkdir(path.join(src,dir));await fs.writeFile(path.join(src,dir,'secret.txt'),'SECRET_SHOULD_NOT_SHIP');}
  await fs.writeFile(path.join(src,'ui','.env'),'SECRET_SHOULD_NOT_SHIP');
  await stage(src,out);
  assert.deepEqual((await fs.readdir(out)).sort(),['admin-data-bridge.cjs','admin-session-client.cjs','advertiser-bridge.cjs','advertiser-preload.cjs','configured-main.cjs','configured-transport.cjs','credential-broker.cjs','daily-budget-bridge.cjs','execution-control-bridge.cjs','execution-host-bridge.cjs','main.cjs','managed-connection-bridge.cjs','package.json','performance-collection-host.cjs','performance-report-bridge.cjs','performance-report-export.cjs','performance-report-schema.cjs','product-data-bridge.cjs','report-html.cjs','report-presentation.cjs','rule-preparation-bridge.cjs','runtime.cjs','session-ipc.cjs','session-journal.cjs','session-lifecycle.cjs','session-preload.cjs','session-recovery-entry.cjs','session-recovery.cjs','session-renewal-host.cjs','supabase-auth-provider.cjs','ui']);
  assert.deepEqual((await fs.readdir(path.join(out,'ui'))).sort(),['app.js','autobid-product-settings-panel.css','index.html','request.bundle.js','style.css']);
  assert.doesNotMatch(await fs.readFile(path.join(out,'package.json'),'utf8'),/SECRET_SHOULD_NOT_SHIP/);
});

test('packaging refuses a symlink for an allowed source file', async t => {
  if (process.platform==='win32') return t.skip('symlink creation may require Windows developer mode');
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'kitsnode-stage-link-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const src=path.join(root,'src'),out=path.join(root,'out');await fs.mkdir(path.join(src,'ui'),{recursive:true});
  for(const file of files) await fs.writeFile(path.join(src,...file.split('/')),'ok');
  await fs.unlink(path.join(src,'ui','app.js'));await fs.symlink(path.join(src,'main.cjs'),path.join(src,'ui','app.js'));
  await assert.rejects(stage(src,out),/invalid_source/);
});
