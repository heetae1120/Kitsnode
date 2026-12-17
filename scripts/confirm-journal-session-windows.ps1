#requires -Version 7.0
param([string]$ConfigPath,[string]$ActorId,[string]$SessionId,[string]$NodeExecutable)
$ErrorActionPreference='Stop'
$child=$null
try{
 if(-not $IsWindows -or -not [IO.Path]::IsPathFullyQualified($ConfigPath) -or -not [IO.Path]::IsPathFullyQualified($NodeExecutable)){throw 'invalid_configuration'}
 foreach($value in @($ActorId,$SessionId)){if($value -cnotmatch '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$'){throw 'invalid_identity'}}
 foreach($file in @($ConfigPath,$NodeExecutable)){$info=Get-Item -LiteralPath $file -Force;if($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'invalid_configuration'}}
 $config=Get-Content -LiteralPath $ConfigPath -Raw|ConvertFrom-Json
 if($config.trustedAdminActorId -cne $ActorId){throw 'invalid_identity'}
 . (Join-Path $PSScriptRoot 'read-admin-runtime-credential.ps1')
 $runtime=Get-KitsnodeRuntimeCredential -SettingsDirectory ([IO.Path]::GetDirectoryName($ConfigPath)) -ProjectRef $config.trustedProjectRef
 $start=[Diagnostics.ProcessStartInfo]::new($NodeExecutable);$start.UseShellExecute=$false;$start.CreateNoWindow=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
 $start.ArgumentList.Add((Join-Path $PSScriptRoot 'confirm-admin-session-absent.mjs'));$start.ArgumentList.Add($ActorId);$start.ArgumentList.Add($SessionId)
 foreach($name in @($start.Environment.Keys)){if($name -like 'KITS_*' -or $name -in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGPASSWORD','PGOPTIONS','DATABASE_URL','ELECTRON_RUN_AS_NODE')){$start.Environment.Remove($name)|Out-Null}}
 $start.Environment['KITS_AUTOBID_DATABASE_URL']=[Net.NetworkCredential]::new('', $runtime.databaseUrl).Password
 $start.Environment['KITS_ADMIN_ACTOR_ID']=$ActorId;$start.Environment['KITS_ADMIN_SUPABASE_REF']=$config.trustedProjectRef
 $server=Get-Content -LiteralPath (Join-Path ([IO.Path]::GetDirectoryName($ConfigPath)) 'admin-server.json') -Raw|ConvertFrom-Json
 if($server.administratorId -cne $ActorId -or $server.projectRef -cne $config.trustedProjectRef){throw 'invalid_identity'}
 if($server.databaseCertificatePath){$start.Environment['KITS_ADMIN_DATABASE_CA_PATH']=$server.databaseCertificatePath;$start.Environment['KITS_ADMIN_DATABASE_CA_SHA256']=$server.databaseCertificateSha256}
 $child=[Diagnostics.Process]::Start($start);$start.Environment.Clear()
 $output=$child.StandardOutput.ReadToEndAsync();$errors=$child.StandardError.ReadToEndAsync()
 if(-not $child.WaitForExit(15000)){$child.Kill($true);throw 'timeout'}
 $text=$output.GetAwaiter().GetResult();if($text.Length -gt 1024){throw 'invalid_result'}
 $result=$text|ConvertFrom-Json
 if($child.ExitCode -ne 0 -or $result.absent -ne $true -or $result.actorId -cne $ActorId -or $result.sessionId -cne $SessionId){throw 'not_confirmed'}
 @{absent=$true;actorId=$ActorId;sessionId=$SessionId}|ConvertTo-Json -Compress
}catch{Write-Output '{"absent":false}';exit 1}finally{if($null -ne $child){if(-not $child.HasExited){$child.Kill($true)};$child.Dispose()}}
