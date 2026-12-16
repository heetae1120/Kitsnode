'use strict';
// Stage an explicit allowlist, never package the working directory. Extra local
// files, secrets, node_modules, tests, build output and package metadata cannot
// be included accidentally in the distributed application.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const manifest = require('./package.json');
const files = Object.freeze(['rui-performance-host.cjs','rui-control-host.cjs','background-lifecycle.cjs','existing-window-request.cjs','main.cjs','configured-main.cjs','configured-transport.cjs','runtime.cjs','advertiser-bridge.cjs','managed-connection-bridge.cjs','admin-data-bridge.cjs','product-data-bridge.cjs','advertising-profiles-bridge.cjs','keyword-performance-bridge.cjs','campaign-budget-bridge.cjs','cross-exclusion-bridge.cjs','operations-supervisor.cjs','supervision-cloud.cjs','advertising-schedule-host.cjs','advertising-schedule-journal.cjs','advertising-schedule-runtime.cjs','campaign-operation-stop.cjs','schedule-occurrence-journal.cjs','advertising-schedule-status-bridge.cjs','advertising-schedule-resume-client.cjs','operations-supervisor-bridge.cjs','shopping-rank-collector.cjs','chrome-rank-collector.cjs','chrome-rank-identity.cjs','chrome-rank-protocol.cjs','chrome-rank-native-host.cjs','rank-observation-client.cjs','foreground-rank-collection-host.cjs','profile-execution-bridge.cjs','profile-preflight-bridge.cjs','group-advertising-bridge.cjs','campaign-advertising-bridge.cjs','exposure-observation-ledger.cjs','exposure-observation-bridge.cjs','rank-collector-auth.mjs','shopping-rank-bridge.cjs','shopping-rank-page.mjs','shopping-rank-observation.mjs','portfolio-schedule.cjs','profile-operation-stop-bridge.cjs','profile-operation-stop-runtime.cjs','portfolio-bridge.cjs','product-observation-client.cjs','portfolio-report.cjs','daily-budget-bridge.cjs','execution-control-bridge.cjs','execution-host-bridge.cjs','rule-preparation-bridge.cjs','performance-report-bridge.cjs','performance-report-schema.cjs','performance-report-export.cjs','performance-collection-host.cjs','report-html.cjs','report-presentation.cjs','scheduled-report.cjs','advertiser-preload.cjs','session-lifecycle.cjs','session-recovery.cjs','session-recovery-entry.cjs','session-renewal-host.cjs','session-journal.cjs','session-ipc.cjs','session-preload.cjs','credential-broker.cjs','admin-session-client.cjs','supabase-auth-provider.cjs','ui/index.html','ui/operations-calendar.css','ui/operations-flow.css','ui/style.css','ui/schedule-wheel.css','ui/autobid-product-settings-panel.css','ui/app.js','ui/request.bundle.js']);
async function stage(source, destination) {
  const ui = await fs.lstat(path.join(source, 'ui'));
  if (!ui.isDirectory() || ui.isSymbolicLink()) throw new Error('invalid_source');
  await fs.mkdir(path.join(destination, 'ui'), {recursive:true});
  for (const file of files) {
    const src = path.join(source, ...file.split('/'));
    const info = await fs.lstat(src);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('invalid_source');
    await fs.copyFile(src, path.join(destination, ...file.split('/')));
  }
  // Do not copy package.json: it can contain arbitrary local metadata or secrets.
  await fs.writeFile(path.join(destination, 'package.json'), JSON.stringify({name:'kitsnode-admin-desktop',version:manifest.version,main:'main.cjs',private:true}, null, 2)+'\n');
}
async function build() {
  const {packager} = require('@electron/packager');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'kitsnode-desktop-build-'));
  try {
    await stage(__dirname,temp);
    const out = await packager({dir:temp,name:'KitsnodeAdmin',platform:'win32',arch:'x64',electronVersion:manifest.devDependencies.electron,out:path.join(__dirname,'dist'),overwrite:true,asar:true,prune:false});
    console.log('Windows x64 package:', out[0]);
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
}
if (require.main === module) build().catch(error=>{ console.error('Build failed:', error.message);process.exitCode=1; });
module.exports = {stage, files};
