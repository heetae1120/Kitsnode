#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'verify-admin-installation-windows.cmd [-SettingsDirectory <directory>]'; Write-Host 'Read-only installation verification. No activation, migration, login or advertising request.'; return }
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory

function ConvertTo-KitsnodeInstallationVerificationReport {
  param($Value, [int]$ChildExitCode = 1)
  $ids = @('database_read_only','profile_manifest','designated_administrator','administrator_disabled','execution_disabled','configuration_role_restricted','execution_unused')
  $checks = [ordered]@{}
  foreach ($id in $ids) {
    $properties = @($Value.checks.PSObject.Properties | Where-Object { $_.Name -ceq $id })
    $checks[$id] = $properties.Count -eq 1 -and $properties[0].Value -is [bool] -and $properties[0].Value -eq $true
  }
  $ok = $Value.ok -is [bool] -and $Value.ok -eq $true -and $Value.phase -ceq 'verified' -and $ChildExitCode -eq 0 -and @($checks.Values | Where-Object { -not $_ }).Count -eq 0
  $phase = if ($ok) { 'verified' } elseif ($Value.phase -ceq 'blocked') { 'blocked' } else { 'failed' }
  $report = [ordered]@{ok=$ok;phase=$phase;checks=$checks}
  if (-not $ok) { $report.code = if ($phase -ceq 'blocked') { 'installation_verification_not_ready' } else { 'installation_verification_failed' } }
  return [pscustomobject]$report
}

function Invoke-KitsnodeInstallationVerification {
  param([string]$Directory)
  $child = $null
  try {
    # Reuse the existing DB-only DPAPI loader, then replace the fixed entry and
    # explicitly discard every provisioning switch before starting the child.
    $info = New-KitsnodeStandaloneProcessInfo -Directory $Directory
    $info.ArgumentList.Clear()
    $info.ArgumentList.Add((Join-Path $PSScriptRoot 'verify-admin-installation.mjs'))
    foreach ($name in @('KITS_ADMIN_STANDALONE_ENABLED','KITS_ADMIN_STANDALONE_APPLY','KITS_ADMIN_INSTALLATION_VERIFY')) { $info.Environment.Remove($name) | Out-Null }
    $info.Environment['KITS_ADMIN_INSTALLATION_VERIFY'] = 'read_only'
    if (-not ('KitsnodeInstallationCapture' -as [type])) {
      Add-Type -TypeDefinition @'
using System.IO;
using System.Text;
using System.Threading.Tasks;
public static class KitsnodeInstallationCapture {
  public static async Task<string> ReadAsync(StreamReader reader, int limit) {
    var buffer = new char[4096]; var result = new StringBuilder(); bool overflow = false; int count;
    while ((count = await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0) {
      if (!overflow && count <= limit - result.Length) result.Append(buffer, 0, count); else overflow = true;
    }
    return overflow ? null : result.ToString();
  }
}
'@
    }
    $child = [Diagnostics.Process]::Start($info)
    $info.Environment.Remove('KITS_AUTOBID_DATABASE_URL') | Out-Null
    $stdoutTask = [KitsnodeInstallationCapture]::ReadAsync($child.StandardOutput,16384)
    $stderrTask = [KitsnodeInstallationCapture]::ReadAsync($child.StandardError,0)
    if (-not $child.WaitForExit(20000)) { $child.Kill(); throw 'child_timeout' }
    $drains = [Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($stdoutTask,$stderrTask))
    if (-not $drains.Wait(5000)) { throw 'drain_timeout' }
    $raw = $stdoutTask.GetAwaiter().GetResult()
    if ([string]::IsNullOrWhiteSpace($raw)) { throw 'invalid_report' }
    $incoming = $raw | ConvertFrom-Json
    $raw = $null
    $report = ConvertTo-KitsnodeInstallationVerificationReport -Value $incoming -ChildExitCode $child.ExitCode
    Write-Output ($report | ConvertTo-Json -Depth 4 -Compress)
    return $(if ($report.ok) { 0 } else { 1 })
  } catch {
    Write-Output '{"ok":false,"phase":"failed","checks":{},"code":"installation_verification_failed"}'
    return 1
  } finally { if ($null -ne $child) { if (-not $child.HasExited) { $child.Kill() }; $child.Dispose() } }
}

if ($MyInvocation.InvocationName -ne '.') {
  Write-Host 'Read-only installation verification. No activation, schema changes, login or advertising requests.'
  $output = @(Invoke-KitsnodeInstallationVerification -Directory $SettingsDirectory)
  $exitCode = $output[-1]
  foreach ($item in $output[0..($output.Count-2)]) { Write-Output $item }
  exit $exitCode
}
