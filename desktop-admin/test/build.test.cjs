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
  assert.deepEqual((await fs.readdir(out)).sort(),['admin-data-bridge.cjs','admin-session-client.cjs','advertiser-bridge.cjs','advertiser-preload.cjs','advertising-profiles-bridge.cjs','advertising-schedule-host.cjs','advertising-schedule-journal.cjs','advertising-schedule-resume-client.cjs','advertising-schedule-runtime.cjs','advertising-schedule-status-bridge.cjs','background-lifecycle.cjs','campaign-advertising-bridge.cjs','campaign-budget-bridge.cjs','chrome-rank-collector.cjs','chrome-rank-identity.cjs','chrome-rank-native-host.cjs','chrome-rank-protocol.cjs','configured-main.cjs','configured-transport.cjs','credential-broker.cjs','cross-exclusion-bridge.cjs','daily-budget-bridge.cjs','execution-control-bridge.cjs','execution-host-bridge.cjs','existing-window-request.cjs','exposure-observation-bridge.cjs','exposure-observation-ledger.cjs','foreground-rank-collection-host.cjs','group-advertising-bridge.cjs','keyword-performance-bridge.cjs','main.cjs','managed-connection-bridge.cjs','operations-supervisor-bridge.cjs','operations-supervisor.cjs','package.json','performance-collection-host.cjs','performance-report-bridge.cjs','performance-report-export.cjs','performance-report-schema.cjs','portfolio-bridge.cjs','portfolio-report.cjs','portfolio-schedule.cjs','product-data-bridge.cjs','product-observation-client.cjs','profile-execution-bridge.cjs','profile-operation-stop-bridge.cjs','profile-operation-stop-runtime.cjs','rank-collector-auth.mjs','rank-observation-client.cjs','report-html.cjs','report-presentation.cjs','rui-control-host.cjs','rui-performance-host.cjs','rule-preparation-bridge.cjs','runtime.cjs','scheduled-report.cjs','session-ipc.cjs','session-journal.cjs','session-lifecycle.cjs','session-preload.cjs','session-recovery-entry.cjs','session-recovery.cjs','session-renewal-host.cjs','shopping-rank-bridge.cjs','shopping-rank-collector.cjs','shopping-rank-observation.mjs','shopping-rank-page.mjs','supabase-auth-provider.cjs','supervision-cloud.cjs','ui']);
  assert.deepEqual((await fs.readdir(path.join(out,'ui'))).sort(),['app.js','autobid-product-settings-panel.css','index.html','operations-calendar.css','operations-flow.css','request.bundle.js','schedule-wheel.css','style.css']);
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
