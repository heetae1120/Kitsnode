#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'check-admin-readiness-windows.cmd [-SettingsDirectory <absolute directory>]'; Write-Host 'Read-only DB checks only. No login, provider request, server startup or migration.'; exit 0 }
$checkProcess = $null
try {
  if (-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($SettingsDirectory)) { throw 'invalid' }
  $settings = Get-Content -LiteralPath (Join-Path $SettingsDirectory 'admin-server.json') -Raw | ConvertFrom-Json
  $secrets = Import-Clixml -LiteralPath (Join-Path $SettingsDirectory 'server-secrets.clixml')
  if ($secrets.databaseUrl -isnot [Security.SecureString] -or $secrets.databaseUrl.Length -eq 0) { throw 'invalid' }
  $nodeExecutable = Join-Path $env:USERPROFILE 'node24-kits\node-v24.14.1-win-x64\node.exe'
  if (-not (Test-Path -LiteralPath $nodeExecutable)) { $nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source }
  $entry = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'check-admin-readiness.mjs'))
  $processInfo = [Diagnostics.ProcessStartInfo]::new($nodeExecutable)
  $processInfo.UseShellExecute = $false; $processInfo.CreateNoWindow = $true
  $processInfo.RedirectStandardOutput = $true; $processInfo.RedirectStandardError = $true
  $processInfo.ArgumentList.Add($entry)
  # Only the DB credential is decrypted into the child environment. Naver
  # credentials are never decrypted or forwarded by this command.
  foreach ($name in @('KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID','NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED')) { $processInfo.Environment.Remove($name) | Out-Null }
  $processInfo.Environment['KITS_ADMIN_READINESS_ENABLED'] = 'read_only'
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
  if ($hasDatabaseCaPath -ne $hasDatabaseCaHash) { throw 'invalid_database_ca' }
  if ($hasDatabaseCaPath) {
    $processInfo.Environment['KITS_ADMIN_DATABASE_CA_PATH'] = [string]$settings.databaseCertificatePath
    $processInfo.Environment['KITS_ADMIN_DATABASE_CA_SHA256'] = [string]$settings.databaseCertificateSha256
  }
  $processInfo.Environment['KITS_ADMIN_RETENTION_ENABLED'] = 'false'
  $processInfo.Environment['KITS_AUTOBID_DATABASE_URL'] = [Net.NetworkCredential]::new('', $secrets.databaseUrl).Password
  # Drain both streams concurrently and keep at most 16 KiB of stdout. Raw
  # stderr is discarded; it can contain credentials in unexpected failures.
  if (-not ('KitsnodeReadinessCapture' -as [type])) {
    Add-Type -TypeDefinition @'
using System.IO;
using System.Text;
using System.Threading.Tasks;
public static class KitsnodeReadinessCapture {
  public static async Task<string> ReadAsync(StreamReader reader, int limit) {
    var buffer = new char[4096];
    var result = new StringBuilder();
    bool overflow = false;
    int count;
    while ((count = await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0) {
      if (!overflow && count <= limit - result.Length) result.Append(buffer, 0, count);
      else overflow = true;
    }
    return overflow ? null : result.ToString();
  }
}
'@
  }
  Write-Host 'DB read-only readiness inspection. No login, advertising requests or DB changes.'
  $checkProcess = [Diagnostics.Process]::Start($processInfo)
  $processInfo.Environment.Remove('KITS_AUTOBID_DATABASE_URL') | Out-Null
  $stdoutTask = [KitsnodeReadinessCapture]::ReadAsync($checkProcess.StandardOutput, 16384)
  $stderrTask = [KitsnodeReadinessCapture]::ReadAsync($checkProcess.StandardError, 0)
  if (-not $checkProcess.WaitForExit(20000)) { $checkProcess.Kill(); throw 'timeout' }
  $captureTasks = [Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdoutTask, $stderrTask))
  if (-not $captureTasks.Wait(5000)) { throw 'capture_timeout' }
  $rawReport = $stdoutTask.GetAwaiter().GetResult()
  if ([string]::IsNullOrWhiteSpace($rawReport)) { throw 'invalid_report' }
  $incoming = $rawReport | ConvertFrom-Json
  $rawReport = $null
  $checkIds = @('database_read_only','schema_contract','server_role_isolated','server_privileges','administrator_active','execution_disabled')
  $checks = @($checkIds | ForEach-Object { $id = $_; $item = @($incoming.checks | Where-Object { $_.id -ceq $id }); [pscustomobject]@{ id=$id; ok=($item.Count -eq 1 -and $item[0].ok -is [bool] -and $item[0].ok -eq $true) } })
  $ready = $incoming.ready -is [bool] -and $incoming.ready -eq $true -and @($checks | Where-Object { -not $_.ok }).Count -eq 0 -and $checkProcess.ExitCode -eq 0
  $report = [ordered]@{ ready=$ready; checks=$checks }
  if (-not $ready) {
    $safeCodes = @('invalid_configuration','readiness_disabled','readiness_not_ready','database_authentication_failed','database_dns_failed','database_connection_failed','database_tls_failed','readiness_check_failed')
    $report.code = if ($incoming.code -is [string] -and $incoming.code -cin $safeCodes) { $incoming.code } else { 'readiness_check_failed' }
  }
  Write-Output ($report | ConvertTo-Json -Depth 4 -Compress)
  if ($ready) { exit 0 } else { exit 1 }
} catch {
  Write-Host 'Readiness check failed. Check local configuration and DB connectivity. No secret values are displayed.'
  Write-Output '{"ready":false,"checks":[],"code":"readiness_check_failed"}'
  exit 1
} finally {
  if ($null -ne $checkProcess) { if (-not $checkProcess.HasExited) { $checkProcess.Kill() }; $checkProcess.Dispose() }
}
