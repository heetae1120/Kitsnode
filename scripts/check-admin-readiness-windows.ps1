#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [switch]$Inventory, [switch]$Runtime, [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'check-admin-readiness-windows.cmd [-SettingsDirectory <absolute directory>] [-Inventory] [-Runtime]'; Write-Host 'Read-only DB checks only. No login, provider request, server startup or migration.'; exit 0 }

function ConvertTo-KitsnodeAdminInventory($Value) {
  # Mirror the Node contract rather than print arbitrary child-supplied names.
  $sections = [ordered]@{
    schemas = @('auth','kitsnode_member_private','kitsnode_autobid_admin','kitsnode_autobid_execution')
    tables = @('kitsnode_autobid_admin.connections','kitsnode_autobid_admin.product_targets','kitsnode_autobid_admin.preferences','kitsnode_autobid_admin.product_drafts','kitsnode_autobid_admin.operations','kitsnode_autobid_admin.request_limits','kitsnode_autobid_admin.retained_archives','kitsnode_autobid_admin.retained_entries','kitsnode_autobid_admin.member_lifecycle_blocks','kitsnode_autobid_execution.gate','kitsnode_autobid_execution.rules','kitsnode_autobid_execution.spend','kitsnode_autobid_execution.rule_approvals','kitsnode_autobid_execution.attempts','kitsnode_autobid_execution.warnings','kitsnode_autobid_execution.control_operations','kitsnode_autobid_execution.observations','kitsnode_autobid_execution.reconciliations','kitsnode_member_private.protected_admin_registry_state','kitsnode_member_private.protected_admin_subjects','kitsnode_member_private.deletion_access_blocks','kitsnode_member_private.deployment_profile','auth.users','auth.sessions')
    functions = @('kitsnode_autobid_admin.valid_preferences(jsonb)','kitsnode_autobid_admin.valid_settings(jsonb)','kitsnode_autobid_admin.valid_windows(jsonb,integer,integer)','kitsnode_autobid_admin.retain_connection(uuid,text)','kitsnode_autobid_admin.prepare_member_retention(uuid)','kitsnode_autobid_admin.purge_expired_retention()','public.kits_customer_withdraw_direct(uuid,uuid[])','public.kits_customer_withdraw_before_autobid_retention(uuid,uuid[])','public.kits_member_deletion_step(text,uuid,uuid)','kitsnode_member_private.cleanup_customer_ads_direct(uuid,uuid)','kitsnode_autobid_admin.registry_snapshot()','kitsnode_autobid_admin.subject_health(uuid)','kitsnode_autobid_admin.session_active(uuid,uuid,bigint)','kitsnode_autobid_admin.lock_registry()','kitsnode_autobid_admin.lock_subject(uuid)','kitsnode_autobid_admin.lock_session(uuid,uuid,bigint)','kitsnode_autobid_admin.lock_lifecycle(uuid)','kitsnode_autobid_admin.lifecycle_blocked(uuid)','kitsnode_autobid_admin.lock_connection(uuid)','kitsnode_autobid_admin.disconnect_connection(uuid,bigint)')
    migrations = @('20261201124325_autobid_admin_persistent_store.sql','20261201125651_autobid_persistent_execution_ledger.sql','20261201130302_autobid_member_retention_lifecycle.sql','20261201131013_autobid_attempt_reconciliation.sql','20261201144336_autobid_configuration_server_role.sql')
    roleChecks = @('configuration_role_exists','configuration_role_restricted','current_role_isolated','current_role_configuration_member')
  }
  $fields = @{ schemas=@('present','usage'); tables=@('present','columns','types','rls','select','update','insert','delete'); functions=@('present','securityDefiner','execute'); migrations=@('present'); roleChecks=@('ok') }
  $result = [ordered]@{ok=($Value.ok -is [bool] -and $Value.ok -and $Value.readOnly -is [bool] -and $Value.readOnly);readOnly=($Value.readOnly -is [bool] -and $Value.readOnly);historyAvailable=($Value.historyAvailable -is [bool] -and $Value.historyAvailable)}
  foreach ($section in $sections.Keys) {
    $result[$section] = @($sections[$section] | ForEach-Object {
      $name = $_; $items = @($Value.$section | Where-Object { $_.name -ceq $name }); $row = [ordered]@{name=$name}
      foreach ($field in $fields[$section]) { $row[$field] = ($items.Count -eq 1 -and $items[0].$field -is [bool] -and $items[0].$field -eq $true) }
      [pscustomobject]$row
    })
  }
  if (-not $result.ok) { $result.code='inventory_check_failed' }
  return [pscustomobject]$result
}
$checkProcess = $null
try {
  if (-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($SettingsDirectory)) { throw 'invalid' }
  $settings = Get-Content -LiteralPath (Join-Path $SettingsDirectory 'admin-server.json') -Raw | ConvertFrom-Json
  if ($Runtime) {
    . (Join-Path $PSScriptRoot 'read-admin-runtime-credential.ps1')
    $secrets = Get-KitsnodeRuntimeCredential -SettingsDirectory $SettingsDirectory -ProjectRef $settings.projectRef
  } else { $secrets = Import-Clixml -LiteralPath (Join-Path $SettingsDirectory 'server-secrets.clixml') }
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
  $processInfo.Environment.Remove('KITS_ADMIN_RUNTIME_OPERATION_ID') | Out-Null
  if ($Runtime) { $processInfo.Environment['KITS_ADMIN_RUNTIME_OPERATION_ID'] = $secrets.operationId }
  $processInfo.Environment.Remove('KITS_ADMIN_READINESS_INVENTORY') | Out-Null
  if ($Inventory) { $processInfo.Environment['KITS_ADMIN_READINESS_INVENTORY'] = 'metadata' }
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
  if ($Inventory) { $report.inventory = ConvertTo-KitsnodeAdminInventory $incoming.inventory }
  if (-not $ready) {
    $safeCodes = @('invalid_configuration','readiness_disabled','readiness_not_ready','database_authentication_failed','database_dns_failed','database_connection_failed','database_tls_failed','readiness_check_failed')
    $report.code = if ($incoming.code -is [string] -and $incoming.code -cin $safeCodes) { $incoming.code } else { 'readiness_check_failed' }
  }
  Write-Output ($report | ConvertTo-Json -Depth 6 -Compress)
  if ($ready) { exit 0 } else { exit 1 }
} catch {
  Write-Host 'Readiness check failed. Check local configuration and DB connectivity. No secret values are displayed.'
  Write-Output '{"ready":false,"checks":[],"code":"readiness_check_failed"}'
  exit 1
} finally {
  if ($null -ne $checkProcess) { if (-not $checkProcess.HasExited) { $checkProcess.Kill() }; $checkProcess.Dispose() }
}
