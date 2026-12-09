#requires -Version 7.0
param([string]$ServerRoot='C:/KitsServer',[string]$ProgramUserData=(Join-Path $env:APPDATA 'kitsnode-admin-desktop'),[switch]$Apply)
$ErrorActionPreference='Stop'
$serverConfig=Join-Path $ServerRoot 'config/rui-control-bridge.json'
$programConfig=Join-Path $ProgramUserData 'rui-control-bridge.json'
$reference=Join-Path $ServerRoot 'config/rui-performance-bridge.json'
$nativeReference=Join-Path $ProgramUserData 'rui-report-bridge.json'
$existing=Get-Content -LiteralPath $reference -Raw | ConvertFrom-Json
$native=Get-Content -LiteralPath $nativeReference -Raw | ConvertFrom-Json
if($existing.version -ne 1 -or $native.version -ne 1 -or $existing.actorId -cne $native.actorId -or $existing.key -cne $native.key){throw 'existing_program_binding_invalid'}
$queue=Join-Path $ServerRoot 'data/rui-program-control'
$plan=[ordered]@{action='setup_program_control';queueRoot=$queue;serverConfig=$serverConfig;programConfig=$programConfig;changesAdvertising=$false;opensNetworkPort=$false;requiresProgramRestart=$true}
if(-not $Apply){$plan|ConvertTo-Json -Compress;exit 0}
# Refuse unknown existing state instead of rotating a key or restoring a manual
# disable. Existing valid installation is idempotent and preserves enabled=false.
if((Test-Path -LiteralPath $serverConfig) -or (Test-Path -LiteralPath $programConfig)){
 if(-not ((Test-Path -LiteralPath $serverConfig) -and (Test-Path -LiteralPath $programConfig))){throw 'incomplete_control_configuration'}
 $a=Get-Content -LiteralPath $serverConfig -Raw|ConvertFrom-Json;$b=Get-Content -LiteralPath $programConfig -Raw|ConvertFrom-Json
 if(($a|ConvertTo-Json -Compress) -cne ($b|ConvertTo-Json -Compress) -or $a.actorId -cne $existing.actorId -or $a.queueRoot -cne $queue -or $a.key -cnotmatch '^[a-f0-9]{64}$'){throw 'control_configuration_changed'}
 @{ok=$true;state='existing';enabled=$a.enabled}|ConvertTo-Json -Compress;exit 0
}
foreach($directory in @($ServerRoot,$ProgramUserData,(Split-Path $serverConfig),$existing.queueRoot)){
 $item=Get-Item -LiteralPath $directory
 if(-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'unsafe_control_directory'}
}
if(Test-Path -LiteralPath $queue){throw 'unowned_control_queue'}
New-Item -ItemType Directory -Path $queue|Out-Null
# Reuse the existing operator/service ACLs; do not grant a new identity, group or
# a new path under the operator's private profile to the service.
Set-Acl -LiteralPath $queue -AclObject (Get-Acl -LiteralPath $existing.queueRoot)
$key=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
if($key -ceq $existing.key){throw 'control_key_not_independent'}
$value=[ordered]@{version=1;enabled=$true;actorId=$existing.actorId;key=$key;queueRoot=$queue}
$json=$value|ConvertTo-Json -Compress
$utf8=[Text.UTF8Encoding]::new($false)
foreach($entry in @(@{path=$serverConfig;reference=$reference},@{path=$programConfig;reference=$nativeReference})){
 $stream=[IO.File]::Open($entry.path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$bytes=$utf8.GetBytes($json);$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
 Set-Acl -LiteralPath $entry.path -AclObject (Get-Acl -LiteralPath $entry.reference)
}
@{ok=$true;state='configured';changesAdvertising=$false;opensNetworkPort=$false}|ConvertTo-Json -Compress
