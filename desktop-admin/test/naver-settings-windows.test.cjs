'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const repo=path.resolve(__dirname,'../..'),pwsh=process.env.KITS_PWSH_PATH||path.join(process.env.USERPROFILE||'','.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe');
function run(command,env={}){return spawnSync(pwsh,['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:30000,env:{...process.env,KITS_TEST_REPO:repo,...env}});}
function fixture(t){
 const parent=fs.realpathSync(os.tmpdir()),directory=fs.mkdtempSync(path.join(parent,'kits-naver-settings-')),settings=path.join(directory,'settings');
 t.after(()=>{const resolved=fs.realpathSync(directory);assert.equal(path.dirname(resolved),parent);assert.match(path.basename(resolved),/^kits-naver-settings-/);fs.rmSync(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
 const env={KITS_TEST_SETTINGS:settings,KITS_TEST_INSTALL:path.join(directory,'program')};
 const init=run(`$ErrorActionPreference='Stop';. (Join-Path $env:KITS_TEST_REPO 'scripts/configure-admin-windows.ps1');Initialize-KitsnodeSettingsDirectory $env:KITS_TEST_SETTINGS;
 [IO.File]::WriteAllText((Join-Path $env:KITS_TEST_SETTINGS 'admin-server.json'),'{}');[IO.File]::WriteAllText((Join-Path $env:KITS_TEST_SETTINGS 'admin-client.json'),'{}');
 [pscustomobject]@{databaseUrl=(ConvertTo-SecureString 'postgresql://fixture:PRIVATE-DB@127.0.0.1/fixture' -AsPlainText -Force);naverApiKey=(ConvertTo-SecureString 'PRIVATE-OLD-KEY' -AsPlainText -Force);naverSecretKey=(ConvertTo-SecureString 'PRIVATE-OLD-SECRET' -AsPlainText -Force);naverCustomerId=(ConvertTo-SecureString 'not-configured' -AsPlainText -Force);extra=[pscustomobject]@{retained='fixture-extra'}}|Export-Clixml -LiteralPath (Join-Path $env:KITS_TEST_SETTINGS 'server-secrets.clixml');Write-Output 'PASS'`,env);
 assert.equal(init.status,0,init.stderr);assert.equal(init.stdout.trim(),'PASS');return {directory,settings,env};
}
const load=`$ErrorActionPreference='Stop';. (Join-Path $env:KITS_TEST_REPO 'scripts/update-admin-naver-windows.ps1');$filename=Join-Path $env:KITS_TEST_SETTINGS 'server-secrets.clixml';$before=(Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash;$idle={param($install,$settings)return $true};$lease={return [IO.MemoryStream]::new()};`;
const apply=`-Directory $env:KITS_TEST_SETTINGS -InstallDirectory $env:KITS_TEST_INSTALL -ApplyChanges -PrincipalCustomerId '4561674' -InspectHost $idle -AcquireHostLease $lease`;
const windows={skip:process.platform!=='win32'};
function passed(result){assert.equal(result.status,0,result.stderr+result.stdout);assert.equal(result.stdout.trim(),'PASS');assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE|postgresql:\/\//);}

test('preview does not deserialize or decrypt a vault or create a settings guard',windows,t=>{
 const f=fixture(t);fs.writeFileSync(path.join(f.settings,'server-secrets.clixml'),'not a CliXml credential');const before=fs.readdirSync(f.settings).sort();
 const result=run(load+`$r=Invoke-KitsnodeNaverSettingsUpdate -Directory $env:KITS_TEST_SETTINGS -InstallDirectory $env:KITS_TEST_INSTALL -InspectHost $idle -AcquireHostLease {throw 'must_not_acquire'};if(-not $r.ok -or $r.phase -cne 'preview' -or $r.changesNaverSecrets){throw 'preview changed or imported vault'};Write-Output 'PASS'`,f.env);passed(result);assert.deepEqual(fs.readdirSync(f.settings).sort(),before);
});

test('replacement preserves the database credential, extra properties, public bytes and private ACL',windows,t=>{
 const f=fixture(t),publicBefore=['admin-server.json','admin-client.json'].map(name=>fs.readFileSync(path.join(f.settings,name)));
 const untouched=['runtime-secrets/active.clixml','worker-secrets/active.clixml','localhost-certificate.pem','localhost-private-key.pem','database-ca.pem'];
 const untouchedBefore=untouched.map(name=>{const target=path.join(f.settings,name);fs.mkdirSync(path.dirname(target),{recursive:true});const bytes=Buffer.from('UNTOUCHED-FIXTURE:'+name);fs.writeFileSync(target,bytes);return bytes;});
 passed(run(load+`$oldSddl=(Get-Acl -LiteralPath $filename).Sddl;$r=Invoke-KitsnodeNaverSettingsUpdate ${apply} -NewApiLicense (ConvertTo-SecureString 'PRIVATE-NEW-KEY' -AsPlainText -Force) -NewSecretKey (ConvertTo-SecureString 'PRIVATE-NEW-SECRET' -AsPlainText -Force);if(-not $r.ok -or $r.phase -cne 'naver_settings_updated'){throw $r.code};$after=Import-Clixml -LiteralPath $filename;
 if([Net.NetworkCredential]::new('', $after.databaseUrl).Password -cne 'postgresql://fixture:PRIVATE-DB@127.0.0.1/fixture' -or $after.extra.retained -cne 'fixture-extra' -or [Net.NetworkCredential]::new('', $after.naverApiKey).Password -cne 'PRIVATE-NEW-KEY' -or [Net.NetworkCredential]::new('', $after.naverSecretKey).Password -cne 'PRIVATE-NEW-SECRET' -or [Net.NetworkCredential]::new('', $after.naverCustomerId).Password -cne '4561674'){throw 'credential preservation failed'};if((Get-Acl -LiteralPath $filename).Sddl -cne $oldSddl){throw 'private acl changed'};if(@(Get-ChildItem -LiteralPath $env:KITS_TEST_SETTINGS -Filter 'naver-secrets-*.tmp').Count){throw 'temporary vault left'};Write-Output 'PASS'`,f.env));
 publicBefore.forEach((bytes,i)=>assert.deepEqual(fs.readFileSync(path.join(f.settings,['admin-server.json','admin-client.json'][i])),bytes));
 untouchedBefore.forEach((bytes,i)=>assert.deepEqual(fs.readFileSync(path.join(f.settings,untouched[i])),bytes));
});

test('explicit reuse repairs only the numeric principal ID and ignores inherited provider values',windows,t=>{
 const f=fixture(t);passed(run(load+`$r=Invoke-KitsnodeNaverSettingsUpdate ${apply} -ReuseExistingKeys;if(-not $r.ok){throw $r.code};$after=Import-Clixml -LiteralPath $filename;if([Net.NetworkCredential]::new('', $after.naverApiKey).Password -cne 'PRIVATE-OLD-KEY' -or [Net.NetworkCredential]::new('', $after.naverSecretKey).Password -cne 'PRIVATE-OLD-SECRET' -or [Net.NetworkCredential]::new('', $after.naverCustomerId).Password -cne '4561674'){throw 'inherited credentials accepted'};Write-Output 'PASS'`,{...f.env,KITS_NAVER_OPERATOR_API_KEY:'UNTRUSTED-INHERITED',KITS_NAVER_OPERATOR_SECRET_KEY:'UNTRUSTED-INHERITED',KITS_NAVER_OPERATOR_CUSTOMER_ID:'999'}));
});

test('interactive replacement asks for the customer ID separately and masks both keys',windows,t=>{
 const f=fixture(t);passed(run(load+`$calls=[Collections.Generic.List[bool]]::new();$answers=[Collections.Generic.Queue[object]]::new();$answers.Enqueue('4561674');$answers.Enqueue('N');$answers.Enqueue((ConvertTo-SecureString 'PRIVATE-NEW-KEY' -AsPlainText -Force));$answers.Enqueue((ConvertTo-SecureString 'PRIVATE-NEW-SECRET' -AsPlainText -Force));$input={param($prompt,$secure)$calls.Add([bool]$secure);return $answers.Dequeue()}.GetNewClosure();$r=Invoke-KitsnodeNaverSettingsUpdate -Directory $env:KITS_TEST_SETTINGS -InstallDirectory $env:KITS_TEST_INSTALL -ApplyChanges -InspectHost $idle -AcquireHostLease $lease -ReadInput $input;if(-not $r.ok -or $calls.Count -ne 4 -or $calls[0] -or $calls[1] -or -not $calls[2] -or -not $calls[3]){throw 'interactive secure input failed'};Write-Output 'PASS'`,f.env));
});

for(const customer of ['kitsnode','0',' 123','123 ','123\n4','12345678901234567'])test(`rejects invalid customer ID ${JSON.stringify(customer)} before credentials are read`,windows,t=>{
 const f=fixture(t);passed(run(load+`$r=Invoke-KitsnodeNaverSettingsUpdate -Directory $env:KITS_TEST_SETTINGS -InstallDirectory $env:KITS_TEST_INSTALL -ApplyChanges -PrincipalCustomerId $env:KITS_TEST_CUSTOMER -InspectHost $idle -AcquireHostLease {throw 'must_not_acquire'} -ReadInput {throw 'must_not_read'};if($r.ok -or $r.code -cne 'invalid_customer_id' -or (Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $before){throw 'invalid customer changed vault'};Write-Output 'PASS'`,{...f.env,KITS_TEST_CUSTOMER:customer}));
});

test('busy host and pending public settings prevent all prompting and vault changes',windows,t=>{
 const f=fixture(t),busy=apply.replace('-InspectHost $idle','-InspectHost {return $false}');passed(run(load+`$r=Invoke-KitsnodeNaverSettingsUpdate ${busy} -ReadInput {throw 'must_not_read'};if($r.ok -or $r.code -cne 'host_must_be_idle'){throw 'busy host accepted'};[IO.File]::WriteAllText((Join-Path $env:KITS_TEST_SETTINGS '.operations-change.json'),'pending');$r=Invoke-KitsnodeNaverSettingsUpdate ${apply} -ReadInput {throw 'must_not_read'};if($r.ok -or (Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $before){throw 'pending settings accepted'};Write-Output 'PASS'`,f.env));
});

test('a shared public settings reader blocks the exclusive Naver updater',windows,t=>{
 const f=fixture(t);passed(run(load+`$reader=Open-KitsnodePublicSettingsLease -SettingsDirectory $env:KITS_TEST_SETTINGS;try{$r=Invoke-KitsnodeNaverSettingsUpdate ${apply} -ReuseExistingKeys;if($r.ok -or $r.code -cne 'exclusive_settings_lease' -or (Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $before){throw 'reader did not block mutation'}}finally{Close-KitsnodePublicSettingsLease $reader};Write-Output 'PASS'`,f.env));
});

test('failure before replacement preserves the original vault and releases native file leases',windows,t=>{
 const f=fixture(t);passed(run(load+`$r=Invoke-KitsnodeNaverSettingsUpdate ${apply} -ReuseExistingKeys -BeforeReplace {throw 'PRIVATE-UNEXPECTED-FAILURE'};if($r.ok -or (Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $before -or @((Get-ChildItem -LiteralPath $env:KITS_TEST_SETTINGS -Filter 'naver-secrets-*.tmp')).Count){throw 'failed mutation left partial state'};$reader=Open-KitsnodePublicSettingsLease -SettingsDirectory $env:KITS_TEST_SETTINGS;Close-KitsnodePublicSettingsLease $reader;Write-Output 'PASS'`,f.env));
});

test('an outstanding target reader makes atomic replacement unconfirmed without partial writes',windows,t=>{
 const f=fixture(t);passed(run(load+`$state=[pscustomobject]@{extra=$null};$hook={$state.extra=[IO.File]::Open($filename,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)}.GetNewClosure();try{$r=Invoke-KitsnodeNaverSettingsUpdate ${apply} -ReuseExistingKeys -BeforeReplace $hook;if($r.ok -or $r.phase -cne 'change_unconfirmed' -or (Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $before){throw 'atomic failure lost original'}}finally{if($null -ne $state.extra){$state.extra.Dispose()}};Write-Output 'PASS'`,f.env));
});

test('an untrusted read grant or a hard-linked secret file is refused',windows,t=>{
 const f=fixture(t);passed(run(load+`$acl=Get-Acl -LiteralPath $filename;$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545'),'Read','Allow'));Set-Acl -LiteralPath $filename -AclObject $acl;$r=Invoke-KitsnodeNaverSettingsUpdate ${apply} -ReuseExistingKeys;if($r.ok -or (Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $before){throw 'untrusted vault accepted'};Write-Output 'PASS'`,f.env));
 const g=fixture(t);fs.linkSync(path.join(g.settings,'server-secrets.clixml'),path.join(g.directory,'alias.clixml'));passed(run(load+`$r=Invoke-KitsnodeNaverSettingsUpdate ${apply} -ReuseExistingKeys;if($r.ok){throw 'hardlink accepted'};Write-Output 'PASS'`,g.env));
});

test('inherited apply flags never make the CLI mutate a vault by default',windows,t=>{
 const f=fixture(t),filename=path.join(f.settings,'server-secrets.clixml'),before=fs.readFileSync(filename);
 const child=spawnSync(pwsh,['-NoProfile','-NonInteractive','-File',path.join(repo,'scripts/update-admin-naver-windows.ps1'),'-SettingsDirectory',f.settings,'-InstallRoot',f.env.KITS_TEST_INSTALL],{encoding:'utf8',windowsHide:true,timeout:30000,env:{...process.env,KITS_ADMIN_NAVER_APPLY:'true',KITS_NAVER_OPERATOR_CUSTOMER_ID:'999'}});
 const report=JSON.parse(child.stdout);assert.equal(report.changesNaverSecrets,false);assert.notEqual(report.phase,'naver_settings_updated');assert.deepEqual(fs.readFileSync(filename),before);assert.doesNotMatch(child.stdout+child.stderr,/PRIVATE|postgresql:\/\//);
});
