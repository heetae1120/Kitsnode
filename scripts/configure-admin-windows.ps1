#requires -Version 7.0
param([string]$OutputDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'configure-admin-windows.cmd [-OutputDirectory <absolute dedicated directory>]'; return }

function Initialize-KitsnodeSettingsDirectory([string]$Directory) {
  if (-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory)) { throw 'Windows and an absolute settings directory are required.' }
  if (Test-Path -LiteralPath $Directory) {
    $expectedFiles = @('admin-client.json','admin-server.json','server-secrets.clixml','localhost-certificate.pem','localhost-private-key.pem','database-ca.pem')
    if (Get-ChildItem -LiteralPath $Directory -Force | Where-Object { $_.PSIsContainer -or $_.Name -notin $expectedFiles }) { throw 'Choose a dedicated empty administrator settings directory.' }
  }
  [IO.Directory]::CreateDirectory($Directory) | Out-Null
  if ((Get-Item -LiteralPath $Directory).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'A linked settings directory is not allowed.' }
  $settingsAcl = [Security.AccessControl.DirectorySecurity]::new()
  $settingsAcl.SetAccessRuleProtection($true, $false)
  $settingsOwner = [Security.Principal.WindowsIdentity]::GetCurrent().User
  # Reuse an already restricted directory without requesting owner/audit
  # privileges again. A normal user can rerun configuration on their folder.
  $existingAcl = Get-Acl -LiteralPath $Directory
  $allowedSids = @($settingsOwner.Value, 'S-1-5-18')
  $existingSafe = $existingAcl.AreAccessRulesProtected -and $existingAcl.Owner -eq $settingsOwner.Translate([Security.Principal.NTAccount]).Value
  foreach ($rule in $existingAcl.Access) { if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowedSids) { $existingSafe = $false } }
  $currentFull = @($existingAcl.Access | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $settingsOwner.Value -and ($_.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -eq [Security.AccessControl.FileSystemRights]::FullControl -and ($_.InheritanceFlags -band [Security.AccessControl.InheritanceFlags]::ContainerInherit) -and ($_.InheritanceFlags -band [Security.AccessControl.InheritanceFlags]::ObjectInherit) })
  if ($existingSafe -and $currentFull.Count -gt 0) { return }
  $settingsAcl.SetOwner($settingsOwner)
  foreach ($settingsSid in @($settingsOwner, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
    $settingsAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($settingsSid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
  }
  Set-Acl -LiteralPath $Directory -AclObject $settingsAcl
}

function New-KitsnodeLocalCertificate([string]$Directory) {
  $certificatePath = Join-Path $Directory 'localhost-certificate.pem'
  $privateKeyPath = Join-Path $Directory 'localhost-private-key.pem'
  if ((Test-Path -LiteralPath $certificatePath) -or (Test-Path -LiteralPath $privateKeyPath)) {
    $certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPemFile($certificatePath, $privateKeyPath)
    try {
      if ($certificate.NotAfter.ToUniversalTime() -le [DateTime]::UtcNow.AddDays(7)) { throw 'Local certificate renewal is required.' }
      return @{ certificatePath = $certificatePath; privateKeyPath = $privateKeyPath; fingerprint = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($certificate.RawData)).ToLowerInvariant() }
    } finally { $certificate.Dispose() }
  }
  $certificateRsa = [Security.Cryptography.RSA]::Create(2048)
  try {
    $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Kitsnode Local Admin', $certificateRsa, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $san = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $san.AddDnsName('localhost'); $san.AddIpAddress([Net.IPAddress]::Loopback)
    $request.CertificateExtensions.Add($san.Build())
    $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $false, 0, $true))
    $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment -bor [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign, $true))
    $certificate = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5), [DateTimeOffset]::UtcNow.AddYears(1))
    try {
      [IO.File]::WriteAllText($certificatePath, $certificate.ExportCertificatePem(), [Text.UTF8Encoding]::new($false))
      [IO.File]::WriteAllText($privateKeyPath, $certificateRsa.ExportPkcs8PrivateKeyPem(), [Text.UTF8Encoding]::new($false))
      return @{ certificatePath = $certificatePath; privateKeyPath = $privateKeyPath; fingerprint = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($certificate.RawData)).ToLowerInvariant() }
    } finally { $certificate.Dispose() }
  } finally { $certificateRsa.Dispose() }
}

function Write-KitsnodeAdminSettings {
  param([string]$Directory, [string]$ProjectRef, [string]$PublishableKey, [string]$AdministratorId,
    [Security.SecureString]$DatabaseUrl, [Security.SecureString]$NaverApiKey, [Security.SecureString]$NaverSecretKey, [Security.SecureString]$NaverCustomerId,
    [int]$Port = 8790)
  if ($ProjectRef -notmatch '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$' -or $PublishableKey -notmatch '^sb_publishable_[A-Za-z0-9_-]{10,200}$' -or $AdministratorId -notmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$' -or $Port -lt 1 -or $Port -gt 65535 -or $null -eq $DatabaseUrl -or $DatabaseUrl.Length -eq 0) { throw 'Invalid administrator configuration.' }
  $databaseText = [Net.NetworkCredential]::new('', $DatabaseUrl).Password
  try { $databaseUri = [Uri]::new($databaseText); if ($databaseUri.Scheme -notin @('postgres','postgresql') -or -not $databaseUri.Host) { throw 'Invalid database URL.' } }
  catch { throw 'Use a PostgreSQL connection URL, not the Supabase HTTP API URL.' }
  finally { $databaseText = $null }
  Initialize-KitsnodeSettingsDirectory $Directory
  $databaseCaSettings = @{}
  $previousServerPath = Join-Path $Directory 'admin-server.json'
  if (Test-Path -LiteralPath $previousServerPath) {
    $previousInfo = Get-Item -LiteralPath $previousServerPath -Force
    if ($previousInfo.PSIsContainer -or ($previousInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $previousInfo.Length -gt 32768) { throw 'Invalid existing server settings.' }
    $previousServer = [IO.File]::ReadAllText($previousServerPath) | ConvertFrom-Json
    $hasCaPath = $null -ne $previousServer.databaseCertificatePath
    $hasCaHash = $null -ne $previousServer.databaseCertificateSha256
    if ($hasCaPath -ne $hasCaHash) { throw 'Invalid existing DB CA configuration.' }
    if ($hasCaPath) {
      if ($previousServer.databaseCertificatePath -isnot [string] -or $previousServer.databaseCertificatePath -cne (Join-Path $Directory 'database-ca.pem') -or $previousServer.databaseCertificateSha256 -isnot [string] -or $previousServer.databaseCertificateSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid existing DB CA configuration.' }
      $databaseCaSettings.databaseCertificatePath = $previousServer.databaseCertificatePath
      $databaseCaSettings.databaseCertificateSha256 = $previousServer.databaseCertificateSha256
    }
  }
  $localCertificate = New-KitsnodeLocalCertificate $Directory
  $client = [ordered]@{ serverOrigin = "https://127.0.0.1:$Port"; requestOrigin = 'https://kitsnode-admin.local'; supabaseOrigin = "https://$ProjectRef.supabase.co"; trustedProjectRef = $ProjectRef; publishableKey = $PublishableKey; trustedAdminActorId = $AdministratorId; serverCertificatePath = $localCertificate.certificatePath; serverCertificateSha256 = $localCertificate.fingerprint }
  $server = [ordered]@{ port = $Port; publicOrigin = $client.serverOrigin; requestOrigin = $client.requestOrigin; projectRef = $ProjectRef; publishableKey = $PublishableKey; administratorId = $AdministratorId; certificatePath = $localCertificate.certificatePath; privateKeyPath = $localCertificate.privateKeyPath; retentionEnabled = $false }
  foreach ($name in $databaseCaSettings.Keys) { $server[$name] = $databaseCaSettings[$name] }
  # Windows Export-Clixml protects SecureString values for this user+machine.
  # No password, DB URL or Naver credential is written into either JSON file.
  [pscustomobject]@{ databaseUrl = $DatabaseUrl; naverApiKey = $NaverApiKey; naverSecretKey = $NaverSecretKey; naverCustomerId = $NaverCustomerId } | Export-Clixml -LiteralPath (Join-Path $Directory 'server-secrets.clixml')
  [IO.File]::WriteAllText((Join-Path $Directory 'admin-client.json'), ($client | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText((Join-Path $Directory 'admin-server.json'), ($server | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
}

if ($MyInvocation.InvocationName -ne '.') {
  Write-Host '운영 연결 설정만 저장합니다. 로그인, DB 변경, 광고 조회·입찰 테스트는 실행하지 않습니다.'
  $projectRef = Read-Host '기존 키츠노드 Supabase 프로젝트 ref'
  $publishableKey = Read-Host '프로젝트 publishable 키 (sb_publishable_...)'
  $administratorId = Read-Host 'kitsnode 관리자 Auth 사용자 UUID'
  $databaseUrl = Read-Host '서버 전용 PostgreSQL 연결 URL' -AsSecureString
  Write-Host '네이버 검색광고(SA) API: 광고관리 권한을 위임받는 네이버 운영 계정의 정보를 입력합니다. 광고주별 대상 고객 ID는 별도 연결 단계에서 설정합니다.'
  $naverApiKey = Read-Host '네이버 운영 계정의 검색광고 API 라이선스 (나중에 준비하려면 Enter)' -AsSecureString
  $naverSecretKey = Read-Host '네이버 운영 계정의 검색광고 API 비밀키 (나중에 준비하려면 Enter)' -AsSecureString
  $naverCustomerId = Read-Host '권한을 위임받는 네이버 운영 계정의 검색광고 고객 ID (나중에 준비하려면 Enter)' -AsSecureString
  Write-KitsnodeAdminSettings -Directory $OutputDirectory -ProjectRef $projectRef -PublishableKey $publishableKey -AdministratorId $administratorId -DatabaseUrl $databaseUrl -NaverApiKey $naverApiKey -NaverSecretKey $naverSecretKey -NaverCustomerId $naverCustomerId
  Write-Host "설정 저장 완료: $OutputDirectory"
  Write-Host '서버와 앱은 시작하지 않았습니다. 설정 파일이나 비밀값을 채팅에 붙여넣지 마세요.'
}
