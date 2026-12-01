'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {validateConfig}=require('../configured-main.cjs');
test('Windows setup writes scoped local TLS and DPAPI secrets without any network',{skip:process.platform!=='win32',timeout:30000},t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'kits-setup-fixture-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const script=path.resolve(__dirname,'../../scripts/configure-admin-windows.ps1');
 const command=`$ErrorActionPreference='Stop'; . $env:KITS_SETUP_SCRIPT; $db=ConvertTo-SecureString 'postgresql://fixture:FIXTURE-DATABASE-SECRET@127.0.0.1/never-contacted' -AsPlainText -Force; $api=ConvertTo-SecureString 'FIXTURE-API-SECRET' -AsPlainText -Force; Write-KitsnodeAdminSettings -Directory $env:KITS_SETUP_DIRECTORY -ProjectRef 'example' -PublishableKey 'sb_publishable_abcdefghij' -AdministratorId '11111111-1111-4111-8111-111111111111' -DatabaseUrl $db -NaverApiKey $api -NaverSecretKey $api -NaverCustomerId $api; $stored=Import-Clixml -LiteralPath (Join-Path $env:KITS_SETUP_DIRECTORY 'server-secrets.clixml'); if ([Net.NetworkCredential]::new('', $stored.naverApiKey).Password -ne 'FIXTURE-API-SECRET') { throw 'DPAPI roundtrip failed' }; Write-Output 'PASS'`;
 const result=spawnSync(process.env.KITS_PWSH_PATH||'pwsh.exe',['-NoProfile','-NonInteractive','-Command',command],{env:{...process.env,KITS_SETUP_SCRIPT:script,KITS_SETUP_DIRECTORY:directory},encoding:'utf8',windowsHide:true});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/PASS/);
 const client=JSON.parse(fs.readFileSync(path.join(directory,'admin-client.json'),'utf8'));assert.equal(validateConfig(client).serverOrigin,'https://127.0.0.1:8790');
 for(const filename of ['admin-client.json','admin-server.json','server-secrets.clixml']){const text=fs.readFileSync(path.join(directory,filename),'utf8');assert.equal(text.includes('FIXTURE-API-SECRET'),false);assert.equal(text.includes('FIXTURE-DATABASE-SECRET'),false);}
 assert.equal(fs.existsSync(path.join(directory,'localhost-private-key.pem')),true);
});
