#requires -Version 7.0
param([string]$SettingsDirectory = (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'), [Alias('?')][switch]$Help)
$ErrorActionPreference = 'Stop'
if ($Help) { Write-Host 'update-admin-database-windows.cmd [-SettingsDirectory <directory>]'; Write-Host 'Updates only encrypted DB settings; no network, login, DB changes or advertising requests.'; return }

function Update-KitsnodeDatabaseSettings {
  param([string]$Directory, [Security.SecureString]$Template, [Security.SecureString]$Password)
  if (-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory) -or $null -eq $Template -or $Template.Length -eq 0 -or $null -eq $Password -or $Password.Length -eq 0) { throw 'invalid_database_update' }
  $directoryInfo = Get-Item -LiteralPath $Directory -Force
  if (-not $directoryInfo.PSIsContainer -or ($directoryInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'invalid_database_update' }
  $acl = Get-Acl -LiteralPath $Directory
  $allowed = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18')
  if (-not $acl.AreAccessRulesProtected) { throw 'invalid_database_update' }
  foreach ($rule in $acl.Access) { if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed) { throw 'invalid_database_update' } }
  $secretPath = Join-Path $Directory 'server-secrets.clixml'
  $info = Get-Item -LiteralPath $secretPath -Force
  if ($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $info.Length -lt 1 -or $info.Length -gt 65536) { throw 'invalid_database_update' }
  $stored = Import-Clixml -LiteralPath $secretPath
  foreach ($name in @('databaseUrl','naverApiKey','naverSecretKey','naverCustomerId')) { if ($stored.$name -isnot [Security.SecureString]) { throw 'invalid_database_update' } }
  foreach ($property in $stored.PSObject.Properties) { if ($property.Value -isnot [Security.SecureString]) { throw 'invalid_database_update' } }
  $templateText = $null; $passwordText = $null; $databaseText = $null
  $temporaryPath = $null
  try {
    $templateText = [Net.NetworkCredential]::new('', $Template).Password
    $passwordText = [Net.NetworkCredential]::new('', $Password).Password
    $placeholderMatches = [regex]::Matches($templateText, '\[YOUR-(?:DATABASE-)?PASSWORD\]')
    if ($placeholderMatches.Count -ne 1 -or $templateText -match '\s' -or $templateText -cnotmatch '\Apostgres(?:ql)?://') { throw 'invalid_database_update' }
    $placeholder = $placeholderMatches[0].Value
    $templateUri = [Uri]::new($templateText.Replace($placeholder, 'fixture-password'))
    $userInfo = $templateUri.UserInfo.Split(':', 2)
    if ($templateUri.Scheme -notin @('postgres','postgresql') -or -not $templateUri.Host -or $userInfo.Count -ne 2 -or -not $userInfo[0] -or $userInfo[1] -cne 'fixture-password' -or $templateUri.Fragment) { throw 'invalid_database_update' }
    $databaseText = $templateText.Replace($placeholder, [Uri]::EscapeDataString($passwordText))
    $databaseUri = [Uri]::new($databaseText)
    if ($databaseUri.Scheme -notin @('postgres','postgresql') -or -not $databaseUri.Host -or $databaseUri.Fragment) { throw 'invalid_database_update' }
    $stored.databaseUrl = ConvertTo-SecureString $databaseText -AsPlainText -Force
    $temporaryPath = Join-Path $Directory ('.database-secrets-' + [Guid]::NewGuid().ToString('N') + '.tmp')
    $stored | Export-Clixml -LiteralPath $temporaryPath
    [IO.File]::Move($temporaryPath, $secretPath, $true)
  } finally {
    $templateText = $null; $passwordText = $null; $databaseText = $null
    if ($temporaryPath -and [IO.File]::Exists($temporaryPath)) { [IO.File]::Delete($temporaryPath) }
  }
}

if ($MyInvocation.InvocationName -ne '.') {
  try {
    Write-Host 'Connect에서 복사한 원본 URI를 준비하세요. [YOUR-PASSWORD] 또는 [YOUR-DATABASE-PASSWORD]를 그대로 유지하세요.'
    $template = Read-Host '원본 PostgreSQL URI (입력 내용은 화면에 표시되지 않습니다)' -AsSecureString
    $password = Read-Host '실제 DB 비밀번호 원문 (특수문자를 변환하지 말고 입력)' -AsSecureString
    Update-KitsnodeDatabaseSettings -Directory $SettingsDirectory -Template $template -Password $password
    Write-Host 'DB 연결 설정만 암호화 저장했습니다. 네이버 설정·공개 설정·인증서는 유지했으며 접속 테스트는 실행하지 않았습니다.'
  } catch {
    Write-Host 'DB settings update failed. Use the original URI with exactly one password placeholder and a nonempty raw DB password. No secret values are displayed.'
    exit 1
  }
}
