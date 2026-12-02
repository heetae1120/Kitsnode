#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[string]$InstallRoot=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdminProgram'),[switch]$Apply,[Alias('?')][switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Output 'set-admin-password-windows.cmd [-Apply]';Write-Output 'Preview reads public local settings only. Apply asks locally for a Supabase secret/service_role key and the new program password twice, with masked input. No keys or passwords are saved. Stop the program and disable its login task first.';return}
$adminPasswordApplyRequested=[bool]$Apply
. (Join-Path $PSScriptRoot 'update-admin-naver-windows.ps1') -SettingsDirectory $SettingsDirectory -InstallRoot $InstallRoot

function Get-KitsnodePasswordTarget {
 param([string]$Directory)
 Assert-KitsnodeNaverSettingsPrivate -Path $Directory -Directory
 foreach($name in @('admin-server.json','admin-client.json')){
  $file=Join-Path $Directory $name;Assert-KitsnodeSettingsPath $file;$item=Get-Item -LiteralPath $file -Force
  $limit=if($name -ceq 'admin-client.json'){8192}else{32768}
  if($item.Length -lt 2 -or $item.Length -gt $limit -or $item.LinkType -eq 'HardLink'){throw 'invalid_target'}
 }
 $server=Get-Content -LiteralPath (Join-Path $Directory 'admin-server.json') -Raw|ConvertFrom-Json
 $client=Get-Content -LiteralPath (Join-Path $Directory 'admin-client.json') -Raw|ConvertFrom-Json
 if($server.projectRef -isnot [string] -or $server.projectRef -cnotmatch '\A[a-z0-9]{20}\z' -or $server.administratorId -isnot [string] -or $server.administratorId -cnotmatch '\A[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\z'){throw 'invalid_target'}
 $origin='https://'+$server.projectRef+'.supabase.co'
 if($client.trustedProjectRef -cne $server.projectRef -or $client.supabaseOrigin -cne $origin -or $client.trustedAdminActorId -cne $server.administratorId -or $client.administratorLogin.id -cne 'kitsnode' -or $client.administratorLogin.email -isnot [string] -or $client.administratorLogin.email -cnotmatch '\A[^\s@]{1,200}@[^\s@]{1,200}\.[^\s@]{1,100}\z'){throw 'invalid_target'}
 return [pscustomobject]@{origin=$origin;projectRef=$server.projectRef;id=$server.administratorId;email=$client.administratorLogin.email}
}
function Test-KitsnodePasswordKey {
 param([Security.SecureString]$Key,[string]$Kind,[string]$ProjectRef)
 $plain=$null;$decoded=$null
 try{
  if($null -eq $Key -or $Key.Length -lt 20 -or $Key.Length -gt 8192){return $false}
  $plain=[Net.NetworkCredential]::new('',$Key).Password
  if($Kind -ceq 'secret'){return $plain -cmatch '\Asb_secret_[A-Za-z0-9_-]{10,200}\z'}
  if($Kind -cne 'service_role' -or $plain -cnotmatch '\A[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\z'){return $false}
  $part=$plain.Split('.')[1].Replace('-','+').Replace('_','/');$part=$part.PadRight($part.Length+(4-$part.Length%4)%4,'=')
  $decoded=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($part))|ConvertFrom-Json
  return $decoded.role -ceq 'service_role' -and $decoded.ref -ceq $ProjectRef -and $decoded.exp -is [long] -and $decoded.exp -gt [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
 }catch{return $false}finally{$plain=$null;$decoded=$null;$part=$null}
}
function Send-KitsnodePasswordAdminRequest {
 param([string]$Method,$Target,[string]$Kind,[Security.SecureString]$Key,[Security.SecureString]$Password)
 $handler=$null;$http=$null;$request=$null;$response=$null;$plainKey=$null;$plainPassword=$null;$body=$null;$raw=$null
 try{
  $handler=[Net.Http.HttpClientHandler]::new();$handler.AllowAutoRedirect=$false;$handler.UseCookies=$false;$handler.UseProxy=$false
  $http=[Net.Http.HttpClient]::new($handler);$http.Timeout=[TimeSpan]::FromSeconds(15);$http.MaxResponseContentBufferSize=262144
  $request=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::new($Method),$Target.origin+'/auth/v1/admin/users/'+$Target.id)
  $plainKey=[Net.NetworkCredential]::new('',$Key).Password
  $null=$request.Headers.TryAddWithoutValidation('apikey',$plainKey)
  if($Kind -ceq 'service_role'){$request.Headers.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$plainKey)}
  if($Method -ceq 'PUT'){
   $plainPassword=[Net.NetworkCredential]::new('',$Password).Password
   # Auth admin updateUserById: password is the ONLY submitted attribute.
   $body=@{password=$plainPassword}|ConvertTo-Json -Compress
   $request.Content=[Net.Http.StringContent]::new($body,[Text.Encoding]::UTF8,'application/json')
  }elseif($Method -cne 'GET'){throw 'invalid_method'}
  $response=$http.SendAsync($request).GetAwaiter().GetResult()
  if(-not $response.IsSuccessStatusCode){throw 'admin_request_failed'}
  $raw=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  return ($raw|ConvertFrom-Json)
 }finally{if($null -ne $response){$response.Dispose()};if($null -ne $request){$request.Dispose()};if($null -ne $http){$http.Dispose()}elseif($null -ne $handler){$handler.Dispose()};$plainKey=$null;$plainPassword=$null;$body=$null;$raw=$null}
}
function Test-KitsnodePasswordIdentity {
 param($User,$Target)
 return $null -ne $User -and $User.id -ceq $Target.id -and $User.email -ceq $Target.email -and $User.aud -ceq 'authenticated' -and $User.is_anonymous -is [bool] -and -not $User.is_anonymous -and -not $User.deleted_at -and (-not $User.banned_until -or [DateTimeOffset]::Parse($User.banned_until) -le [DateTimeOffset]::UtcNow)
}
function Invoke-KitsnodeAdminPasswordSetup {
 param([string]$Directory,[string]$InstallDirectory,[switch]$ApplyChanges,[scriptblock]$ReadInput,[scriptblock]$InspectHost,[scriptblock]$AcquireHostLease,[scriptblock]$SendRequest)
 $guard=$null;$hostLease=$null;$publicHandles=[Collections.Generic.List[IO.FileStream]]::new();$key=$null;$password=$null;$confirm=$null;$plain=$null;$confirmation=$null;$stage='local_settings';$attempted=$false
 $report=[ordered]@{ok=$false;phase='blocked';code='local_settings';changesPassword=$false;changesLocalSettings=$false;changesNaverSecrets=$false;startsProgram=$false}
 try{
  if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($Directory) -or [IO.Path]::GetFullPath($Directory) -cne $Directory -or -not [IO.Path]::IsPathFullyQualified($InstallDirectory)){throw 'invalid_path'}
  $target=Get-KitsnodePasswordTarget $Directory
  if(Test-Path -LiteralPath (Join-Path $Directory '.operations-change.json')){throw 'settings_change_unconfirmed'}
  if($null -eq $InspectHost){$InspectHost={param($install,$settings)Get-KitsnodeNaverSettingsHostIdle -InstallDirectory $install -SettingsDirectory $settings}}
  $stage='host_must_be_idle';$idle=& $InspectHost $InstallDirectory $Directory;if($idle -isnot [bool] -or -not $idle){throw 'host_active'}
  if(-not $ApplyChanges){$report.ok=$true;$report.phase='preview';$report.code='ready_for_password_setup';return [pscustomobject]$report}
  $stage='exclusive_settings_lease';$guardPath=Join-Path $Directory '.operations.guard';if(Test-Path -LiteralPath $guardPath){Assert-KitsnodeSettingsPath $guardPath}
  $guard=[IO.File]::Open($guardPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::Read)
  if(Test-Path -LiteralPath (Join-Path $Directory '.operations-change.json')){throw 'settings_change_unconfirmed'}
  if($null -eq $AcquireHostLease){$AcquireHostLease={Open-KitsnodeNaverSettingsHostLease}}
  $hostLease=& $AcquireHostLease;if($null -eq $hostLease){throw 'host_lease_required'}
  foreach($name in @('admin-server.json','admin-client.json')){$publicHandles.Add([IO.File]::Open((Join-Path $Directory $name),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read))}
  $target=Get-KitsnodePasswordTarget $Directory
  $idle=& $InspectHost $InstallDirectory $Directory;if($idle -isnot [bool] -or -not $idle){$stage='host_must_be_idle';throw 'host_active'}
  if($null -eq $ReadInput){$ReadInput={param($prompt,$secure)if($secure){return Read-Host $prompt -AsSecureString};return Read-Host $prompt}}
  $stage='input_required';$kind=& $ReadInput 'Supabase 관리자 키 종류 입력: secret 또는 service_role' $false
  if($kind -cnotin @('secret','service_role')){$stage='invalid_admin_key';throw 'invalid_kind'}
  $key=& $ReadInput 'Supabase 관리자 키 (화면에 표시되거나 저장되지 않음)' $true
  $stage='invalid_admin_key';if(-not(Test-KitsnodePasswordKey -Key $key -Kind $kind -ProjectRef $target.projectRef)){throw 'invalid_key'}
  $stage='password_required';$password=& $ReadInput '새 프로그램 관리자 비밀번호 (12~72자, 화면에 표시되지 않음)' $true;$confirm=& $ReadInput '새 비밀번호 다시 입력' $true
  if($password -isnot [Security.SecureString] -or $confirm -isnot [Security.SecureString]){throw 'secure_password_required'}
  $plain=[Net.NetworkCredential]::new('',$password).Password;$confirmation=[Net.NetworkCredential]::new('',$confirm).Password
  if($plain.Length -lt 12 -or $plain.Length -gt 72 -or [Text.Encoding]::UTF8.GetByteCount($plain) -gt 72 -or $plain -cmatch '[\x00-\x1f\x7f]' -or $plain -cne $confirmation){$stage='password_mismatch_or_invalid';throw 'invalid_password'}
  $plain=$null;$confirmation=$null
  if($null -eq $SendRequest){$SendRequest={param($method,$destination,$keyKind,$adminKey,$newPassword)Send-KitsnodePasswordAdminRequest -Method $method -Target $destination -Kind $keyKind -Key $adminKey -Password $newPassword}}
  $stage='administrator_verification';$before=& $SendRequest 'GET' $target $kind $key $null
  if(-not(Test-KitsnodePasswordIdentity -User $before -Target $target)){throw 'identity_mismatch'}
  $idle=& $InspectHost $InstallDirectory $Directory;if($idle -isnot [bool] -or -not $idle){$stage='host_must_be_idle';throw 'host_active'}
  $null=Get-KitsnodePasswordTarget $Directory
  $stage='password_update';$attempted=$true
  $after=& $SendRequest 'PUT' $target $kind $key $password
  if(-not(Test-KitsnodePasswordIdentity -User $after -Target $target)){throw 'update_unconfirmed'}
  foreach($property in @('app_metadata','user_metadata')){if(($before.$property|ConvertTo-Json -Depth 30 -Compress) -cne ($after.$property|ConvertTo-Json -Depth 30 -Compress)){throw 'update_unconfirmed'}}
  $report.ok=$true;$report.phase='password_updated';$report.code='password_updated';$report.changesPassword=$true;return [pscustomobject]$report
 }catch{
  $report.code=$stage
  if($attempted){$report.phase='change_unconfirmed';$report.code='password_change_unconfirmed';$report.changesPassword=$true}
  return [pscustomobject]$report
 }finally{
  foreach($handle in $publicHandles){$handle.Dispose()};if($null -ne $hostLease){$hostLease.Dispose()};if($null -ne $guard){$guard.Dispose()}
  foreach($secret in @($key,$password,$confirm)){if($secret -is [Security.SecureString]){$secret.Dispose()}};$key=$null;$password=$null;$confirm=$null;$plain=$null;$confirmation=$null;$before=$null;$after=$null
 }
}
if($MyInvocation.InvocationName -ne '.'){
 $report=Invoke-KitsnodeAdminPasswordSetup -Directory $SettingsDirectory -InstallDirectory $InstallRoot -ApplyChanges:$adminPasswordApplyRequested
 Write-Output ($report|ConvertTo-Json -Compress);exit $(if($report.ok){0}else{1})
}
