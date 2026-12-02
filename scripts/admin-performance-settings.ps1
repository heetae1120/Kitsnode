function Set-KitsnodePerformanceEnvironment {
  param([Parameter(Mandatory)]$ProcessInfo, [Parameter(Mandatory)]$Settings)
  foreach ($name in @('KITS_ADMIN_PERFORMANCE_REPORTS','KITS_ADMIN_PERFORMANCE_HISTORY','KITS_ADMIN_PERFORMANCE_COLLECTION','KITS_ADMIN_DAILY_BUDGET','KITS_ADMIN_EXECUTION_CONTROL','KITS_ADMIN_RULE_PREPARATION','KITS_ADMIN_EXECUTION_WORKER','KITS_ADMIN_WORKER_ESTIMATE_POLICY','KITS_ADMIN_WORKER_DEVICE_BINDING','KITS_ADMIN_WORKER_MAX_TARGETS','KITS_ADMIN_WORKER_OPERATION_ID','KITS_AUTOBID_WORKER_DATABASE_URL')) { $ProcessInfo.Environment.Remove($name) | Out-Null }
  foreach ($field in @('performanceReportsEnabled','performanceHistoryEnabled','performanceCollectionEnabled','dailyBudgetEnabled','executionControlEnabled','rulePreparationEnabled','executionWorkerEnabled')) {
    if ($null -ne $Settings.PSObject.Properties[$field] -and $Settings.$field -isnot [bool]) { throw 'Invalid performance configuration.' }
  }
  if ($Settings.performanceHistoryEnabled -eq $true -and $Settings.performanceReportsEnabled -ne $true) { throw 'Performance reports required for history.' }
  if ($Settings.performanceCollectionEnabled -eq $true -and $Settings.performanceHistoryEnabled -ne $true) { throw 'Performance history required for collection.' }
  if ($Settings.dailyBudgetEnabled -eq $true -and $Settings.performanceCollectionEnabled -ne $true) { throw 'Foreground collection required for daily budget.' }
  if ($Settings.executionControlEnabled -eq $true -and $Settings.dailyBudgetEnabled -ne $true) { throw 'Daily budget required for execution controls.' }
  if ($Settings.executionControlEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_EXECUTION_CONTROL'] = 'reviewed_rules' }
  if ($Settings.rulePreparationEnabled -eq $true -and $Settings.executionControlEnabled -ne $true) { throw 'Execution controls required for rule preparation.' }
  if ($Settings.rulePreparationEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_RULE_PREPARATION'] = 'reviewed_draft' }
  if ($Settings.executionWorkerEnabled -eq $true) {
    if ($Settings.rulePreparationEnabled -ne $true -or $Settings.workerEstimatePolicy -cne 'naver_average_position_bid_v1' -or ($null -ne $Settings.workerDeviceBindingPolicy -and $Settings.workerDeviceBindingPolicy -cnotin @('provider_echo','reviewed_request_contract'))) { throw 'Explicit reviewed execution worker policy required.' }
    if ($null -ne $Settings.workerMaxRefreshTargets -and (($Settings.workerMaxRefreshTargets -isnot [int] -and $Settings.workerMaxRefreshTargets -isnot [long]) -or $Settings.workerMaxRefreshTargets -lt 1 -or $Settings.workerMaxRefreshTargets -gt 100)) { throw 'Invalid worker capacity.' }
    $ProcessInfo.Environment['KITS_ADMIN_WORKER_MAX_TARGETS']=if($null -eq $Settings.workerMaxRefreshTargets){'5'}else{[string]$Settings.workerMaxRefreshTargets}
    $ProcessInfo.Environment['KITS_ADMIN_EXECUTION_WORKER']='approved_rules'
    $ProcessInfo.Environment['KITS_ADMIN_WORKER_ESTIMATE_POLICY']='naver_average_position_bid_v1'
    $ProcessInfo.Environment['KITS_ADMIN_WORKER_DEVICE_BINDING']=if($null -eq $Settings.workerDeviceBindingPolicy){'provider_echo'}else{$Settings.workerDeviceBindingPolicy}
  }
  if ($Settings.performanceReportsEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_REPORTS'] = 'read_only' }
  if ($Settings.performanceHistoryEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_HISTORY'] = 'persist_365_days' }
  if ($Settings.performanceCollectionEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_COLLECTION'] = 'foreground_hourly' }
  if ($Settings.dailyBudgetEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_DAILY_BUDGET'] = 'reported_stop' }
}
