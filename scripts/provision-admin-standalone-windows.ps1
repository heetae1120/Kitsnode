#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [switch]$Apply, [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'provision-admin-standalone-windows.cmd [-SettingsDirectory <directory>] [-Apply]'; Write-Host 'Default: read-only dry run for a new standalone project. -Apply is a separate deployment step for a reviewed bundle.'; return }

function ConvertTo-KitsnodeStandaloneProvisionReport {
  param($Value, [int]$ChildExitCode = 1, [switch]$ApplyChanges)
  $checkIds = @('new_project_empty','auth_contract','installer_capable','administrator_healthy')
  $sourceNames = @('keyword-api/sql/autobid-standalone-bootstrap.sql','supabase/migrations/20261201124325_autobid_admin_persistent_store.sql','supabase/migrations/20261201125651_autobid_persistent_execution_ledger.sql','supabase/migrations/20261201130302_autobid_member_retention_lifecycle.sql','supabase/migrations/20261201131013_autobid_attempt_reconciliation.sql','supabase/migrations/20261201144336_autobid_configuration_server_role.sql')
  $phases = @('disabled','blocked','failed','dry_run','applied')
  $safeCodes = @('invalid_configuration','standalone_provision_disabled','standalone_prerequisites_missing','standalone_provision_failed')
  $phase = if ($Value.phase -is [string] -and $Value.phase -cin $phases) { $Value.phase } else { 'failed' }
  if (($phase -ceq 'applied' -and -not $ApplyChanges) -or ($phase -ceq 'dry_run' -and $ApplyChanges)) { $phase='failed' }
  $checks = @($checkIds | ForEach-Object { $id=$_; $items=@($Value.checks | Where-Object { $_.id -ceq $id }); [pscustomobject]@{id=$id;ok=($items.Count -eq 1 -and $items[0].ok -is [bool] -and $items[0].ok -eq $true)} })
  $manifest = @($sourceNames | ForEach-Object {
    $source=$_; $items=@($Value.manifest | Where-Object { $_.source -ceq $source })
    if ($items.Count -eq 1 -and $items[0].sha256 -is [string] -and $items[0].sha256 -cmatch '^[a-f0-9]{64}$') { [pscustomobject]@{source=$source;sha256=$items[0].sha256} }
  })
  $expectedPhase = if ($ApplyChanges) { 'applied' } else { 'dry_run' }
  $ok = $Value.ok -is [bool] -and $Value.ok -eq $true -and $phase -ceq $expectedPhase -and $ChildExitCode -eq 0 -and @($checks | Where-Object { -not $_.ok }).Count -eq 0 -and $manifest.Count -eq $sourceNames.Count
  $report = [ordered]@{ok=$ok;phase=$phase;checks=$checks;manifest=$manifest}
  if (-not $ok) { $report.code = if ($Value.code -is [string] -and $Value.code -cin $safeCodes) { $Value.code } else { 'standalone_provision_failed' } }
  return [pscustomobject]$report
}

function New-KitsnodeStandaloneProcessInfo {
  param([string]$Directory, [switch]$ApplyChanges)
  if (-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory)) { throw 'invalid_local_settings' }
  $directoryInfo = Get-Item -LiteralPath $Directory -Force
  if (-not $directoryInfo.PSIsContainer -or ($directoryInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'invalid_local_settings' }
  $settingsPath = Join-Path $Directory 'admin-server.json'
  $secretsPath = Join-Path $Directory 'server-secrets.clixml'
  foreach ($file in @($settingsPath, $secretsPath)) {
    $info = Get-Item -LiteralPath $file -Force
    if ($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $info.Length -lt 1 -or $info.Length -gt 65536) { throw 'invalid_local_settings' }
  }
  $settings = [IO.File]::ReadAllText($settingsPath) | ConvertFrom-Json
  $stored = Import-Clixml -LiteralPath $secretsPath
  if ($stored.databaseUrl -isnot [Security.SecureString] -or $stored.databaseUrl.Length -eq 0) { throw 'invalid_local_settings' }
  $nodeExecutable = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../runtime/node/node.exe'))
  if (-not (Test-Path -LiteralPath $nodeExecutable -PathType Leaf)) {
    $nodeExecutable = Join-Path $env:USERPROFILE 'node24-kits\node-v24.14.1-win-x64\node.exe'
    if (-not (Test-Path -LiteralPath $nodeExecutable -PathType Leaf)) { $nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source }
  }
  $entry = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'provision-admin-standalone.mjs'))
  $processInfo = [Diagnostics.ProcessStartInfo]::new($nodeExecutable)
  $processInfo.UseShellExecute = $false; $processInfo.CreateNoWindow = $true
  $processInfo.RedirectStandardOutput = $true; $processInfo.RedirectStandardError = $true
  $processInfo.ArgumentList.Add($entry)
  foreach ($name in @('KITS_NAVER_OPERATOR_API_KEY','KITS_NAVER_OPERATOR_SECRET_KEY','KITS_NAVER_OPERATOR_CUSTOMER_ID','NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','KITS_ADMIN_SERVER_ENABLED','KITS_ADMIN_RETENTION_ENABLED','KITS_ADMIN_READINESS_ENABLED','KITS_ADMIN_READINESS_INVENTORY','KITS_ADMIN_STANDALONE_ENABLED','KITS_ADMIN_STANDALONE_APPLY','KITS_ADMIN_DATABASE_CA_PATH','KITS_ADMIN_DATABASE_CA_SHA256','PGPASSWORD','DATABASE_URL')) { $processInfo.Environment.Remove($name) | Out-Null }
  $processInfo.Environment['KITS_ADMIN_STANDALONE_ENABLED'] = 'new_project'
  if ($ApplyChanges) { $processInfo.Environment['KITS_ADMIN_STANDALONE_APPLY'] = 'reviewed_new_project' }
  $processInfo.Environment['KITS_ADMIN_REQUEST_ORIGIN'] = $settings.requestOrigin
  $processInfo.Environment['KITS_ADMIN_PUBLIC_ORIGIN'] = $settings.publicOrigin
  $processInfo.Environment['KITS_ADMIN_SUPABASE_REF'] = $settings.projectRef
  $processInfo.Environment['KITS_ADMIN_PUBLISHABLE_KEY'] = $settings.publishableKey
  $processInfo.Environment['KITS_ADMIN_ACTOR_ID'] = $settings.administratorId
  $processInfo.Environment['KITS_ADMIN_SERVER_PORT'] = [string]$settings.port
  $processInfo.Environment['KITS_ADMIN_TLS_CERTIFICATE_PATH'] = $settings.certificatePath
  $processInfo.Environment['KITS_ADMIN_TLS_PRIVATE_KEY_PATH'] = $settings.privateKeyPath
  $hasCaPath = $null -ne $settings.databaseCertificatePath
  $hasCaHash = $null -ne $settings.databaseCertificateSha256
  if ($hasCaPath -ne $hasCaHash) { throw 'invalid_local_settings' }
  if ($hasCaPath) {
    $processInfo.Environment['KITS_ADMIN_DATABASE_CA_PATH'] = [string]$settings.databaseCertificatePath
    $processInfo.Environment['KITS_ADMIN_DATABASE_CA_SHA256'] = [string]$settings.databaseCertificateSha256
  }
  $processInfo.Environment['KITS_AUTOBID_DATABASE_URL'] = [Net.NetworkCredential]::new('', $stored.databaseUrl).Password
  return $processInfo
}

function Invoke-KitsnodeStandaloneProvision {
  param([string]$Directory, [switch]$ApplyChanges)
  $child = $null
  try {
    $processInfo = New-KitsnodeStandaloneProcessInfo -Directory $Directory -ApplyChanges:$ApplyChanges
    if (-not ('KitsnodeStandaloneCapture' -as [type])) {
      Add-Type -TypeDefinition @'
using System.IO;
using System.Text;
using System.Threading.Tasks;
public static class KitsnodeStandaloneCapture {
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
    $child = [Diagnostics.Process]::Start($processInfo)
    $processInfo.Environment.Remove('KITS_AUTOBID_DATABASE_URL') | Out-Null
    $stdoutTask = [KitsnodeStandaloneCapture]::ReadAsync($child.StandardOutput, 16384)
    $stderrTask = [KitsnodeStandaloneCapture]::ReadAsync($child.StandardError, 0)
    if (-not $child.WaitForExit(45000)) { $child.Kill(); throw 'child_timeout' }
    $drains = [Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdoutTask,$stderrTask))
    if (-not $drains.Wait(5000)) { throw 'drain_timeout' }
    $raw = $stdoutTask.GetAwaiter().GetResult()
    if ([string]::IsNullOrWhiteSpace($raw)) { throw 'invalid_report' }
    $incoming = $raw | ConvertFrom-Json
    $raw = $null
    $result = ConvertTo-KitsnodeStandaloneProvisionReport -Value $incoming -ChildExitCode $child.ExitCode -ApplyChanges:$ApplyChanges
    Write-Output ($result | ConvertTo-Json -Depth 5 -Compress)
    return $(if ($result.ok) { 0 } else { 1 })
  } catch {
    Write-Output '{"ok":false,"phase":"failed","code":"standalone_provision_failed","checks":[],"manifest":[]}'
    return 1
  } finally {
    if ($null -ne $child) { if (-not $child.HasExited) { $child.Kill() }; $child.Dispose() }
  }
}

if ($MyInvocation.InvocationName -ne '.') {
  Write-Host $(if ($Apply) { 'Applying the reviewed standalone project bundle. No login or advertising requests.' } else { 'Read-only standalone project dry run. No schema changes, login or advertising requests.' })
  $output = @(Invoke-KitsnodeStandaloneProvision -Directory $SettingsDirectory -ApplyChanges:$Apply)
  $exitCode = $output[-1]
  foreach ($item in $output[0..($output.Count-2)]) { Write-Output $item }
  exit $exitCode
}
