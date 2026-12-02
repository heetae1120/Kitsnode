'use strict';
// Stage an explicit allowlist, never package the working directory. Extra local
// files, secrets, node_modules, tests, build output and package metadata cannot
// be included accidentally in the distributed application.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const manifest = require('./package.json');
const files = Object.freeze(['main.cjs','configured-main.cjs','configured-transport.cjs','runtime.cjs','advertiser-bridge.cjs','managed-connection-bridge.cjs','admin-data-bridge.cjs','product-data-bridge.cjs','daily-budget-bridge.cjs','execution-control-bridge.cjs','execution-host-bridge.cjs','rule-preparation-bridge.cjs','performance-report-bridge.cjs','performance-report-schema.cjs','performance-report-export.cjs','performance-collection-host.cjs','report-html.cjs','report-presentation.cjs','advertiser-preload.cjs','session-lifecycle.cjs','session-recovery.cjs','session-recovery-entry.cjs','session-renewal-host.cjs','session-journal.cjs','session-ipc.cjs','session-preload.cjs','credential-broker.cjs','admin-session-client.cjs','supabase-auth-provider.cjs','ui/index.html','ui/style.css','ui/autobid-product-settings-panel.css','ui/app.js','ui/request.bundle.js']);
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
