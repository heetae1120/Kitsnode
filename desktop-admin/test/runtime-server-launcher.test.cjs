'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
test('runtime loader requires exact protected active DPAPI record and never falls back to installer credentials',{skip:process.platform!=='win32',timeout:30000},t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-runtime-loader-'));
 t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-runtime-loader-/);fs.rmSync(directory,{recursive:true,force:true,maxRetries:3})});
 const command=`$ErrorActionPreference='Stop'; . $env:KITS_RUNTIME_SETUP; . $env:KITS_RUNTIME_LOADER; $directory=$env:KITS_RUNTIME_FIXTURE; Initialize-KitsnodeSettingsDirectory $directory; [IO.File]::WriteAllText((Join-Path $directory 'server-secrets.clixml'),'DO-NOT-READ-INSTALLER'); $rejected=$false; try{Get-KitsnodeRuntimeCredential -SettingsDirectory $directory -ProjectRef 'example' | Out-Null}catch{$rejected=$true}; if(-not $rejected){throw 'missing active accepted'};
 $vault=Join-Path $directory 'runtime-secrets'; Initialize-KitsnodeSettingsDirectory $vault; $active=Join-Path $vault 'active.clixml'; $record=[pscustomobject]@{version=1;operationId='11111111-1111-4111-8111-111111111111';roleName='kitsnode_autobid_runtime';databaseUrl=(ConvertTo-SecureString 'postgresql://kitsnode_autobid_runtime.example:DO-NOT-LOG-RUNTIME@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full' -AsPlainText -Force)}; $record | Export-Clixml -LiteralPath $active; $loaded=Get-KitsnodeRuntimeCredential -SettingsDirectory $directory -ProjectRef 'example'; if($loaded.databaseUrl -isnot [Security.SecureString]){throw 'not secure'};
 $rejected=$false;try{Get-KitsnodeRuntimeCredential -SettingsDirectory $directory -ProjectRef 'other' | Out-Null}catch{$rejected=$true};if(-not $rejected){throw 'cross project accepted'};
 $pending=Join-Path $vault 'pending.clixml';[IO.File]::WriteAllText($pending,'unknown');$rejected=$false;try{Get-KitsnodeRuntimeCredential -SettingsDirectory $directory -ProjectRef 'example' | Out-Null}catch{$rejected=$true};if(-not $rejected){throw 'pending accepted'};[IO.File]::Delete($pending);
 $record.databaseUrl=ConvertTo-SecureString 'postgresql://postgres.example:DO-NOT-LOG-INSTALLER@aws-0-region.pooler.supabase.com:5432/postgres' -AsPlainText -Force; $record | Export-Clixml -LiteralPath $active; $rejected=$false;try{Get-KitsnodeRuntimeCredential -SettingsDirectory $directory -ProjectRef 'example' | Out-Null}catch{$rejected=$true};if(-not $rejected){throw 'installer identity accepted'}; Write-Output 'PASS'`;
 const result=spawnSync(process.env.KITS_PWSH_PATH||'pwsh.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,encoding:'utf8',timeout:25000,env:{...process.env,KITS_RUNTIME_SETUP:path.resolve(__dirname,'../../scripts/configure-admin-windows.ps1'),KITS_RUNTIME_LOADER:path.resolve(__dirname,'../../scripts/read-admin-runtime-credential.ps1'),KITS_RUNTIME_FIXTURE:directory}});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/PASS/);assert.doesNotMatch(result.stdout+result.stderr,/DO-NOT-(?:LOG|READ)/);
});
test('server launcher stops safely without an active runtime credential before creating its child',{skip:process.platform!=='win32',timeout:10000},t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-runtime-start-'));
 t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-runtime-start-/);fs.rmSync(directory,{recursive:true,force:true,maxRetries:3})});
 fs.writeFileSync(path.join(directory,'admin-server.json'),JSON.stringify({projectRef:'example'}));
 fs.writeFileSync(path.join(directory,'server-secrets.clixml'),'DO-NOT-READ-INSTALLER');
 const result=spawnSync(process.env.KITS_PWSH_PATH||'pwsh.exe',['-NoProfile','-NonInteractive','-File',path.resolve(__dirname,'../../scripts/start-admin-server-windows.ps1'),'-SettingsDirectory',directory],{windowsHide:true,encoding:'utf8',timeout:8000});
 assert.equal(result.status,1);assert.equal(result.stderr,'');assert.match(result.stdout,/verified active runtime credential/);assert.doesNotMatch(result.stdout,/DO-NOT-READ/);
});

test('runtime readiness never substitutes the installer connection when the active credential is missing',{skip:process.platform!=='win32',timeout:10000},t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-runtime-check-'));
 t.after(()=>{assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^kits-runtime-check-/);fs.rmSync(directory,{recursive:true,force:true,maxRetries:3})});
 fs.writeFileSync(path.join(directory,'admin-server.json'),JSON.stringify({projectRef:'example'}));fs.writeFileSync(path.join(directory,'server-secrets.clixml'),'DO-NOT-READ-INSTALLER');
 const result=spawnSync(process.env.KITS_PWSH_PATH||'pwsh.exe',['-NoProfile','-NonInteractive','-File',path.resolve(__dirname,'../../scripts/check-admin-readiness-windows.ps1'),'-SettingsDirectory',directory,'-Runtime'],{windowsHide:true,encoding:'utf8',timeout:8000});
 assert.equal(result.status,1);assert.equal(result.stderr,'');assert.doesNotMatch(result.stdout,/DO-NOT-READ/);assert.equal(JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1)).ready,false);
});
