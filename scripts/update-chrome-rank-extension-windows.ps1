#requires -Version 7.0
param([string]$ReleaseDirectory,[string]$ExpectedSha256,[string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[switch]$Apply,[string]$ReviewedPlanSha256,[switch]$Help)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
if($Help){Write-Output 'update-chrome-rank-extension-windows.ps1 -ReleaseDirectory <verified release> -ExpectedSha256 <release aggregate SHA256> -SettingsDirectory <existing private settings> [-Apply -ReviewedPlanSha256 <preview digest>]';Write-Output 'Updates only four extension assets and their receipt hashes. Does not reload Chrome, change native registration, endpoint, app, source key or advertising.';return}
$script:ChromeRankUpdateFile=$PSCommandPath
$script:ChromeRankUpdateArguments=@{ReleaseDirectory=$ReleaseDirectory;ExpectedSha256=$ExpectedSha256;SettingsDirectory=$SettingsDirectory;Apply=$Apply;ReviewedPlanSha256=$ReviewedPlanSha256}
$support=Join-Path $PSScriptRoot 'install-chrome-rank-source-windows.ps1'
if((Get-FileHash -LiteralPath $support -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'd38ca2eefc89343474930fd3896bf233eb171ab46cf0979d9ab20533ce88aa90'){throw 'installer_support_mismatch'}
. $support

function Get-KitsChromeExtensionUpdatePlan([string]$ReleaseDirectory,[string]$ExpectedSha256,[string]$SettingsDirectory){
 $base=Get-KitsChromeRankInstallPlan $ReleaseDirectory $ExpectedSha256 $SettingsDirectory;$p=$base.Plan
 if(-not $p.priorReceiptSha256 -or $p.existingRegistration -cne $p.nativeManifest){throw 'existing_registered_installation_required'}
 $own=Join-Path $p.releaseDirectory 'app/scripts/update-chrome-rank-extension-windows.ps1';Assert-KitsChromeNoLinks $own -File
 if((Get-FileHash -LiteralPath $own).Hash -cne (Get-FileHash -LiteralPath $script:ChromeRankUpdateFile).Hash){throw 'updater_source_mismatch'}
 $journal=Join-Path $p.privateDirectory 'extension-update-journal.json';if(Test-Path -LiteralPath $journal){throw 'extension_update_requires_recovery'}
 $receipt=Join-Path $p.privateDirectory 'installer-receipt.json';if((Get-Item -LiteralPath $receipt).Length -gt 65536){throw 'invalid_install_receipt'};$old=Get-Content -LiteralPath $receipt -Raw|ConvertFrom-Json
 if($old.releaseAggregateSha256 -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_install_receipt'}
 $native=Get-Content -LiteralPath $p.nativeManifest -Raw|ConvertFrom-Json
 if($native.name -cne $script:ChromeRankHost -or $native.type -cne 'stdio' -or $native.path -cne $p.nativeWrapper -or @($native.allowed_origins).Count -ne 1 -or $native.allowed_origins[0] -cne ('chrome-extension://'+$script:ChromeRankId+'/')){throw 'native_identity_mismatch'}
 $current=Get-Content -LiteralPath (Join-Path $p.extensionDirectory 'manifest.json') -Raw|ConvertFrom-Json
 $next=Get-Content -LiteralPath (Join-Path $p.releaseDirectory 'app/browser-extension/chrome-rank-source/manifest.json') -Raw|ConvertFrom-Json
 foreach($version in @($current.version,$next.version)){if($version -cnotmatch '^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$' -or @($version.Split('.')|Where-Object{[int]$_ -gt 65535}).Count){throw 'invalid_extension_version'}}
 $v1=[version]$current.version;$v2=[version]$next.version
 # Reviewed 1.0.6 -> 1.0.7 recovery upgrade: local boolean preference and MV3
 # alarm wakeups only. Host access, key, native identity and reader stay pinned.
 $reconnectUpgrade=$current.version -ceq '1.0.6' -and $next.version -ceq '1.0.7' -and ($current.permissions|ConvertTo-Json -Compress) -ceq '["scripting","nativeMessaging"]' -and ($next.permissions|ConvertTo-Json -Compress) -ceq '["scripting","nativeMessaging","storage","alarms"]' -and ($current|Select-Object * -ExcludeProperty version,permissions|ConvertTo-Json -Depth 32 -Compress) -ceq ($next|Select-Object * -ExcludeProperty version,permissions|ConvertTo-Json -Depth 32 -Compress)
 if($v1.Major -ne $v2.Major -or $v1.Minor -ne $v2.Minor -or $v2 -lt $v1 -or (-not $reconnectUpgrade -and ($current|Select-Object * -ExcludeProperty version|ConvertTo-Json -Depth 32 -Compress) -cne ($next|Select-Object * -ExcludeProperty version|ConvertTo-Json -Depth 32 -Compress))){throw 'extension_contract_changed'}
 $reader=Join-Path $p.releaseDirectory 'app/browser-extension/shopping-capture/ad-rank-page.mjs';Assert-KitsChromeNoLinks $reader -File
 $readerHash=(Get-FileHash -LiteralPath $reader).Hash.ToLowerInvariant();$assets=@($p.assets|ForEach-Object{$a=$_;$prior=@($old.files|Where-Object{$_.path -ceq $a.path});if($prior.Count -ne 1){throw 'invalid_install_receipt'};[ordered]@{path=$a.path;source=$a.source;previousSha256=$prior[0].sha256;sha256=$a.sha256}})
 $readerAsset=@($assets|Where-Object{$_.path -ceq 'extension/ad-rank-page.mjs'})[0]
 if($readerHash -cne $readerAsset.sha256){throw 'audited_reader_changed'}
 # Reviewed narrow reader upgrade: recognize PMax identity without mapping it to nad-*.
 # Both copies and the exact predecessor/next bytes are pinned; unknown reader edits stay blocked.
 $reviewedReaderUpgrade=$current.version -in @('1.0.1','1.0.2') -and $next.version -ceq '1.0.3' -and $readerAsset.previousSha256 -ceq 'c61d02be323acab06e32a48b30544ed394e59e0bd6ea11a7d5e61832aea2cda5' -and $readerHash -ceq '3a5ecea199e47b1fd09b77f8a0848a3cb7be670cfe0aeacc645de4f0cd82e757'
 # Accept exactly the reviewed list/grid reader transition. Permissions,
 # identity and the other runtime JS assets retain their previous bytes.
 $gridUpgrade=$current.version -ceq '1.0.7' -and $next.version -ceq '1.0.8' -and
  $readerAsset.previousSha256 -ceq '3a5ecea199e47b1fd09b77f8a0848a3cb7be670cfe0aeacc645de4f0cd82e757' -and
  $readerHash -ceq '6a9153aedda2de8c359063df9851f3de9ce915c11c3bf2c6f00da8f27abed7e9' -and
  @($assets|Where-Object {$_.path -cin @('extension/background.mjs','extension/source-controller.mjs') -and $_.sha256 -cne $_.previousSha256}).Count -eq 0
 if($next.version -ceq '1.0.8' -and $current.version -cne '1.0.8' -and -not $gridUpgrade){throw 'audited_reader_changed'}
 if($readerHash -cne $readerAsset.previousSha256 -and -not ($reviewedReaderUpgrade -or $gridUpgrade)){throw 'audited_reader_changed'}
 $plan=[ordered]@{schemaVersion=1;operation='extension_assets_only';releaseDirectory=$p.releaseDirectory;extensionSourceReleaseSha256=$ExpectedSha256;preservedNativeReleaseSha256=$old.releaseAggregateSha256;settingsDirectory=$p.settingsDirectory;privateDirectory=$p.privateDirectory;extensionDirectory=$p.extensionDirectory;extensionId=$p.extensionId;nativeHostName=$p.nativeHostName;registeredManifest=$p.existingRegistration;priorReceiptSha256=$p.priorReceiptSha256;previousVersion=$current.version;nextVersion=$next.version;assets=$assets;preservedFiles=@($old.files|Where-Object{$_.path -cnotlike 'extension/*'}|ForEach-Object{[ordered]@{path=$_.path;sha256=$_.sha256}});journal=$journal;manualStep='Only after successful update, reload this extension once in Chrome. App restart and login are not required by this updater.'}
 return [pscustomobject]@{Plan=$plan;PlanSha256=Get-KitsChromeHash ($plan|ConvertTo-Json -Depth 10 -Compress)}
}
function Assert-KitsChromeUpdateCurrent($Plan,[string]$ReceiptSha256){
 foreach($dir in @($Plan.settingsDirectory,$Plan.privateDirectory,$Plan.extensionDirectory)){Assert-KitsChromePrivate $dir}
 if((Get-KitsChromeRegistration) -cne $Plan.registeredManifest){throw 'registration_changed'}
 foreach($f in $Plan.preservedFiles){$file=Join-Path $Plan.privateDirectory $f.path;Assert-KitsChromePrivateFile $file;if((Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant() -cne $f.sha256){throw 'native_installation_changed'}}
 $receipt=Join-Path $Plan.privateDirectory 'installer-receipt.json';Assert-KitsChromePrivateFile $receipt;if((Get-FileHash -LiteralPath $receipt).Hash.ToLowerInvariant() -cne $ReceiptSha256){throw 'receipt_changed'}
}
function Write-KitsChromeUpdateJournal($Stream,$Value){$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 8)+"`n");$Stream.Position=0;$Stream.SetLength(0);$Stream.Write($bytes);$Stream.Flush($true)}
function Invoke-KitsChromeExtensionUpdate([string]$ReleaseDirectory,[string]$ExpectedSha256,[string]$SettingsDirectory,[switch]$Apply,[string]$ReviewedPlanSha256){
 $bundle=Get-KitsChromeExtensionUpdatePlan $ReleaseDirectory $ExpectedSha256 $SettingsDirectory;$plan=$bundle.Plan
 if(-not $Apply){return [ordered]@{ok=$true;phase='preview';writes=$false;planSha256=$bundle.PlanSha256;plan=$plan}}
 if($ReviewedPlanSha256 -cnotmatch '^[a-f0-9]{64}$' -or $ReviewedPlanSha256 -cne $bundle.PlanSha256){throw 'reviewed_plan_mismatch'}
 $pending=[Collections.Generic.List[object]]::new();$written=[Collections.Generic.List[object]]::new();$receipt=Join-Path $plan.privateDirectory 'installer-receipt.json';$oldReceipt=[IO.File]::ReadAllBytes($receipt);$newReceiptHash=$null
 foreach($a in $plan.assets){$dest=Join-Path $plan.privateDirectory $a.path;Assert-KitsChromePrivateFile $dest;$before=[IO.File]::ReadAllBytes($dest);$after=[IO.File]::ReadAllBytes((Join-Path $plan.releaseDirectory $a.source));if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($before)).ToLowerInvariant() -cne $a.previousSha256 -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($after)).ToLowerInvariant() -cne $a.sha256){throw 'asset_changed_after_review'};$pending.Add(@{path=$a.path;before=$before;after=$after;previousSha256=$a.previousSha256;sha256=$a.sha256})}
 Assert-KitsChromeUpdateCurrent $plan $plan.priorReceiptSha256
 $stream=$null;$completed=$false;$journalOwned=$false
 try{
  $stream=[IO.FileStream]::new($plan.journal,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None);$journalOwned=$true
  $journal=[ordered]@{schemaVersion=1;operation='extension_assets_only';state='prepared';reviewedPlanSha256=$bundle.PlanSha256;sourceReleaseSha256=$ExpectedSha256;priorReceiptSha256=$plan.priorReceiptSha256;assets=@($plan.assets|ForEach-Object{[ordered]@{path=$_.path;previousSha256=$_.previousSha256;sha256=$_.sha256}});written=@();recovery='Do not reload the extension while this journal exists. Inspect owned hashes and receipt before authorized recovery.'}
  Write-KitsChromeUpdateJournal $stream $journal
  Assert-KitsChromeUpdateCurrent $plan $plan.priorReceiptSha256
  foreach($f in $pending){$dest=Join-Path $plan.privateDirectory $f.path;Assert-KitsChromePrivateFile $dest;if((Get-FileHash -LiteralPath $dest).Hash.ToLowerInvariant() -cne $f.previousSha256){throw 'asset_changed_after_review'};Write-KitsChromeOwnedFile $dest $f.after;$written.Add($f);$journal.state='updating';$journal.written=@($written|ForEach-Object{$_.path});Write-KitsChromeUpdateJournal $stream $journal}
  Assert-KitsChromeUpdateCurrent $plan $plan.priorReceiptSha256
  $updated=[Text.UTF8Encoding]::new($false).GetString($oldReceipt)|ConvertFrom-Json
  foreach($f in $updated.files){$match=@($pending|Where-Object{$_.path -ceq $f.path});if($match.Count -eq 1){$f.sha256=$match[0].sha256}}
  $updated|Add-Member -NotePropertyName extensionSourceReleaseSha256 -NotePropertyValue $ExpectedSha256 -Force
  $newReceipt=[Text.UTF8Encoding]::new($false).GetBytes(($updated|ConvertTo-Json -Depth 12)+"`n");$newReceiptHash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($newReceipt)).ToLowerInvariant()
  Write-KitsChromeOwnedFile $receipt $newReceipt
  Assert-KitsChromeUpdateCurrent $plan $newReceiptHash
  foreach($f in $pending){$dest=Join-Path $plan.privateDirectory $f.path;Assert-KitsChromePrivateFile $dest;if((Get-FileHash -LiteralPath $dest).Hash.ToLowerInvariant() -cne $f.sha256){throw 'updated_asset_unverified'}}
  $journal.state='completed';Write-KitsChromeUpdateJournal $stream $journal;$completed=$true
 }catch{
  if($journalOwned){$rollback=$true;foreach($f in $written){try{$dest=Join-Path $plan.privateDirectory $f.path;Assert-KitsChromePrivateFile $dest;if((Get-FileHash -LiteralPath $dest).Hash.ToLowerInvariant() -cne $f.sha256){throw 'unknown_asset_state'};Write-KitsChromeOwnedFile $dest $f.before}catch{$rollback=$false}}
   try{Assert-KitsChromePrivateFile $receipt;$actual=(Get-FileHash -LiteralPath $receipt).Hash.ToLowerInvariant();if($newReceiptHash -and $actual -ceq $newReceiptHash){Write-KitsChromeOwnedFile $receipt $oldReceipt}elseif($actual -cne $plan.priorReceiptSha256){throw 'unknown_receipt_state'}}catch{$rollback=$false}
   $journal.state=if($rollback){'rolled_back_requires_review'}else{'partial_unknown_requires_review'};try{Write-KitsChromeUpdateJournal $stream $journal}catch{};throw 'extension_update_requires_recovery'
  };throw
 }finally{if($stream){$stream.Dispose()};if($completed){Assert-KitsChromeNoLinks $plan.journal -File;Remove-Item -LiteralPath $plan.journal -Force}}
 return [ordered]@{ok=$true;phase='updated_manual_extension_reload_required';writes=$true;planSha256=$bundle.PlanSha256;version=$plan.nextVersion;extensionSourceReleaseSha256=$ExpectedSha256;preservedNativeReleaseSha256=$plan.preservedNativeReleaseSha256;nativeRegistrationChanged=$false;nativeHostChanged=$false;endpointChanged=$false;appChanged=$false;advertisingChanged=$false;manualStep=$plan.manualStep}
}
if($MyInvocation.InvocationName -eq '.'){return}
try{Invoke-KitsChromeExtensionUpdate @script:ChromeRankUpdateArguments|ConvertTo-Json -Depth 12;exit 0}catch{[ordered]@{ok=$false;phase='blocked';code='chrome_extension_update_unavailable';changesMayHaveStarted=[bool]$script:ChromeRankUpdateArguments.Apply;recovery='If extension-update-journal.json exists, do not reload the extension; inspect and recover the owned files first.'}|ConvertTo-Json -Compress;exit 1}
