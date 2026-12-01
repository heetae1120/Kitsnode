'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{spawnSync}=require('node:child_process');
test('Windows performance flags use explicit booleans and cannot inherit collection activation',{skip:process.platform!=='win32'},()=>{
 const pwsh=process.env.KITS_PWSH_PATH||path.join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','native','powershell','pwsh.exe');
 const script=`$ErrorActionPreference='Stop'; . $env:KITS_PERFORMANCE_HELPER; $taskInfo=[Diagnostics.ProcessStartInfo]::new();
 $names=@('KITS_ADMIN_PERFORMANCE_REPORTS','KITS_ADMIN_PERFORMANCE_HISTORY','KITS_ADMIN_PERFORMANCE_COLLECTION','KITS_ADMIN_DAILY_BUDGET'); foreach($name in $names){$taskInfo.Environment[$name]='inherited'};
 Set-KitsnodePerformanceEnvironment -ProcessInfo $taskInfo -Settings ([pscustomobject]@{}); if(@($names|Where-Object{$taskInfo.Environment.ContainsKey($_)}).Count -ne 0){throw 'inherited flags'};
 foreach($settings in @([pscustomobject]@{performanceCollectionEnabled=$true},[pscustomobject]@{performanceHistoryEnabled=$true},[pscustomobject]@{performanceReportsEnabled='true'},[pscustomobject]@{dailyBudgetEnabled=$true},[pscustomobject]@{dailyBudgetEnabled='true'})){ $blocked=$false;try{Set-KitsnodePerformanceEnvironment -ProcessInfo $taskInfo -Settings $settings}catch{$blocked=$true};if(-not $blocked){throw 'unsafe settings'} };
 Set-KitsnodePerformanceEnvironment -ProcessInfo $taskInfo -Settings ([pscustomobject]@{performanceReportsEnabled=$true;performanceHistoryEnabled=$true;performanceCollectionEnabled=$true;dailyBudgetEnabled=$true});
 if($taskInfo.Environment['KITS_ADMIN_PERFORMANCE_REPORTS'] -cne 'read_only' -or $taskInfo.Environment['KITS_ADMIN_PERFORMANCE_HISTORY'] -cne 'persist_365_days' -or $taskInfo.Environment['KITS_ADMIN_PERFORMANCE_COLLECTION'] -cne 'foreground_hourly' -or $taskInfo.Environment['KITS_ADMIN_DAILY_BUDGET'] -cne 'reported_stop'){throw 'missing explicit flags'};
 Set-KitsnodePerformanceEnvironment -ProcessInfo $taskInfo -Settings ([pscustomobject]@{performanceReportsEnabled=$false;performanceHistoryEnabled=$false;performanceCollectionEnabled=$false;dailyBudgetEnabled=$false});if(@($names|Where-Object{$taskInfo.Environment.ContainsKey($_)}).Count -ne 0){throw 'disabled flags'};Write-Output 'PASS'`;
 const result=spawnSync(pwsh,['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:10000,env:{...process.env,KITS_PERFORMANCE_HELPER:path.resolve(__dirname,'../../scripts/admin-performance-settings.ps1')}});
 assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),'PASS');
});
