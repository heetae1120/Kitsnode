#requires -Version 7.0
param([string]$SettingsDirectory=(Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'),[ValidateRange(1,100)][int]$Limit=50,[string]$AfterAttemptId,[Alias('?')][switch]$Help)
$ErrorActionPreference='Stop'
if($Help){Write-Host 'review-uncertain-attempts-windows.cmd [-Limit 1..100] [-AfterAttemptId <opaque UUID>]';Write-Host 'Owner-only read-only snapshot. Never retries, reconciles, starts or enables bidding.';return}
. (Join-Path $PSScriptRoot 'provision-admin-standalone-windows.ps1') -SettingsDirectory $SettingsDirectory
. (Join-Path $PSScriptRoot 'admin-settings-guard.ps1')

function ConvertTo-KitsnodeUncertainAttemptReport {
 param($Value,[int]$ChildExitCode=1,[int]$PageLimit=50)
 $ids=@('database_read_only','owner_connection','designated_administrator','installed_baseline');$checks=[ordered]@{}
 foreach($id in $ids){$checks[$id]=$Value.checks.$id -is [bool] -and $Value.checks.$id -eq $true}
 $failure=[pscustomobject]@{ok=$false;phase='failed';readOnly=$true;retry='disabled';checks=$checks;code='uncertain_review_failed'}
 if($Value.ok -isnot [bool] -or -not $Value.ok -or $ChildExitCode -ne 0 -or $Value.phase -cne 'reviewed' -or $Value.readOnly -isnot [bool] -or -not $Value.readOnly -or $Value.retry -cne 'disabled' -or @($checks.Values|Where-Object{-not $_}).Count){return $failure}
 $states=@('claimed','sending','consumed','paused','unconfirmed');$counts=[ordered]@{};$total=[long]0
 foreach($state in $states){$count=$Value.counts.$state;if(($count -isnot [long] -and $count -isnot [int]) -or $count -lt 0 -or $count -gt 9007199254740991){return $failure};$counts[$state]=$count;$total+=$count}
 if($total -gt 9007199254740991 -or $Value.counts.total -ne $total){return $failure};$counts.total=$total
 if(($Value.snapshot.atMs -isnot [long] -and $Value.snapshot.atMs -isnot [int]) -or $Value.snapshot.atMs -lt 0 -or $Value.snapshot.atMs -gt 9007199254740991 -or $Value.snapshot.scope -cne 'single_database_snapshot' -or $Value.snapshot.subsequentChanges -cne 'not_observed' -or $Value.hasMore -isnot [bool] -or $Value.cases -isnot [Array] -or $Value.cases.Count -gt $PageLimit -or $total -lt $Value.cases.Count){return $failure}
 $cases=[Collections.Generic.List[object]]::new();$seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 $classifications=@{claimed='unfinished_claim';sending='unfinished_dispatch_preparation';consumed='dispatch_may_have_occurred';paused='external_change_review';unconfirmed='remote_result_unknown'}
 $scopeKeys=@('historicalPresent','currentRulePresent','currentConnectionPresent','currentRuleMatchesHistoricalFields','currentConnectionMatchesHistoricalFields')
 foreach($case in $Value.cases){
  if($case.attemptId -isnot [string] -or $case.attemptId -cnotmatch '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' -or -not $seen.Add($case.attemptId) -or $case.state -cnotin $states -or ($case.attemptVersion -isnot [int] -and $case.attemptVersion -isnot [long]) -or $case.attemptVersion -lt 0 -or $case.attemptVersion -gt 9007199254740991){return $failure}
  $scope=[ordered]@{};foreach($key in $scopeKeys){if($case.scopeFields.$key -isnot [bool]){return $failure};$scope[$key]=$case.scopeFields.$key}
  $evidence=[Collections.Generic.List[string]]::new();if(-not $scope.historicalPresent){$evidence.Add('historical_scope_missing')};foreach($key in @('independent_remote_request_finality','independent_worker_fencing','authorized_current_observation')){$evidence.Add($key)}
  if(-not $scope.currentRulePresent -or -not $scope.currentRuleMatchesHistoricalFields){$evidence.Add('current_rule_scope_differs_or_missing')};if(-not $scope.currentConnectionPresent -or -not $scope.currentConnectionMatchesHistoricalFields){$evidence.Add('current_connection_generation_differs_or_missing')}
  $cases.Add([pscustomobject]@{attemptId=$case.attemptId;attemptVersion=$case.attemptVersion;state=$case.state;classification=$classifications[$case.state];action='keep_quarantined';retry='disabled';originalOutcome='unknown';scopeFields=$scope;evidenceRequiresReview=@($evidence.ToArray())})
 }
 if($Value.hasMore){if($cases.Count -ne $PageLimit -or $Value.nextCursor -cne $cases[$cases.Count-1].attemptId){return $failure}}elseif($null -ne $Value.nextCursor){return $failure}
 return [pscustomobject]@{ok=$true;phase='reviewed';readOnly=$true;retry='disabled';checks=$checks;snapshot=[ordered]@{scope='single_database_snapshot';atMs=$Value.snapshot.atMs;subsequentChanges='not_observed'};counts=$counts;cases=@($cases.ToArray());hasMore=$Value.hasMore;nextCursor=$Value.nextCursor;policy=[ordered]@{automaticRetry=$false;changesLedger=$false;changesRules=$false;changesApprovals=$false;requestsNaver=$false;originalOutcome='unknown';settlementProvider='not_configured';insufficientEvidence=@('matching_current_bid','elapsed_time','worker_termination','program_restart','manual_settled_flag');requires=@('independent_remote_request_finality','independent_worker_fencing','authorized_current_observation','review_rule_approval','explicit_rule_start')}}
}

function Invoke-KitsnodeUncertainAttemptReview {
 param([string]$Directory,[int]$PageLimit=50,[string]$After)
 $child=$null;$info=$null;$lease=$null
 try{
  if($PageLimit -lt 1 -or $PageLimit -gt 100 -or $After -and $After -cnotmatch '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$'){throw 'invalid_page'}
  $lease=Open-KitsnodePublicSettingsLease -SettingsDirectory $Directory -MaintenanceStop
  $info=New-KitsnodeStandaloneProcessInfo -Directory $Directory
  $allowed=@('KITS_ADMIN_REQUEST_ORIGIN','KITS_ADMIN_PUBLIC_ORIGIN','KITS_ADMIN_SUPABASE_REF','KITS_ADMIN_PUBLISHABLE_KEY','KITS_ADMIN_ACTOR_ID','KITS_ADMIN_SERVER_PORT','KITS_ADMIN_TLS_CERTIFICATE_PATH','KITS_ADMIN_TLS_PRIVATE_KEY_PATH','KITS_ADMIN_DATABASE_CA_PATH','KITS_ADMIN_DATABASE_CA_SHA256','KITS_AUTOBID_DATABASE_URL')
  foreach($key in @($info.Environment.Keys)){if($key -like 'KITS_*' -and $key -notin $allowed -or $key -in @('NODE_OPTIONS','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED','PGPASSWORD','PGOPTIONS','DATABASE_URL','ELECTRON_RUN_AS_NODE','PSModulePath')){$info.Environment.Remove($key)|Out-Null}}
  $info.ArgumentList.Clear();$info.ArgumentList.Add((Join-Path $PSScriptRoot 'review-uncertain-attempts.mjs'))
  $info.Environment['KITS_ADMIN_UNCERTAIN_REVIEW']='read_only';$info.Environment['KITS_ADMIN_UNCERTAIN_LIMIT']=[string]$PageLimit;if($After){$info.Environment['KITS_ADMIN_UNCERTAIN_AFTER']=$After}
  if(-not ('KitsnodeUncertainReviewCapture' -as [type])){Add-Type -TypeDefinition @'
using System.IO;using System.Text;using System.Threading.Tasks;
public static class KitsnodeUncertainReviewCapture {public static async Task<string> ReadAsync(StreamReader reader,int limit){var result=new StringBuilder();var buffer=new char[4096];bool overflow=false;int n;while((n=await reader.ReadAsync(buffer,0,buffer.Length).ConfigureAwait(false))>0){if(!overflow&&n<=limit-result.Length)result.Append(buffer,0,n);else overflow=true;}return overflow?null:result.ToString();}}
'@}
  $child=[Diagnostics.Process]::Start($info);$info.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null
  $output=[KitsnodeUncertainReviewCapture]::ReadAsync($child.StandardOutput,262144);$errors=[KitsnodeUncertainReviewCapture]::ReadAsync($child.StandardError,0)
  if(-not $child.WaitForExit(45000)){$child.Kill();throw 'review_timeout'}
  if(-not [Threading.Tasks.Task]::WhenAll([Threading.Tasks.Task[]]@($output,$errors)).Wait(5000)){throw 'review_timeout'}
  $value=$output.GetAwaiter().GetResult()|ConvertFrom-Json;$report=ConvertTo-KitsnodeUncertainAttemptReport -Value $value -ChildExitCode $child.ExitCode -PageLimit $PageLimit
  Write-Output ($report|ConvertTo-Json -Depth 9 -Compress);return $(if($report.ok){0}else{1})
 }catch{Write-Output '{"ok":false,"phase":"failed","readOnly":true,"retry":"disabled","code":"uncertain_review_failed"}';return 1}
 finally{if($null -ne $info){$info.Environment.Remove('KITS_AUTOBID_DATABASE_URL')|Out-Null};if($null -ne $child){if(-not $child.HasExited){$child.Kill()};$child.Dispose()};Close-KitsnodePublicSettingsLease $lease}
}
if($MyInvocation.InvocationName -ne '.'){$items=@(Invoke-KitsnodeUncertainAttemptReview -Directory $SettingsDirectory -PageLimit $Limit -After $AfterAttemptId);$exitCode=$items[-1];foreach($item in $items[0..($items.Count-2)]){Write-Output $item};exit $exitCode}
