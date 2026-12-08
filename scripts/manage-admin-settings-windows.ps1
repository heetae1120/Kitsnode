#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[ValidateSet('Preview','Apply','RecoveryPreview','Recover')][string]$Action='Preview',[ValidateSet('off','reports','budget','controls','operations','worker','keyword_worker')][string]$Profile='off',[string]$ReviewDigest,[long]$ReviewedAtMs,[string]$EstimatePolicy,[ValidateSet('provider_echo','reviewed_request_contract')][string]$DeviceBinding,[int]$MaxTargets=5,[ValidateSet('finish','rollback')][string]$RecoveryAction='rollback',[string]$AdministratorLoginId,[string]$AdministratorAuthEmail,[ValidateSet('read_only','reviewed_write')][string]$CampaignBudgetWrite,[ValidateSet('desktop-isolated-pc-v1','chrome-existing-pc-v1')][string]$RankCollectorSource)
$ErrorActionPreference='Stop';$child=$null
try{
 if($PSBoundParameters.ContainsKey('CampaignBudgetWrite')){foreach($parameter in @('EstimatePolicy','DeviceBinding','MaxTargets','AdministratorLoginId','AdministratorAuthEmail')){if($PSBoundParameters.ContainsKey($parameter)){throw 'campaign_budget_option_requires_unchanged_settings'}}}
 if($PSBoundParameters.ContainsKey('AdministratorLoginId') -ne $PSBoundParameters.ContainsKey('AdministratorAuthEmail')){throw 'invalid_administrator_login'}
 if($PSBoundParameters.ContainsKey('RankCollectorSource')){foreach($parameter in @('CampaignBudgetWrite','EstimatePolicy','DeviceBinding','MaxTargets','AdministratorLoginId','AdministratorAuthEmail')){if($PSBoundParameters.ContainsKey($parameter)){throw 'rank_source_option_requires_unchanged_settings'}}}
 $node=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../runtime/node/node.exe'));if(-not(Test-Path -LiteralPath $node -PathType Leaf)){$node=Join-Path $env:USERPROFILE 'node24-kits/node-v24.14.1-win-x64/node.exe';if(-not(Test-Path -LiteralPath $node -PathType Leaf)){$node=(Get-Command node.exe -ErrorAction Stop).Source}}
 $info=[Diagnostics.ProcessStartInfo]::new($node);$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
 foreach($key in @($info.Environment.Keys)){if($key -like 'KITS_*' -or $key -in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGPASSWORD','PGOPTIONS','DATABASE_URL','ELECTRON_RUN_AS_NODE','PSModulePath')){$info.Environment.Remove($key)|Out-Null}}
 $mode=@{Preview='preview';Apply='apply';RecoveryPreview='recovery-preview';Recover='recover'}[$Action]
 foreach($argument in @((Join-Path $PSScriptRoot 'manage-admin-settings.mjs'),$mode,'--settings-directory',$SettingsDirectory,'--profile',$Profile)){$info.ArgumentList.Add($argument)}
 if($PSBoundParameters.ContainsKey('AdministratorLoginId')){foreach($argument in @('--login-id',$AdministratorLoginId,'--login-email',$AdministratorAuthEmail)){$info.ArgumentList.Add($argument)}}
 if($Action -in @('Apply','Recover')){foreach($argument in @('--review-digest',$ReviewDigest,'--reviewed-at-ms',[string]$ReviewedAtMs)){$info.ArgumentList.Add($argument)}}
 if($Action -in @('RecoveryPreview','Recover')){foreach($argument in @('--recovery-action',$RecoveryAction)){$info.ArgumentList.Add($argument)}}
 if($PSBoundParameters.ContainsKey('CampaignBudgetWrite')){foreach($argument in @('--campaign-budget-write',$CampaignBudgetWrite)){$info.ArgumentList.Add($argument)}}
 if($PSBoundParameters.ContainsKey('RankCollectorSource')){foreach($argument in @('--rank-collector-source',$RankCollectorSource)){$info.ArgumentList.Add($argument)}}
 if($Profile -in @('worker','keyword_worker') -and -not $PSBoundParameters.ContainsKey('CampaignBudgetWrite') -and -not $PSBoundParameters.ContainsKey('RankCollectorSource')){
  $workerEstimate=$EstimatePolicy;$workerTargets=$MaxTargets
  if($Profile -ceq 'keyword_worker'){if(-not $PSBoundParameters.ContainsKey('EstimatePolicy')){$workerEstimate='observed_keyword_rank_pc_v1'};if(-not $PSBoundParameters.ContainsKey('MaxTargets')){$workerTargets=1}}
  foreach($argument in @('--estimate-policy',$workerEstimate,'--device-binding',$DeviceBinding,'--max-targets',[string]$workerTargets)){$info.ArgumentList.Add($argument)}
 }
 $child=[Diagnostics.Process]::Start($info);$output=$child.StandardOutput.ReadToEndAsync();$errors=$child.StandardError.ReadToEndAsync();if(-not $child.WaitForExit(45000)){$child.Kill($true);throw 'settings_management_timeout'}
 $text=$output.GetAwaiter().GetResult();$null=$errors.GetAwaiter().GetResult();if($text.Length -gt 8192){throw 'invalid_settings_result'};$report=$text|ConvertFrom-Json
 if($report.ok -isnot [bool]){throw 'invalid_settings_result'}
 Write-Output ($report|ConvertTo-Json -Depth 8 -Compress);exit $child.ExitCode
}catch{Write-Output '{"ok":false,"code":"settings_management_failed"}';exit 1}
finally{if($null -ne $child){if(-not $child.HasExited){$child.Kill($true)};$child.Dispose()}}
