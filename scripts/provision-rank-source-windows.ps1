#requires -Version 7.0
param(
 [string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),
 [string]$InstallRoot=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'),
 [ValidateSet('desktop-isolated-pc-v1','chrome-existing-pc-v1')][string]$CollectorSource='desktop-isolated-pc-v1',
 [switch]$Apply,[Alias('?')][switch]$Help
)
$ErrorActionPreference='Stop'
if($Help){Write-Output 'provision-rank-source-windows.ps1 [-CollectorSource desktop-isolated-pc-v1|chrome-existing-pc-v1] [-SettingsDirectory <absolute path>] [-InstallRoot <absolute path>] [-Apply]';Write-Output 'Default preview does not import or write secrets. Apply requires an idle app and disabled login task. It creates one independent protected key for the selected source or reuses its valid existing key. No feature is enabled.';return}
. (Join-Path $PSScriptRoot 'update-admin-naver-windows.ps1') -SettingsDirectory $SettingsDirectory -InstallRoot $InstallRoot -Apply:$Apply

function Test-KitsnodeRankSourceSecureField {
 param($Value)
 if($Value -isnot [Security.SecureString] -or $Value.Length -ne 43){return $false}
 $pointer=[IntPtr]::Zero;$plain=$null;$decoded=$null
 try{
  $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
  $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  if($plain -cnotmatch '\A[A-Za-z0-9_-]{43}\z'){return $false}
  $decoded=[Convert]::FromBase64String($plain.Replace('-','+').Replace('_','/')+'=')
  return $decoded.Length -eq 32 -and ([Convert]::ToBase64String($decoded).TrimEnd('=').Replace('+','-').Replace('/','_') -ceq $plain)
 }catch{return $false}finally{if($pointer -ne [IntPtr]::Zero){[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)};if($null -ne $decoded){[Array]::Clear($decoded)};$plain=$null}
}

function Invoke-KitsnodeRankSourceProvision {
 param([string]$Directory,[string]$InstallDirectory,[switch]$ApplyChanges,[ValidateSet('desktop-isolated-pc-v1','chrome-existing-pc-v1')][string]$Source='desktop-isolated-pc-v1',
  [scriptblock]$InspectHost,[scriptblock]$AcquireHostLease,[scriptblock]$BeforeReplace)
 $report=[ordered]@{ok=$false;phase='blocked';code='local_settings';changesDatabase=$false;changesPublicSettings=$false;enablesFeatures=$false;startsProgram=$false;changesRankSourceSecret=$false;reused=$false}
 $Source=$Source.ToLowerInvariant()
 $field=if($Source -ceq 'chrome-existing-pc-v1'){'chromeRankCollectorSecret'}else{'rankCollectorSecret'}
 $stage='local_settings';$guard=$null;$hostLease=$null;$originalHandle=$null;$temporary=$null;$replacing=$false;$secret=$null;$raw=$null;$outputBytes=$null;$random=$null;$value=$null
 try{
  if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory) -or [IO.Path]::GetFullPath($Directory) -cne $Directory -or -not [IO.Path]::IsPathFullyQualified($InstallDirectory)){throw 'invalid_settings_directory'}
  Assert-KitsnodeNaverSettingsPrivate -Path $Directory -Directory
  $filename=Join-Path $Directory 'server-secrets.clixml';Assert-KitsnodeNaverSettingsPrivate $filename
  foreach($name in @('admin-server.json','admin-client.json')){Assert-KitsnodeSettingsPath (Join-Path $Directory $name)}
  if(Test-Path -LiteralPath (Join-Path $Directory '.operations-change.json')){throw 'settings_change_unconfirmed'}
  $stage='host_must_be_idle'
  if($null -eq $InspectHost){$InspectHost={param($install,$settings)Get-KitsnodeNaverSettingsHostIdle -InstallDirectory $install -SettingsDirectory $settings}}
  $idle=& $InspectHost $InstallDirectory $Directory;if($idle -isnot [bool] -or -not $idle){throw 'host_must_be_idle'}
  if(-not $ApplyChanges){$report.ok=$true;$report.phase='preview';$report.code='ready_for_rank_source_provision';return [pscustomobject]$report}
  $stage='exclusive_settings_lease'
  $guardPath=Join-Path $Directory '.operations.guard';if(Test-Path -LiteralPath $guardPath){Assert-KitsnodeSettingsPath $guardPath}
  $guard=[IO.File]::Open($guardPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::Read)
  if($null -eq $AcquireHostLease){$AcquireHostLease={Open-KitsnodeNaverSettingsHostLease}}
  $hostLease=& $AcquireHostLease;if($null -eq $hostLease -or $hostLease -isnot [IDisposable]){throw 'host_lease_required'}
  $idle=& $InspectHost $InstallDirectory $Directory;if($idle -isnot [bool] -or -not $idle){$stage='host_must_be_idle';throw 'host_must_be_idle'}
  $stage='read_existing_vault'
  $originalHandle=[IO.File]::Open($filename,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  $originalHash=(Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash
  $value=Import-Clixml -LiteralPath $filename
  if($value.databaseUrl -isnot [Security.SecureString] -or $value.databaseUrl.Length -lt 1){throw 'existing_database_secret_required'}
  $existing=$value.PSObject.Properties[$field]
  if($null -ne $existing){
   $stage='invalid_existing_rank_source_key'
   if(-not(Test-KitsnodeRankSourceSecureField $existing.Value)){throw 'invalid_existing_rank_source_key'}
   if($Source -ceq 'chrome-existing-pc-v1' -and (Test-KitsnodeRankSourceSecureField $value.rankCollectorSecret)){
    $chromePlain=$null;$legacyPlain=$null
    try{$chromePlain=[Net.NetworkCredential]::new('', $existing.Value).Password;$legacyPlain=[Net.NetworkCredential]::new('', $value.rankCollectorSecret).Password;if($chromePlain -ceq $legacyPlain){throw 'invalid_existing_rank_source_key'}}finally{$chromePlain=$null;$legacyPlain=$null}
   }
   $report.ok=$true;$report.phase='rank_source_ready';$report.code='existing_rank_source_key_reused';$report.reused=$true;return [pscustomobject]$report
  }
  # Preserve the original CLIXML, including every other DPAPI ciphertext, rather
  # than serializing the imported database/Naver credentials again.
  $raw=[IO.File]::ReadAllBytes($filename);$offset=if($raw.Length -ge 3 -and $raw[0] -eq 239 -and $raw[1] -eq 187 -and $raw[2] -eq 191){3}else{0}
  $encoding=[Text.UTF8Encoding]::new($false,$true);$text=$encoding.GetString($raw,$offset,$raw.Length-$offset)
  $document=[Xml.XmlDocument]::new();$document.XmlResolver=$null;$document.LoadXml($text)
  $ns=[Xml.XmlNamespaceManager]::new($document.NameTable);$ns.AddNamespace('p','http://schemas.microsoft.com/powershell/2004/04')
  $objects=$document.SelectNodes('/p:Objs/p:Obj',$ns);$members=$document.SelectNodes('/p:Objs/p:Obj/p:MS',$ns)
  $stage='unsupported_vault_format'
  if($objects.Count -ne 1 -or $members.Count -ne 1 -or $members[0].SelectNodes(('*[@N="'+$field+'"]')).Count -ne 0){throw 'unsupported_vault_format'}
  $ending=[regex]::Match($text,'(?s)</MS>\s*</Obj>\s*</Objs>\s*\z');if(-not $ending.Success){throw 'unsupported_vault_format'}
  $stage='generate_rank_source_key'
  $random=[Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
  $plain=[Convert]::ToBase64String($random).TrimEnd('=').Replace('+','-').Replace('/','_');$secret=ConvertTo-SecureString $plain -AsPlainText -Force;$plain=$null
  [Array]::Clear($random);$random=$null
  if(-not(Test-KitsnodeRankSourceSecureField $secret)){throw 'invalid_generated_key'}
  $encrypted=ConvertFrom-SecureString $secret
  $addition='<SS N="'+$field+'">'+$encrypted+'</SS>'
  $text=$text.Insert($ending.Index,$addition);$encoded=$encoding.GetBytes($text);$outputBytes=[byte[]]::new($encoded.Length+$offset)
  if($offset){[Array]::Copy($raw,0,$outputBytes,0,$offset)};[Array]::Copy($encoded,0,$outputBytes,$offset,$encoded.Length);[Array]::Clear($encoded);$text=$null;$encrypted=$null;$addition=$null
  $stage='write_private_temporary'
  $temporary=Join-Path $Directory ('rank-source-'+[Guid]::NewGuid().ToString('N')+'.tmp')
  $stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try{$stream.Write($outputBytes,0,$outputBytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
  Assert-KitsnodeNaverSettingsPrivate $temporary
  $check=Import-Clixml -LiteralPath $temporary;if(-not(Test-KitsnodeRankSourceSecureField $check.$field)){throw 'invalid_temporary_key'};$check=$null
  $expectedHash=(Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash
  $stage='settings_changed';if($null -ne $BeforeReplace){$null=& $BeforeReplace}
  $idle=& $InspectHost $InstallDirectory $Directory;if($idle -isnot [bool] -or -not $idle){$stage='host_must_be_idle';throw 'host_must_be_idle'}
  $originalHandle.Dispose();$originalHandle=$null
  Assert-KitsnodeNaverSettingsPrivate -Path $Directory -Directory;Assert-KitsnodeNaverSettingsPrivate $filename
  if(Test-Path -LiteralPath (Join-Path $Directory '.operations-change.json')){throw 'settings_change_unconfirmed'}
  if((Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $originalHash){throw 'secret_file_changed'}
  $stage='atomic_replace';$replacing=$true;[IO.File]::Replace($temporary,$filename,[NullString]::Value);$temporary=$null
  $stage='replacement_verification';Assert-KitsnodeNaverSettingsPrivate $filename
  if((Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash -cne $expectedHash){throw 'replacement_unconfirmed'}
  $report.ok=$true;$report.phase='rank_source_ready';$report.code='rank_source_key_created';$report.changesRankSourceSecret=$true;return [pscustomobject]$report
 }catch{
  $report.code=$stage
  if($replacing){$report.phase='change_unconfirmed';$report.code='rank_source_change_unconfirmed';$report.changesRankSourceSecret=$true}
  return [pscustomobject]$report
 }finally{
  if($null -ne $originalHandle){$originalHandle.Dispose()}
  if($temporary -and [IO.Path]::GetDirectoryName($temporary) -ceq $Directory -and [IO.Path]::GetFileName($temporary) -cmatch '^rank-source-[a-f0-9]{32}\.tmp$'){try{[IO.File]::Delete($temporary)}catch{}}
  if($null -ne $hostLease){$hostLease.Dispose()};if($null -ne $guard){$guard.Dispose()}
  foreach($buffer in @($raw,$outputBytes,$random)){if($null -ne $buffer){[Array]::Clear($buffer)}}
  if($null -ne $secret){$secret.Dispose()};$value=$null;$plain=$null
 }
}
if($MyInvocation.InvocationName -ne '.'){
 $report=Invoke-KitsnodeRankSourceProvision -Directory $SettingsDirectory -InstallDirectory $InstallRoot -Source $CollectorSource -ApplyChanges:$Apply
 Write-Output ($report|ConvertTo-Json -Compress);exit $(if($report.ok){0}else{1})
}
