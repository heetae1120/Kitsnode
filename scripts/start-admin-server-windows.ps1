#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [string]$NodeExecutable = '')
$ErrorActionPreference = 'Stop'
function New-KitsnodeAdminServerProcessInfo {
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [string]$NodeExecutable = '')
$settingsLease=$null
try{
. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
$settingsLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $SettingsDirectory
$settings = Get-Content -LiteralPath (Join-Path $SettingsDirectory 'admin-server.json') -Raw | ConvertFrom-Json
$secrets = Import-Clixml -LiteralPath (Join-Path $SettingsDirectory 'server-secrets.clixml')
. (Join-Path $PSScriptRoot 'read-admin-runtime-credential.ps1')
$runtimeCredential = Get-KitsnodeRuntimeCredential -SettingsDirectory $SettingsDirectory -ProjectRef $settings.projectRef
if ($settings.retentionEnabled -eq $true) { throw 'Separate maintenance role required.' }
if ($NodeExecutable) {
  if (-not [IO.Path]::IsPathFullyQualified($NodeExecutable) -or -not (Test-Path -LiteralPath $NodeExecutable -PathType Leaf)) { throw 'Invalid packaged Node executable.' }
} else {
  $NodeExecutable = Join-Path $env:USERPROFILE 'node24-kits\node-v24.14.1-win-x64\node.exe'
  if (-not (Test-Path -LiteralPath $NodeExecutable)) { $NodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source }
}
$serverEntry = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\keyword-api\admin-server.mjs'))
$processInfo = [Diagnostics.ProcessStartInfo]::new($nodeExecutable)
$processInfo.UseShellExecute = $false; $processInfo.CreateNoWindow = $true
$processInfo.ArgumentList.Add($serverEntry)
foreach ($name in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGOPTIONS')) { $processInfo.Environment.Remove($name) | Out-Null }
$processInfo.Environment['KITS_ADMIN_SERVER_ENABLED'] = 'configuration_only'
$processInfo.Environment['KITS_ADMIN_REQUEST_ORIGIN'] = $settings.requestOrigin
$processInfo.Environment['KITS_ADMIN_PUBLIC_ORIGIN'] = $settings.publicOrigin
$processInfo.Environment['KITS_ADMIN_SUPABASE_REF'] = $settings.projectRef
$processInfo.Environment['KITS_ADMIN_PUBLISHABLE_KEY'] = $settings.publishableKey
$processInfo.Environment['KITS_ADMIN_ACTOR_ID'] = $settings.administratorId
$processInfo.Environment['KITS_ADMIN_SERVER_PORT'] = [string]$settings.port
$processInfo.Environment['KITS_ADMIN_TLS_CERTIFICATE_PATH'] = $settings.certificatePath
$processInfo.Environment['KITS_ADMIN_TLS_PRIVATE_KEY_PATH'] = $settings.privateKeyPath
foreach ($name in @('KITS_ADMIN_DATABASE_CA_PATH','KITS_ADMIN_DATABASE_CA_SHA256')) { $processInfo.Environment.Remove($name) | Out-Null }
$hasDatabaseCaPath = $null -ne $settings.databaseCertificatePath
$hasDatabaseCaHash = $null -ne $settings.databaseCertificateSha256
if ($hasDatabaseCaPath -ne $hasDatabaseCaHash) { throw 'Invalid DB CA configuration.' }
if ($hasDatabaseCaPath) {
  $processInfo.Environment['KITS_ADMIN_DATABASE_CA_PATH'] = [string]$settings.databaseCertificatePath
  $processInfo.Environment['KITS_ADMIN_DATABASE_CA_SHA256'] = [string]$settings.databaseCertificateSha256
}
$processInfo.Environment['KITS_ADMIN_RETENTION_ENABLED'] = 'false'
. (Join-Path $PSScriptRoot 'admin-performance-settings.ps1')
Set-KitsnodePerformanceEnvironment -ProcessInfo $processInfo -Settings $settings
$processInfo.Environment['KITS_ADMIN_PERFORMANCE_CACHE'] = Join-Path $SettingsDirectory 'performance-cache/observations.sqlite3'
if ($settings.rankObservationsEnabled -eq $true) {
  $rankIsChrome=$processInfo.Environment['KITS_ADMIN_RANK_COLLECTOR_SOURCE'] -ceq 'chrome-existing-pc-v1'
  $rankField=if($rankIsChrome){'chromeRankCollectorSecret'}else{'rankCollectorSecret'}
  $rankEnv=if($rankIsChrome){'KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET'}else{'KITS_ADMIN_RANK_COLLECTOR_SECRET'}
  if ($secrets.($rankField) -isnot [Security.SecureString]) { throw 'Protected selected rank collector source credential required.' }
  $rankSecret=$null;$rankIsolatedSecret=$null
  try {
    $rankSecret=[Net.NetworkCredential]::new('', $secrets.($rankField)).Password
    if ($rankSecret -cnotmatch '^[A-Za-z0-9_-]{43}$' -or [Convert]::ToBase64String([Convert]::FromBase64String($rankSecret.Replace('-','+').Replace('_','/')+'=')).TrimEnd('=').Replace('+','-').Replace('/','_') -cne $rankSecret) { throw 'Invalid rank collector source credential.' }
    if($rankIsChrome -and $secrets.rankCollectorSecret -is [Security.SecureString]){ $rankIsolatedSecret=[Net.NetworkCredential]::new('', $secrets.rankCollectorSecret).Password;if($rankSecret -ceq $rankIsolatedSecret){throw 'Independent Chrome rank collector credential required.'} }
    $processInfo.Environment[$rankEnv]=$rankSecret
  } finally { $rankSecret=$null;$rankIsolatedSecret=$null }
}
if ($settings.executionWorkerEnabled -eq $true) {
  . (Join-Path $PSScriptRoot 'read-admin-worker-credential.ps1')
  $workerCredential=Get-KitsnodeWorkerCredential -SettingsDirectory $SettingsDirectory -ProjectRef $settings.projectRef
  $processInfo.Environment['KITS_ADMIN_WORKER_OPERATION_ID']=$workerCredential.operationId
  $processInfo.Environment['KITS_AUTOBID_WORKER_DATABASE_URL']=[Net.NetworkCredential]::new('', $workerCredential.databaseUrl).Password
}
$processInfo.Environment['KITS_ADMIN_RUNTIME_OPERATION_ID'] = $runtimeCredential.operationId
$processInfo.Environment['KITS_AUTOBID_DATABASE_URL'] = [Net.NetworkCredential]::new('', $runtimeCredential.databaseUrl).Password
foreach ($field in @{ naverApiKey = 'KITS_NAVER_OPERATOR_API_KEY'; naverSecretKey = 'KITS_NAVER_OPERATOR_SECRET_KEY'; naverCustomerId = 'KITS_NAVER_OPERATOR_CUSTOMER_ID' }.GetEnumerator()) {
  $secureValue = $secrets.($field.Key)
  if ($secureValue -isnot [Security.SecureString]) { throw 'Invalid encrypted server configuration.' }
  $processInfo.Environment[$field.Value] = [Net.NetworkCredential]::new('', $secureValue).Password
}
return $processInfo
}finally{Close-KitsnodePublicSettingsLease $settingsLease}
}
if ($MyInvocation.InvocationName -ne '.') {
$serverProcess = $null
$launchSettingsLease=$null
try {
  . (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')
  $launchSettingsLease=Open-KitsnodePublicSettingsLease -SettingsDirectory $SettingsDirectory
  $processInfo = New-KitsnodeAdminServerProcessInfo -SettingsDirectory $SettingsDirectory -NodeExecutable $NodeExecutable
  $serverProcess = [Diagnostics.Process]::Start($processInfo)
  foreach ($secretName in @('KITS_ADMIN_RANK_COLLECTOR_SECRET','KITS_AUTOBID_DATABASE_URL','KITS_AUTOBID_WORKER_DATABASE_URL','KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID')) { $processInfo.Environment.Remove($secretName) | Out-Null }
  $serverProcess.WaitForExit(); if ($serverProcess.ExitCode -ne 0) { throw 'Administrator server startup failed.' }
} catch {
  Write-Host 'Administrator server did not start. A verified active runtime credential and ready configuration are required. No secret values are displayed.'
  exit 1
} finally {
  if ($null -ne $serverProcess) { if (-not $serverProcess.HasExited) { Stop-Process -Id $serverProcess.Id }; $serverProcess.Dispose() }
  Close-KitsnodePublicSettingsLease $launchSettingsLease
}
}
