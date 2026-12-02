#requires -Version 7.0
param(
 [string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),
 [string]$InstallRoot=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'),
 [switch]$Apply,[switch]$KeepExistingKeys,[string]$CustomerId,[Alias('?')][switch]$Help
)
$ErrorActionPreference='Stop'
if($Help){Write-Output 'update-admin-naver-windows.cmd [-Apply [-KeepExistingKeys] [-CustomerId <numeric SearchAd customer ID>]]';Write-Output 'Default preview never imports the vault. Apply requires a stopped app and disabled login task. Only the three Naver fields are replaced; database and public settings are preserved.';return}
. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
. (Join-Path $PSScriptRoot 'autostart-common.ps1')

function Assert-KitsnodeNaverSettingsPrivate {
 param([string]$Path,[switch]$Directory)
 Assert-KitsnodeSettingsPath -Path $Path -Directory:$Directory
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $acl=Get-Acl -LiteralPath $Path
 if($acl.Owner -cne $sid.Translate([Security.Principal.NTAccount]).Value -or ($Directory -and -not $acl.AreAccessRulesProtected)){throw 'private_settings_required'}
 foreach($rule in $acl.Access){if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin @($sid.Value,'S-1-5-18')){throw 'private_settings_required'}}
 if(-not $Directory){$item=Get-Item -LiteralPath $Path -Force;if($item.Length -lt 1 -or $item.Length -gt 65536 -or $item.LinkType -eq 'HardLink'){throw 'invalid_secret_file'}}
}
function Get-KitsnodeNaverSettingsHostIdle {
 param([string]$InstallDirectory,[string]$SettingsDirectory)
 try{
  foreach($process in @(Get-CimInstance Win32_Process -ErrorAction Stop)){
   if($process.ProcessId -eq $PID){continue}
   $name=[string]$process.Name
   if($name -ieq 'KitsnodeAdmin.exe'){return $false}
   if($name -notmatch '^(node|electron|pwsh|powershell)\.exe$'){continue}
   $command=[string]$process.CommandLine;$executable=[string]$process.ExecutablePath
   if(-not $command -or -not $executable){return $false}
   if($command -match '(admin-server\.mjs|run-admin-installed-windows\.ps1|run-admin-autostart-windows\.ps1|run-installed-autostart-windows\.ps1|start-admin-server-windows\.ps1)'){return $false}
  }
  $service=New-Object -ComObject Schedule.Service;$service.Connect()
  foreach($task in @($service.GetFolder('\').GetTasks(1))){if($task.Name -like 'KitsnodeAdmin*'){if($task.Enabled -or (Get-KitsnodeAutostartNativeActivity $task).running){return $false}}}
  return $true
 }catch{return $false}
}
function Open-KitsnodeNaverSettingsHostLease {
 if(-not('KitsnodeAutostartJob' -as [type])){Add-Type -Path (Join-Path $PSScriptRoot 'autostart-job.cs')}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $identity=([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($sid)))).Substring(0,16).ToLowerInvariant()
 return [KitsnodeAutostartJob]::new($identity)
}
function Test-KitsnodeNaverSecureField {
 param($Value)
 if($Value -isnot [Security.SecureString] -or $Value.Length -lt 1 -or $Value.Length -gt 4096){return $false}
 $plain=$null
 try{$plain=[Net.NetworkCredential]::new('', $Value).Password;return $plain -cmatch '\A[\x21-\x7e]{1,4096}\z'}finally{$plain=$null}
}
function Invoke-KitsnodeNaverSettingsUpdate {
 param([string]$Directory,[string]$InstallDirectory,[switch]$ApplyChanges,[switch]$ReuseExistingKeys,[string]$PrincipalCustomerId,
  [Security.SecureString]$NewApiLicense,[Security.SecureString]$NewSecretKey,
  [scriptblock]$InspectHost,[scriptblock]$AcquireHostLease,[scriptblock]$ReadInput,[scriptblock]$BeforeReplace)
 $guard=$null;$hostLease=$null;$originalHandle=$null;$temporary=$null;$replacing=$false;$stage='local_settings'
 $report=[ordered]@{ok=$false;phase='blocked';code='local_settings';changesDatabase=$false;changesPublicSettings=$false;startsProgram=$false;changesNaverSecrets=$false}
 try{
  if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory) -or [IO.Path]::GetFullPath($Directory) -cne $Directory -or -not [IO.Path]::IsPathFullyQualified($InstallDirectory)){throw 'invalid_settings_directory'}
  Assert-KitsnodeNaverSettingsPrivate -Path $Directory -Directory
  $filename=Join-Path $Directory 'server-secrets.clixml'
  Assert-KitsnodeNaverSettingsPrivate $filename
  foreach($name in @('admin-server.json','admin-client.json')){Assert-KitsnodeSettingsPath (Join-Path $Directory $name)}
  if(Test-Path -LiteralPath (Join-Path $Directory '.operations-change.json')){throw 'settings_change_unconfirmed'}
  $stage='host_must_be_idle'
  if($null -eq $InspectHost){$InspectHost={param($install,$settings)Get-KitsnodeNaverSettingsHostIdle -InstallDirectory $install -SettingsDirectory $settings}}
  $idle=& $InspectHost $InstallDirectory $Directory
  if($idle -isnot [bool] -or -not $idle){throw 'host_must_be_idle'}
  if(-not $ApplyChanges){$report.ok=$true;$report.phase='preview';$report.code='ready_for_naver_settings';return [pscustomobject]$report}
  if($PrincipalCustomerId -and $PrincipalCustomerId -cnotmatch '\A[1-9][0-9]{0,15}\z'){$stage='invalid_customer_id';throw 'invalid_customer_id'}
  $stage='exclusive_settings_lease'
  $guardPath=Join-Path $Directory '.operations.guard';if(Test-Path -LiteralPath $guardPath){Assert-KitsnodeSettingsPath $guardPath}
  $guard=[IO.File]::Open($guardPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::Read)
  if($null -eq $AcquireHostLease){$AcquireHostLease={Open-KitsnodeNaverSettingsHostLease}}
  $hostLease=& $AcquireHostLease
  if($null -eq $hostLease){throw 'host_lease_required'}
  $idle=& $InspectHost $InstallDirectory $Directory;if($idle -isnot [bool] -or -not $idle){$stage='host_must_be_idle';throw 'host_must_be_idle'}
  $stage='read_existing_vault'
  $originalHandle=[IO.File]::Open($filename,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  $originalHash=(Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash
  $value=Import-Clixml -LiteralPath $filename
  if($value.databaseUrl -isnot [Security.SecureString] -or $value.databaseUrl.Length -lt 1){throw 'existing_database_secret_required'}
  if($null -eq $ReadInput){$ReadInput={param($prompt,$secure)if($secure){return Read-Host $prompt -AsSecureString};return Read-Host $prompt}}
  $stage='input_required'
  if(-not $PrincipalCustomerId){$PrincipalCustomerId=& $ReadInput 'kitsnode 네이버 운영 계정의 검색광고 고객 ID (숫자, 네이버 아이디가 아님)' $false}
  if($PrincipalCustomerId -isnot [string] -or $PrincipalCustomerId -cnotmatch '\A[1-9][0-9]{0,15}\z'){$stage='invalid_customer_id';throw 'invalid_customer_id'}
  if(-not $ReuseExistingKeys -and $null -eq $NewApiLicense -and $null -eq $NewSecretKey -and (Test-KitsnodeNaverSecureField $value.naverApiKey) -and (Test-KitsnodeNaverSecureField $value.naverSecretKey)){
   $choice=& $ReadInput '기존 API 라이선스와 비밀키가 kitsnode 네이버 계정 발급분이면 Y, 새로 입력하려면 N (Y/N)' $false
   if($choice -ceq 'Y' -or $choice -ceq 'y'){$ReuseExistingKeys=$true}elseif($choice -cne 'N' -and $choice -cne 'n'){throw 'explicit_key_choice_required'}
  }
  if($ReuseExistingKeys){$NewApiLicense=$value.naverApiKey;$NewSecretKey=$value.naverSecretKey}
  else{
   if($null -eq $NewApiLicense){$NewApiLicense=& $ReadInput 'kitsnode 네이버 검색광고 API 라이선스 (화면에 표시되지 않음)' $true}
   if($null -eq $NewSecretKey){$NewSecretKey=& $ReadInput 'kitsnode 네이버 검색광고 API 비밀키 (화면에 표시되지 않음)' $true}
  }
  $stage='invalid_naver_credentials'
  if(-not(Test-KitsnodeNaverSecureField $NewApiLicense) -or -not(Test-KitsnodeNaverSecureField $NewSecretKey)){throw 'invalid_naver_credentials'}
  $customerSecure=ConvertTo-SecureString $PrincipalCustomerId -AsPlainText -Force
  foreach($entry in @(@('naverApiKey',$NewApiLicense),@('naverSecretKey',$NewSecretKey),@('naverCustomerId',$customerSecure))){
   if($null -eq $value.PSObject.Properties[$entry[0]]){$value|Add-Member NoteProperty $entry[0] $entry[1]}else{$value.PSObject.Properties[$entry[0]].Value=$entry[1]}
  }
  $stage='write_private_temporary'
  $temporary=Join-Path $Directory ('naver-secrets-'+[Guid]::NewGuid().ToString('N')+'.tmp')
  $xml=[Management.Automation.PSSerializer]::Serialize($value,12);$bytes=[Text.UTF8Encoding]::new($false).GetBytes($xml);$xml=$null
  $stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose();[Array]::Clear($bytes,0,$bytes.Length)}
  Assert-KitsnodeNaverSettingsPrivate $temporary
  $expectedHash=(Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash
  $stage='settings_changed'
  if($null -ne $BeforeReplace){$null=& $BeforeReplace}
  $idle=& $InspectHost $InstallDirectory $Directory;if($idle -isnot [bool] -or -not $idle){$stage='host_must_be_idle';throw 'host_must_be_idle'}
  $originalHandle.Dispose();$originalHandle=$null
  Assert-KitsnodeNaverSettingsPrivate $filename
  if((Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $originalHash){throw 'secret_file_changed'}
  $stage='atomic_replace';$replacing=$true
  # PowerShell coerces ordinary $null to an empty string for this string
  # argument. NullString preserves .NET's explicit "no backup file" contract.
  [IO.File]::Replace($temporary,$filename,[NullString]::Value);$temporary=$null
  $stage='replacement_verification'
  Assert-KitsnodeNaverSettingsPrivate $filename
  if((Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $expectedHash){throw 'replacement_unconfirmed'}
  $report.ok=$true;$report.phase='naver_settings_updated';$report.code='naver_settings_updated';$report.changesNaverSecrets=$true
  return [pscustomobject]$report
 }catch{
  $report.code=$stage
  if($replacing){$report.phase='change_unconfirmed';$report.code='naver_settings_change_unconfirmed';$report.changesNaverSecrets=$true}
  return [pscustomobject]$report
 }finally{
  if($null -ne $originalHandle){$originalHandle.Dispose()}
  if($temporary -and [IO.Path]::GetDirectoryName($temporary) -ceq $Directory -and [IO.Path]::GetFileName($temporary) -cmatch '^naver-secrets-[a-f0-9]{32}\.tmp$'){try{[IO.File]::Delete($temporary)}catch{}}
  if($null -ne $hostLease){$hostLease.Dispose()};if($null -ne $guard){$guard.Dispose()}
  $NewApiLicense=$null;$NewSecretKey=$null;$value=$null
 }
}
if($MyInvocation.InvocationName -ne '.'){
 $report=Invoke-KitsnodeNaverSettingsUpdate -Directory $SettingsDirectory -InstallDirectory $InstallRoot -ApplyChanges:$Apply -ReuseExistingKeys:$KeepExistingKeys -PrincipalCustomerId $CustomerId
 Write-Output ($report|ConvertTo-Json -Compress);exit $(if($report.ok){0}else{1})
}
