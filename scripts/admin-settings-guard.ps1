# Shared native lock. The file is persistent; an OS handle, not its existence,
# proves ownership. Process death releases the handle without deleting a file.
function Assert-KitsnodeSettingsPath {
 param([string]$Path,[switch]$Directory)
 if(-not [IO.Path]::IsPathFullyQualified($Path)){throw 'invalid_settings_path'}
 $item=Get-Item -LiteralPath $Path -Force
 if($Directory -and -not $item.PSIsContainer -or -not $Directory -and $item.PSIsContainer){throw 'invalid_settings_path'}
 while($null -ne $item){if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'linked_settings_path'};$parent=[IO.Path]::GetDirectoryName($item.FullName);if(-not $parent){break};$item=Get-Item -LiteralPath $parent -Force}
}
function Open-KitsnodePublicSettingsLease {
 param([string]$SettingsDirectory,[switch]$MaintenanceStop)
 Assert-KitsnodeSettingsPath $SettingsDirectory -Directory
 $handles=[Collections.Generic.List[IO.FileStream]]::new()
 try{
  $guard=Join-Path $SettingsDirectory '.operations.guard'
  if(Test-Path -LiteralPath $guard){Assert-KitsnodeSettingsPath $guard}
  $handles.Add([IO.File]::Open($guard,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::Read,[IO.FileShare]::Read))
  if(-not $MaintenanceStop -and (Test-Path -LiteralPath (Join-Path $SettingsDirectory '.operations-change.json'))){throw 'settings_change_unconfirmed'}
  $names=if($MaintenanceStop){@('admin-server.json')}else{@('admin-server.json','admin-client.json')}
  foreach($name in $names){$filename=Join-Path $SettingsDirectory $name;Assert-KitsnodeSettingsPath $filename;$handle=[IO.File]::Open($filename,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);$limit=if($name -ceq 'admin-client.json'){8192}else{32768};if($handle.Length -lt 2 -or $handle.Length -gt $limit){$handle.Dispose();throw 'invalid_settings_file'};$handles.Add($handle)}
  return ,$handles
 }catch{foreach($handle in $handles){$handle.Dispose()};throw}
}
function Close-KitsnodePublicSettingsLease {
 param($Lease)
 if($null -ne $Lease){foreach($handle in $Lease){$handle.Dispose()}}
}
