# Main-process helper only. Returns a SecureString; never prints a database URL.
function Get-KitsnodeRuntimeCredential {
  param([string]$SettingsDirectory, [string]$ProjectRef)
  if (-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($SettingsDirectory) -or $ProjectRef -cnotmatch '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$') { throw 'runtime_credential_unavailable' }
  $runtimeDirectory = Join-Path $SettingsDirectory 'runtime-secrets'
  $activePath = Join-Path $runtimeDirectory 'active.clixml'
  if (Test-Path -LiteralPath (Join-Path $runtimeDirectory 'pending.clixml')) { throw 'runtime_credential_pending' }
  $currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $allowed = @($currentSid.Value, 'S-1-5-18')
  foreach ($target in @($SettingsDirectory, $runtimeDirectory, $activePath)) {
    $info = Get-Item -LiteralPath $target -Force -ErrorAction Stop
    if (($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($target -eq $activePath -and ($info.PSIsContainer -or $info.Length -lt 1 -or $info.Length -gt 65536))) { throw 'runtime_credential_unavailable' }
    $acl = Get-Acl -LiteralPath $target
    if ($acl.Owner -cne $currentSid.Translate([Security.Principal.NTAccount]).Value -or ($info.PSIsContainer -and -not $acl.AreAccessRulesProtected)) { throw 'runtime_credential_unavailable' }
    foreach ($rule in $acl.Access) { if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed) { throw 'runtime_credential_unavailable' } }
  }
  if (Get-ChildItem -LiteralPath $runtimeDirectory -Force | Where-Object { $_.PSIsContainer -or $_.Name -notin @('.vault.lock','active.clixml') }) { throw 'runtime_credential_unavailable' }
  $ancestor = [IO.Path]::GetFullPath($SettingsDirectory)
  while ($ancestor) {
    if ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'runtime_credential_unavailable' }
    $ancestor = [IO.Path]::GetDirectoryName($ancestor)
  }
  $record = Import-Clixml -LiteralPath $activePath
  if ($record.version -isnot [int] -or $record.version -ne 1 -or $record.operationId -isnot [string] -or $record.operationId -cnotmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' -or $record.roleName -cne 'kitsnode_autobid_runtime' -or $record.databaseUrl -isnot [Security.SecureString] -or @($record.PSObject.Properties).Count -ne 4) { throw 'runtime_credential_unavailable' }
  $databaseText = $null
  try {
    $databaseText = [Net.NetworkCredential]::new('', $record.databaseUrl).Password
    $uri = [Uri]::new($databaseText)
    $userInfo = $uri.UserInfo.Split(':', 2)
    $username = [Uri]::UnescapeDataString($userInfo[0])
    $pooler = $uri.Host.EndsWith('.pooler.supabase.com', [StringComparison]::Ordinal)
    $expectedUsername = if ($pooler) { 'kitsnode_autobid_runtime.' + $ProjectRef } else { 'kitsnode_autobid_runtime' }
    if ($uri.Scheme -notin @('postgres','postgresql') -or $uri.Fragment -or $userInfo.Count -ne 2 -or -not $userInfo[1] -or $username -cne $expectedUsername -or ($uri.Host -cne ('db.'+$ProjectRef+'.supabase.co') -and -not $pooler) -or ($uri.Query -and $uri.Query -cne '?sslmode=verify-full')) { throw 'runtime_credential_unavailable' }
    return $record
  } finally { $databaseText = $null }
}
