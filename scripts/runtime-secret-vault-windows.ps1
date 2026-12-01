#requires -Version 7.0
param([Parameter(Mandatory)][string]$Directory, [Parameter(Mandatory)][ValidateSet('Stage','Commit','Rollback')][string]$Action, [string]$OperationId)
$ErrorActionPreference = 'Stop'

function Assert-KitsnodeVaultAcl([string]$Path, [bool]$RequireProtected = $false) {
  $acl = Get-Acl -LiteralPath $Path
  $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $allowed = @($owner.Value, 'S-1-5-18')
  if ($RequireProtected -and -not $acl.AreAccessRulesProtected) { throw 'vault_unavailable' }
  if ($acl.Owner -cne $owner.Translate([Security.Principal.NTAccount]).Value) { throw 'vault_unavailable' }
  foreach ($rule in $acl.Access) {
    if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed) { throw 'vault_unavailable' }
  }
}
function Assert-KitsnodeVaultFile([string]$Path) {
  $info = Get-Item -LiteralPath $Path -Force
  if ($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $info.Length -lt 1 -or $info.Length -gt 65536) { throw 'vault_unavailable' }
  Assert-KitsnodeVaultAcl $Path
}
function Set-KitsnodeVaultFileAcl([string]$Path) {
  $acl = [Security.AccessControl.FileSecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl.SetOwner($owner)
  foreach ($sid in @($owner,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) { $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow')) }
  Set-Acl -LiteralPath $Path -AclObject $acl
}
function Read-KitsnodeVaultRecord([string]$Path) {
  Assert-KitsnodeVaultFile $Path
  $record = Import-Clixml -LiteralPath $Path
  if ($record.version -isnot [int] -or $record.version -ne 1 -or $record.operationId -isnot [string] -or $record.operationId -cnotmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' -or $record.roleName -cne 'kitsnode_autobid_runtime' -or $record.databaseUrl -isnot [Security.SecureString] -or $record.databaseUrl.Length -lt 1 -or @($record.PSObject.Properties).Count -ne 4 -or @($record.PSObject.Properties.Name | Where-Object { $_ -cnotin @('version','operationId','roleName','databaseUrl') }).Count -ne 0) { throw 'vault_unavailable' }
  return $record
}
function Initialize-KitsnodeRuntimeVault([string]$Path) {
  if (-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Path) -or [IO.Path]::GetFullPath($Path) -cne $Path) { throw 'vault_unavailable' }
  $parent = [IO.Path]::GetDirectoryName($Path)
  if (-not $parent -or -not (Test-Path -LiteralPath $parent -PathType Container)) { throw 'vault_unavailable' }
  $parentInfo = Get-Item -LiteralPath $parent -Force
  if ($parentInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'vault_unavailable' }
  $ancestor = $parent
  while ($ancestor) {
    if ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'vault_unavailable' }
    $ancestor = [IO.Path]::GetDirectoryName($ancestor)
  }
  Assert-KitsnodeVaultAcl $parent $true
  if (-not (Test-Path -LiteralPath $Path)) {
    [IO.Directory]::CreateDirectory($Path) | Out-Null
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.SetOwner($owner)
    foreach ($sid in @($owner,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) { $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')) }
    Set-Acl -LiteralPath $Path -AclObject $acl
  }
  $info = Get-Item -LiteralPath $Path -Force
  if (-not $info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'vault_unavailable' }
  Assert-KitsnodeVaultAcl $Path $true
  if (Get-ChildItem -LiteralPath $Path -Force | Where-Object { $_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $_.Name -notin @('.vault.lock','pending.clixml','active.clixml') }) { throw 'vault_unavailable' }
}

$lease = $null
try {
  if ($Action -cnotin @('Stage','Commit','Rollback')) { throw 'vault_unavailable' }
  Initialize-KitsnodeRuntimeVault $Directory
  $leasePath = Join-Path $Directory '.vault.lock'
  if (Test-Path -LiteralPath $leasePath) {
    $leaseInfo = Get-Item -LiteralPath $leasePath -Force
    if ($leaseInfo.PSIsContainer -or ($leaseInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'vault_unavailable' }
    Assert-KitsnodeVaultAcl $leasePath
  } else {
    $newLease = [IO.FileStream]::new($leasePath,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    $newLease.Dispose()
    Set-KitsnodeVaultFileAcl $leasePath
  }
  $lease = [IO.FileStream]::new($leasePath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $pendingPath = Join-Path $Directory 'pending.clixml'
  $activePath = Join-Path $Directory 'active.clixml'
  if ($Action -ceq 'Stage') {
    if ($OperationId -or (Test-Path -LiteralPath $pendingPath) -or (Test-Path -LiteralPath $activePath)) { throw 'vault_unavailable' }
    $buffer = [char[]]::new(1024); $inputText = [Text.StringBuilder]::new()
    while (($count = [Console]::In.Read($buffer,0,$buffer.Length)) -gt 0) { if ($inputText.Length + $count -gt 16384) { throw 'vault_unavailable' }; $inputText.Append($buffer,0,$count) | Out-Null }
    $request = $inputText.ToString() | ConvertFrom-Json -AsHashtable
    $inputText.Clear() | Out-Null
    if ($request -isnot [Collections.IDictionary] -or $request.Count -ne 3 -or @($request.Keys | Where-Object { $_ -cnotin @('operationId','roleName','databaseUrl') }).Count -ne 0 -or $request.operationId -isnot [string] -or $request.operationId -cnotmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' -or $request.roleName -cne 'kitsnode_autobid_runtime' -or $request.databaseUrl -isnot [string] -or $request.databaseUrl.Length -gt 8192 -or $request.databaseUrl -match '\s') { throw 'vault_unavailable' }
    $uri = [Uri]::new($request.databaseUrl)
    $userinfo = $uri.UserInfo.Split(':',2)
    if ($uri.Scheme -notin @('postgres','postgresql') -or -not $uri.Host -or $uri.Fragment -or $userinfo.Count -ne 2 -or -not $userinfo[1] -or [Uri]::UnescapeDataString($userinfo[0]) -cnotmatch '^kitsnode_autobid_runtime(?:\.[a-z0-9][a-z0-9-]{0,62})?$') { throw 'vault_unavailable' }
    $OperationId = $request.operationId
    $record = [pscustomobject]@{version=1;operationId=$OperationId;roleName=$request.roleName;databaseUrl=(ConvertTo-SecureString $request.databaseUrl -AsPlainText -Force)}
    $request.databaseUrl = $null
    $temporaryPath = Join-Path $Directory ('stage-' + $OperationId + '.tmp')
    # A crash leaves an encrypted temporary file and blocks subsequent issuance.
    # It is never deleted automatically when DB commit outcome is unknown.
    $record | Export-Clixml -LiteralPath $temporaryPath
    Set-KitsnodeVaultFileAcl $temporaryPath
    $flush = [IO.FileStream]::new($temporaryPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    try { $flush.Flush($true) } finally { $flush.Dispose() }
    [IO.File]::Move($temporaryPath,$pendingPath,$false)
    Write-Output (@{ok=$true;phase='pending';operationId=$OperationId} | ConvertTo-Json -Compress)
  } else {
    if ($OperationId -cnotmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$') { throw 'vault_unavailable' }
    if ($Action -ceq 'Commit' -and -not (Test-Path -LiteralPath $pendingPath) -and (Test-Path -LiteralPath $activePath)) {
      $active = Read-KitsnodeVaultRecord $activePath
      if ($active.operationId -cne $OperationId) { throw 'vault_unavailable' }
      Write-Output (@{ok=$true;phase='active';operationId=$OperationId} | ConvertTo-Json -Compress)
    } else {
      if (-not (Test-Path -LiteralPath $pendingPath) -or (Test-Path -LiteralPath $activePath)) { throw 'vault_unavailable' }
      $record = Read-KitsnodeVaultRecord $pendingPath
      if ($record.operationId -cne $OperationId) { throw 'vault_unavailable' }
      if ($Action -ceq 'Commit') {
        [IO.File]::Move($pendingPath,$activePath,$false)
        Write-Output (@{ok=$true;phase='active';operationId=$OperationId} | ConvertTo-Json -Compress)
      } else {
        # Only the core caller, after confirmed DB rollback before COMMIT,
        # may request this explicit removal of its exact pending operation.
        [IO.File]::Delete($pendingPath)
        Write-Output (@{ok=$true;phase='rolled_back';operationId=$OperationId} | ConvertTo-Json -Compress)
      }
    }
  }
} catch {
  Write-Output '{"ok":false,"phase":"failed","code":"runtime_secret_vault_failed"}'
  exit 1
} finally { if ($null -ne $lease) { $lease.Dispose() } }
