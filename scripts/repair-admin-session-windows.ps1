#requires -Version 7.0
# Local, deliberate recovery. No advertising control or automatic sign-in.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'recover-admin-session-windows.ps1')
function Read-RecoveryResult($items){
 $report=$items[0]|ConvertFrom-Json
 if($report.phase -eq 'application_running'){throw '앱 창의 X 버튼은 트레이에 앱을 남깁니다. File > Exit에서 완전 종료를 선택하고 이 도구를 다시 실행해 주세요.'}
 if($report.phase -eq 'issuance_unknown'){throw '로그인 발급 결과가 불명확하여 자동 복구할 수 없습니다. 관리자 확인이 필요합니다.'}
 return $report
}
try{
 Write-Host '현재 설치본과 로그인 복구 상태를 확인하는 중입니다.'
 $report=Read-RecoveryResult @(Invoke-KitsnodeSessionRecovery -Directory (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'))
 if($report.ok -eq $true -and $report.phase -eq 'no_recovery_needed'){Write-Host '정상입니다. 앱에서 로그인할 수 있습니다.';exit 0}
 if($report.phase -notin @('ready_to_resolve','session_not_confirmed') -or -not $report.operationId){throw '복구 상태를 확인할 수 없습니다. 잠금은 유지됩니다.'}
 if($report.phase -eq 'ready_to_resolve'){Write-Host '이전 세션이 서버에 없음을 확인했습니다. 로그인 잠금 기록을 정리합니다.'}
 else{Write-Host '앱에 기록된 이전 로그인 세션 한 개만 종료하고 로그인 잠금을 복구합니다.'}
 if((Read-Host '진행하려면 Y를 입력하세요') -cne 'Y'){Write-Host '복구를 취소했습니다.';exit 1}
 $repair=Read-RecoveryResult @(Invoke-KitsnodeSessionRecovery -Directory (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin') -ResolveChanges -ReviewedOperationId $report.operationId -TerminatePrevious:($report.phase -eq 'session_not_confirmed'))
 if($repair.ok -ne $true -or $repair.phase -ne 'resolved'){throw '복구를 확인하지 못했습니다. 잠금은 유지됩니다.'}
 $verified=Read-RecoveryResult @(Invoke-KitsnodeSessionRecovery -Directory (Join-Path $env:LOCALAPPDATA 'KitsnodeAdmin'))
 if($verified.ok -ne $true -or $verified.phase -ne 'no_recovery_needed'){throw '복구 후 재검사가 필요합니다.'}
 Write-Host '복구와 재검사가 완료됐습니다. 앱을 열어 다시 로그인해 주세요.'
}catch{Write-Host $_.Exception.Message;exit 1}
