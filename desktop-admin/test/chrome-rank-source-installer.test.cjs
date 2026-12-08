'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
const repo=path.resolve(__dirname,'../..'),installer=path.join(repo,'scripts/install-chrome-rank-source-windows.ps1');
const quote=v=>"'"+v.replaceAll("'","''")+"'";
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function powershell(body){const p=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop';. ${quote(installer)};${body}`],{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:2*1024*1024});assert.equal(p.error,undefined);assert.equal(p.status,0,p.stderr||p.stdout);return JSON.parse(p.stdout.trim());}
test('Windows source installer previews authenticated release without writes; rejects tamper, foreign registration, links and unreviewed apply', {skip:process.platform!=='win32'},async t=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'kits-chrome-installer-')),release=path.join(temp,'release'),settings=path.join(temp,'private-settings');
 t.after(async()=>{assert.equal(path.dirname(temp),os.tmpdir());await fs.rm(temp,{recursive:true,force:true});});
 const put=async(relative,data)=>{const p=path.join(release,relative);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,data);};
 await put('runtime/node/node.exe',await fs.readFile(process.execPath));
 for(const relative of ['scripts/windows-release-manifest.mjs','scripts/install-chrome-rank-source-windows.ps1','desktop-admin/chrome-rank-native-host.cjs','desktop-admin/chrome-rank-identity.cjs','desktop-admin/chrome-rank-protocol.cjs','desktop-admin/shopping-rank-collector.cjs',...['manifest.json','background.mjs','source-controller.mjs','ad-rank-page.mjs'].map(n=>'browser-extension/chrome-rank-source/'+n)])await put('app/'+relative,await fs.readFile(path.join(repo,relative)));
 // Deliberately inert, fixture-authenticated entry. No endpoint/network access.
 await put('app/desktop-admin/chrome-rank-native-host.cjs',`const a=process.argv.slice(2);const b=Buffer.from(JSON.stringify({ok:a.length===4&&a[0]==='--endpoint-file'&&a[1].includes('private-settings')&&a[1].endsWith('endpoint.json')&&a[2]==='chrome-extension://mlanpbefbjjgmidbfecpppaoehmhacmd/'&&a[3]==='--parent-window=0'}));const h=Buffer.alloc(4);h.writeUInt32LE(b.length);process.stdout.write(Buffer.concat([h,b]));`);
 for(const relative of ['runtime/powershell/pwsh.exe','desktop/KitsnodeAdmin.exe','app/keyword-api/admin-server.mjs'])await put(relative,'synthetic fixture: never executed');
 const {writeWindowsReleaseManifest,inventory}=await import(pathToFileURL(path.join(repo,'scripts/windows-release-manifest.mjs')).href),manifest=await writeWindowsReleaseManifest(release),digest=manifest.aggregateSha256;
 const call=`Get-KitsChromeRankInstallPlan ${quote(release)} '${digest}' ${quote(settings)}`;
 const run=(body,registration='$null')=>powershell(`function Get-KitsChromeRegistration {return ${registration}};${body}`);
 const before=await inventory(release);
 await t.test('preview is deterministic, exact four assets, escaped wrapper; no settings or registry writes',()=>{
  const out=run(`$a=${call};$b=${call};[ordered]@{same=($a.PlanSha256 -ceq $b.PlanSha256);plan=$a.Plan;wrapper=$a.WrapperText;host=$a.HostText|ConvertFrom-Json;exists=(Test-Path -LiteralPath ${quote(settings)})}|ConvertTo-Json -Depth 12 -Compress`);
  assert.equal(out.same,true);assert.equal(out.exists,false);assert.equal(out.plan.releaseAggregateSha256,digest);assert.equal(out.plan.assets.length,4);assert.equal(out.plan.extensionId,'mlanpbefbjjgmidbfecpppaoehmhacmd');assert.deepEqual(out.host.allowed_origins,['chrome-extension://mlanpbefbjjgmidbfecpppaoehmhacmd/']);assert.match(out.wrapper,/setlocal DisableDelayedExpansion/);assert.match(out.wrapper,/--endpoint-file ".*endpoint\.json" %\*/);assert.doesNotMatch(out.wrapper,/chrome\.exe|--load-extension|--remote-debugging/i);
 });
 await t.test('UTF8 wrapper executes from Korean path and preserves exact native frame without console output',async()=>{
  const out=run(`$p=${call};@{text=$p.WrapperText}|ConvertTo-Json -Compress`);assert.match(out.text,/@echo off\r\nchcp 65001 >nul\r\n/);
  const directory=path.join(temp,'한글 실행 경로');await fs.mkdir(directory);const wrapper=path.join(directory,'원어민 연결.cmd');await fs.writeFile(wrapper,out.text,'utf8');
  const p=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c',`""${wrapper}" chrome-extension://mlanpbefbjjgmidbfecpppaoehmhacmd/ --parent-window=0"`],{windowsVerbatimArguments:true,windowsHide:true,timeout:10000});assert.equal(p.status,0,JSON.stringify({stderr:p.stderr?.toString(),wrapper:out.text,exe:process.env.ComSpec}));assert.equal(p.stdout.readUInt32LE(0),p.stdout.length-4);assert.deepEqual(JSON.parse(p.stdout.subarray(4).toString('utf8')),{ok:true});assert.equal(p.stderr.length,0);
 });
 await t.test('apply cannot mutate before an exact reviewed plan',()=>{
  const out=run(`try{Invoke-KitsChromeRankInstall ${quote(release)} '${digest}' ${quote(settings)} -Apply -ReviewedPlanSha256 ('0'*64);throw 'unexpected_success'}catch{[ordered]@{reason=$_.Exception.Message;exists=(Test-Path -LiteralPath ${quote(settings)})}|ConvertTo-Json -Compress}`);assert.equal(out.reason,'reviewed_plan_mismatch');assert.equal(out.exists,false);
 });
 await t.test('foreign native registration is never overwritten',()=>{
  const out=run(`try{${call};throw 'unexpected_success'}catch{[ordered]@{reason=$_.Exception.Message;exists=(Test-Path -LiteralPath ${quote(settings)})}|ConvertTo-Json -Compress}`,quote(path.join(temp,'foreign.json')));assert.equal(out.reason,'foreign_native_registration');assert.equal(out.exists,false);
 });
 await t.test('expected aggregate and source bytes are strict',async()=>{
  const badDigest=run(`try{Get-KitsChromeRankInstallPlan ${quote(release)} ('0'*64) ${quote(settings)};throw 'unexpected_success'}catch{@{reason=$_.Exception.Message}|ConvertTo-Json -Compress}`);assert.equal(badDigest.reason,'invalid_manifest');
  const asset=path.join(release,'app/browser-extension/chrome-rank-source/background.mjs'),bytes=await fs.readFile(asset);await fs.appendFile(asset,'\n// tampered');try{const out=run(`try{${call};throw 'unexpected_success'}catch{@{reason=$_.Exception.Message}|ConvertTo-Json -Compress}`);assert.equal(out.reason,'release_integrity_failed');}finally{await fs.writeFile(asset,bytes);}
 });
 await t.test('hardlinked sources and junction settings cannot enter a plan',async()=>{
  const asset=path.join(release,'app/browser-extension/chrome-rank-source/background.mjs'),link=path.join(temp,'hardlink');await fs.link(asset,link);try{const out=run(`try{${call};throw 'unexpected_success'}catch{@{reason=$_.Exception.Message}|ConvertTo-Json -Compress}`);assert.ok(['linked_path','hardlinked_file'].includes(out.reason),out.reason);}finally{await fs.unlink(link);}
  const real=path.join(temp,'real-settings'),junction=path.join(temp,'linked-settings');await fs.mkdir(real);await fs.symlink(real,junction,'junction');try{const out=run(`try{Get-KitsChromeRankInstallPlan ${quote(release)} '${digest}' ${quote(junction)};throw 'unexpected_success'}catch{@{reason=$_.Exception.Message}|ConvertTo-Json -Compress}`);assert.equal(out.reason,'linked_path');}finally{await fs.unlink(junction);}
 });
 await t.test('existing private receipt must cover six unique owned files, no file ACL leakage',async()=>{
  const parent=path.join(settings,'chrome-rank'),extension=path.join(parent,'extension');
  // Fixture-only private folders; this does not invoke the installer Apply path.
  powershell(`Set-KitsChromePrivateDirectory ${quote(settings)};Set-KitsChromePrivateDirectory ${quote(parent)};Set-KitsChromePrivateDirectory ${quote(extension)};@{ok=$true}|ConvertTo-Json -Compress`);
  const files=[];for(const relative of ['extension/manifest.json','extension/background.mjs','extension/source-controller.mjs','extension/ad-rank-page.mjs','native-host.cmd','native-host.json']){const bytes=Buffer.from('synthetic old managed file '+relative);await fs.writeFile(path.join(parent,relative),bytes);files.push({path:relative,sha256:sha(bytes)});}
  const receipt=path.join(parent,'installer-receipt.json'),old={schemaVersion:1,extensionId:'mlanpbefbjjgmidbfecpppaoehmhacmd',nativeHostName:'com.kitsnode.chrome_rank_source',settingsDirectory:settings,files};await fs.writeFile(receipt,JSON.stringify(old));
  assert.equal(run(`$p=${call};@{ok=($null -ne $p.Plan.priorReceiptSha256)}|ConvertTo-Json -Compress`).ok,true);
  const duplicate={...old,files:[...files.slice(0,5),files[0]]};await fs.writeFile(receipt,JSON.stringify(duplicate));assert.equal(run(`try{${call};throw 'unexpected_success'}catch{@{reason=$_.Exception.Message}|ConvertTo-Json -Compress}`).reason,'invalid_install_receipt');await fs.writeFile(receipt,JSON.stringify(old));
  const leak=run(`$p=${quote(path.join(parent,'native-host.cmd'))};$acl=Get-Acl -LiteralPath $p;$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-1-0'),'Read','Allow'));Set-Acl -LiteralPath $p -AclObject $acl;try{${call};throw 'unexpected_success'}catch{@{reason=$_.Exception.Message}|ConvertTo-Json -Compress}`);assert.equal(leak.reason,'unsafe_private_acl');
 });
 assert.deepEqual(await inventory(release),before,'all previews and rejected apply leave release bytes unchanged');
});
