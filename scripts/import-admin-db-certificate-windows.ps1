#requires -Version 7.0
param([string]$CertificatePath, [string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'import-admin-db-certificate-windows.cmd [-CertificatePath <downloaded PEM CA path>] [-SettingsDirectory <directory>]'; Write-Host 'Uses only the public CA certificate downloaded from your Supabase project Database Settings SSL section. No DB or network access.'; return }

function Import-KitsnodeDatabaseCertificate {
  param([string]$SourcePath, [string]$Directory)
  if (-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory) -or -not [IO.Path]::IsPathFullyQualified($SourcePath)) { throw 'invalid_certificate_import' }
  $directoryInfo = Get-Item -LiteralPath $Directory -Force
  if (-not $directoryInfo.PSIsContainer -or ($directoryInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'invalid_certificate_import' }
  $acl = Get-Acl -LiteralPath $Directory
  $allowed = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18')
  if (-not $acl.AreAccessRulesProtected) { throw 'invalid_certificate_import' }
  foreach ($rule in $acl.Access) {
    if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed) { throw 'invalid_certificate_import' }
  }
  $serverPath = Join-Path $Directory 'admin-server.json'
  $targetPath = Join-Path $Directory 'database-ca.pem'
  foreach ($file in @($SourcePath, $serverPath)) {
    $info = Get-Item -LiteralPath $file -Force
    if ($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $info.Length -lt 1 -or $info.Length -gt 32768) { throw 'invalid_certificate_import' }
  }
  if (Test-Path -LiteralPath $targetPath) {
    $targetInfo = Get-Item -LiteralPath $targetPath -Force
    if ($targetInfo.PSIsContainer -or ($targetInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'invalid_certificate_import' }
  }
  $settings = [IO.File]::ReadAllText($serverPath) | ConvertFrom-Json -AsHashtable
  if ($settings -isnot [Collections.IDictionary] -or -not $settings.Contains('projectRef')) { throw 'invalid_certificate_import' }
  $pem = [IO.File]::ReadAllText($SourcePath)
  if ($pem -cnotmatch '\A\s*-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]+-----END CERTIFICATE-----\s*\z') { throw 'invalid_certificate_import' }
  $certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem($pem)
  try {
    $now = [DateTime]::UtcNow
    if ($certificate.NotBefore.ToUniversalTime() -gt $now -or $certificate.NotAfter.ToUniversalTime() -le $now -or $certificate.HasPrivateKey) { throw 'invalid_certificate_import' }
    $constraints = @($certificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.19' })
    if ($constraints.Count -ne 1) { throw 'invalid_certificate_import' }
    $basic = [Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new()
    $basic.CopyFrom($constraints[0])
    if (-not $basic.CertificateAuthority) { throw 'invalid_certificate_import' }
    $fingerprint = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($certificate.RawData)).ToLowerInvariant()
    $settings['databaseCertificatePath'] = $targetPath
    $settings['databaseCertificateSha256'] = $fingerprint
    $temporaryCertificate = Join-Path $Directory ('.db-ca-' + [Guid]::NewGuid().ToString('N') + '.tmp')
    $temporarySettings = Join-Path $Directory ('.db-settings-' + [Guid]::NewGuid().ToString('N') + '.tmp')
    try {
      [IO.File]::WriteAllText($temporaryCertificate, $certificate.ExportCertificatePem(), [Text.UTF8Encoding]::new($false))
      [IO.File]::WriteAllText($temporarySettings, ($settings | ConvertTo-Json -Depth 20), [Text.UTF8Encoding]::new($false))
      # Certificate first: an interrupted pair fails pinned validation rather
      # than silently accepting an unreviewed replacement certificate.
      [IO.File]::Move($temporaryCertificate, $targetPath, $true)
      [IO.File]::Move($temporarySettings, $serverPath, $true)
    } finally {
      foreach ($temporaryFile in @($temporaryCertificate, $temporarySettings)) { if ([IO.File]::Exists($temporaryFile)) { [IO.File]::Delete($temporaryFile) } }
    }
  } finally { $certificate.Dispose() }
}

if ($MyInvocation.InvocationName -ne '.') {
  try {
    if (-not $CertificatePath) { $CertificatePath = Read-Host 'Supabase 프로젝트 Database Settings SSL에서 다운로드한 CA 인증서 파일의 전체 경로' }
    $CertificatePath = $CertificatePath.Trim().Trim('"')
    Import-KitsnodeDatabaseCertificate -SourcePath $CertificatePath -Directory $SettingsDirectory
    Write-Host 'DB 공개 CA 인증서를 저장했습니다. DB 연결, 로그인, 광고 조회, 시스템 인증서 설치는 실행하지 않았습니다.'
  } catch {
    Write-Host 'DB CA certificate import failed. Use one valid PEM CA certificate and the existing restricted settings directory. No secret values are displayed.'
    exit 1
  }
}
