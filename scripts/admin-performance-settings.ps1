function Set-KitsnodePerformanceEnvironment {
  param([Parameter(Mandatory)]$ProcessInfo, [Parameter(Mandatory)]$Settings)
  foreach ($name in @('KITS_ADMIN_GROUP_ADVERTISING','KITS_ADMIN_CROSS_EXCLUSIONS','KITS_ADMIN_RANK_OBSERVATIONS','KITS_ADMIN_RANK_COLLECTOR_SECRET','KITS_ADMIN_CHROME_RANK_COLLECTOR_SECRET','KITS_ADMIN_RANK_COLLECTOR_SOURCE','KITS_ADMIN_ADVERTISING_PROFILES','KITS_ADMIN_CAMPAIGN_BUDGET','KITS_ADMIN_PERFORMANCE_REPORTS','KITS_ADMIN_PERFORMANCE_HISTORY','KITS_ADMIN_PERFORMANCE_COLLECTION','KITS_ADMIN_DAILY_BUDGET','KITS_ADMIN_EXECUTION_CONTROL','KITS_ADMIN_RULE_PREPARATION','KITS_ADMIN_EXECUTION_WORKER','KITS_ADMIN_WORKER_ESTIMATE_POLICY','KITS_ADMIN_WORKER_DEVICE_BINDING','KITS_ADMIN_WORKER_MAX_TARGETS','KITS_ADMIN_WORKER_OPERATION_ID','KITS_AUTOBID_WORKER_DATABASE_URL')) { $ProcessInfo.Environment.Remove($name) | Out-Null }
  foreach ($field in @('crossExclusionsEnabled','crossExclusionsWriteEnabled','rankObservationsEnabled','groupAdvertisingEnabled','groupAdvertisingWriteEnabled','advertisingProfilesEnabled','campaignBudgetEnabled','campaignBudgetWriteEnabled','performanceReportsEnabled','performanceHistoryEnabled','performanceCollectionEnabled','dailyBudgetEnabled','executionControlEnabled','rulePreparationEnabled','executionWorkerEnabled')) {
    if ($null -ne $Settings.PSObject.Properties[$field] -and $Settings.$field -isnot [bool]) { throw 'Invalid performance configuration.' }
  }
  if (($Settings.crossExclusionsEnabled -eq $true -or $Settings.rankObservationsEnabled -eq $true) -and $Settings.advertisingProfilesEnabled -ne $true) { throw 'Saved profiles required for keyword operations.' }
  if ($Settings.groupAdvertisingWriteEnabled -eq $true -and $Settings.groupAdvertisingEnabled -ne $true) { throw 'Group advertising reads required for writes.' }
  if ($Settings.groupAdvertisingEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_GROUP_ADVERTISING'] = if ($Settings.groupAdvertisingWriteEnabled -eq $true) { 'reviewed_write' } else { 'read_only' } }
  if ($Settings.crossExclusionsWriteEnabled -eq $true -and $Settings.crossExclusionsEnabled -ne $true) { throw 'Cross exclusion review required for writes.' }
  if ($Settings.crossExclusionsEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_CROSS_EXCLUSIONS'] = if ($Settings.crossExclusionsWriteEnabled -eq $true) { 'reviewed_write' } else { 'read_only' } }
  $rankSource='desktop-isolated-pc-v1'
  if ($null -ne $Settings.PSObject.Properties['rankCollectorSource']) { if ($Settings.rankCollectorSource -isnot [string] -or $Settings.rankCollectorSource -cnotin @('desktop-isolated-pc-v1','chrome-existing-pc-v1')) { throw 'Invalid rank collector source.' };$rankSource=$Settings.rankCollectorSource }
  if ($Settings.rankObservationsEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_RANK_OBSERVATIONS'] = 'signed_desktop';$ProcessInfo.Environment['KITS_ADMIN_RANK_COLLECTOR_SOURCE']=$rankSource }
  if ($Settings.campaignBudgetWriteEnabled -eq $true -and $Settings.campaignBudgetEnabled -ne $true) { throw 'Campaign budget reads required for writes.' }
  if ($Settings.advertisingProfilesEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_ADVERTISING_PROFILES'] = 'saved_profiles' }
  if ($Settings.campaignBudgetEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_CAMPAIGN_BUDGET'] = if ($Settings.campaignBudgetWriteEnabled -eq $true) { 'reviewed_write' } else { 'read_only' } }
  if ($Settings.performanceHistoryEnabled -eq $true -and $Settings.performanceReportsEnabled -ne $true) { throw 'Performance reports required for history.' }
  if ($Settings.performanceCollectionEnabled -eq $true -and $Settings.performanceHistoryEnabled -ne $true) { throw 'Performance history required for collection.' }
  if ($Settings.dailyBudgetEnabled -eq $true -and $Settings.performanceCollectionEnabled -ne $true) { throw 'Foreground collection required for daily budget.' }
  if ($Settings.executionControlEnabled -eq $true -and $Settings.dailyBudgetEnabled -ne $true) { throw 'Daily budget required for execution controls.' }
  if ($Settings.executionControlEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_EXECUTION_CONTROL'] = 'reviewed_rules' }
  if ($Settings.rulePreparationEnabled -eq $true -and $Settings.executionControlEnabled -ne $true) { throw 'Execution controls required for rule preparation.' }
  if ($Settings.rulePreparationEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_RULE_PREPARATION'] = 'reviewed_draft' }
  if ($Settings.executionWorkerEnabled -eq $true) {
    if ($Settings.rulePreparationEnabled -ne $true -or $Settings.workerEstimatePolicy -cnotin @('naver_average_position_bid_v1','observed_keyword_rank_pc_v1') -or ($null -ne $Settings.workerDeviceBindingPolicy -and $Settings.workerDeviceBindingPolicy -cnotin @('provider_echo','reviewed_request_contract'))) { throw 'Explicit reviewed execution worker policy required.' }
    if ($Settings.workerEstimatePolicy -ceq 'observed_keyword_rank_pc_v1' -and ($Settings.advertisingProfilesEnabled -ne $true -or $Settings.rankObservationsEnabled -ne $true)) { throw 'Reviewed signed rank source and saved profiles required.' }
    if ($null -ne $Settings.workerMaxRefreshTargets -and (($Settings.workerMaxRefreshTargets -isnot [int] -and $Settings.workerMaxRefreshTargets -isnot [long]) -or $Settings.workerMaxRefreshTargets -lt 1 -or $Settings.workerMaxRefreshTargets -gt 100)) { throw 'Invalid worker capacity.' }
    $ProcessInfo.Environment['KITS_ADMIN_WORKER_MAX_TARGETS']=if($null -eq $Settings.workerMaxRefreshTargets){'5'}else{[string]$Settings.workerMaxRefreshTargets}
    $ProcessInfo.Environment['KITS_ADMIN_EXECUTION_WORKER']='approved_rules'
    $ProcessInfo.Environment['KITS_ADMIN_WORKER_ESTIMATE_POLICY']=$Settings.workerEstimatePolicy
    $ProcessInfo.Environment['KITS_ADMIN_WORKER_DEVICE_BINDING']=if($null -eq $Settings.workerDeviceBindingPolicy){'provider_echo'}else{$Settings.workerDeviceBindingPolicy}
  }
  if ($Settings.performanceReportsEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_REPORTS'] = 'read_only' }
  if ($Settings.performanceHistoryEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_HISTORY'] = 'persist_365_days' }
  if ($Settings.performanceCollectionEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_COLLECTION'] = 'foreground_hourly' }
  if ($Settings.dailyBudgetEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_DAILY_BUDGET'] = 'reported_stop' }
}
