function Set-KitsnodePerformanceEnvironment {
  param([Parameter(Mandatory)]$ProcessInfo, [Parameter(Mandatory)]$Settings)
  foreach ($name in @('KITS_ADMIN_PERFORMANCE_REPORTS','KITS_ADMIN_PERFORMANCE_HISTORY','KITS_ADMIN_PERFORMANCE_COLLECTION','KITS_ADMIN_DAILY_BUDGET')) { $ProcessInfo.Environment.Remove($name) | Out-Null }
  foreach ($field in @('performanceReportsEnabled','performanceHistoryEnabled','performanceCollectionEnabled','dailyBudgetEnabled')) {
    if ($null -ne $Settings.PSObject.Properties[$field] -and $Settings.$field -isnot [bool]) { throw 'Invalid performance configuration.' }
  }
  if ($Settings.performanceHistoryEnabled -eq $true -and $Settings.performanceReportsEnabled -ne $true) { throw 'Performance reports required for history.' }
  if ($Settings.performanceCollectionEnabled -eq $true -and $Settings.performanceHistoryEnabled -ne $true) { throw 'Performance history required for collection.' }
  if ($Settings.dailyBudgetEnabled -eq $true -and $Settings.performanceCollectionEnabled -ne $true) { throw 'Foreground collection required for daily budget.' }
  if ($Settings.performanceReportsEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_REPORTS'] = 'read_only' }
  if ($Settings.performanceHistoryEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_HISTORY'] = 'persist_365_days' }
  if ($Settings.performanceCollectionEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_PERFORMANCE_COLLECTION'] = 'foreground_hourly' }
  if ($Settings.dailyBudgetEnabled -eq $true) { $ProcessInfo.Environment['KITS_ADMIN_DAILY_BUDGET'] = 'reported_stop' }
}
