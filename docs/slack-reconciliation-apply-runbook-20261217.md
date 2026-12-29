# Slack 영수증 대사 수정본 적용 준비 — 2026-12-17

## 23시 종료 확인 후 실행 스크립트 준비

root가 QPD330 23:01:52 OFF 및 23:02:06 실제 종료 Slack 영수증 확인을 전달했다. root의 기존 서버 변경으로 현재 release는 `78c0e20ed182a16970fbbf48e56c5576b9487208879543965cb7964c9156ea48`가 되어 **21시 기준 stage는 재사용하지 않았다**. 실제 최신 validator/manifest를 다시 읽어 stage를 생성·검증했다. 새 후보 release는 `9c25c67aa6f1f3881f1ae92736f7df7f7dd512b94cca58daab108abc5e2c3527`이다. 동적 적용 기준은 `deployment-baseline.json`과 `stage-verified.json`이며, 아래 과거 준비 해시는 역사 기록이다.

현재 실행 가능한 새 스크립트는 `tmp/diagnostic-review-fixes-20261217/apply-slack.ps1`, 감사 보조는 같은 폴더 `ledger-audit.py`다. PowerShell AST 구문 검사 오류0, 스크립트 SHA `57B09357BE73B4575ACBE54E60E378D4500613853EC09361FFD232135119F62A`. `-EndVerified`가 필수다. 실행 전 fresh baseline·candidate manifest 확인, 본인 정비 잠금·Rui maintenance tick drain, sending0/SQLite backup, 정확한 PID 중지, 두 파일 교체, 단일 worker/supervisor·설정·영수증 보존 검증 및 코드만 rollback을 구현했다. helper 작성 에이전트는 스크립트를 실행하거나 운영을 변경하지 않았다. 실제 실행은 root 한 명이 수행한다.

**현재 준비만 완료. 실제 배포·정비 잠금·프로세스 종료·서비스 재시작·Slack 발송은 하지 않았다.** 사용자가 승인한 QPD330 23시 종료 OFF·종료 알림 실제 확인 이후에만 root 또는 같은 작업을 이어받은 에이전트가 단일 담당자로 수행한다. 시간 경과만으로 종료 확인을 대신하지 않는다.

## 소스·검증 후보

- 실제 소스 checkout: `C:/Users/윤준호/.codex/worktrees/ad-slack-lifecycle/intranet`, branch `codex/ad-slack-lifecycle`.
- 동기화할 파일: `scripts/windows-server/app/rui_lifecycle.py`. 현재 소스와 실제 `C:/KitsServer/app/rui_lifecycle.py` SHA는 모두 `658e7db9439e91b62cad0d4595fcca177b4c2268c71c5212ba59f753c72f9dad`로 같다. 소스 파일은 Git untracked이므로 기존 작업을 보존하고 기준 해시 재확인 후 후보만 복사한다. 인트라넷 문서 저장소에는 같은 런타임 경로가 없다. 웹 배포를 추가하지 않는다.
- 후보 디렉터리(이하 `$taskArt`): `C:/Users/윤준호/kitsnode-autobid/tmp/diagnostic-review-fixes-20261217`.
- 후보 `rui_lifecycle.py`: SHA `314d1500291a8f2411774440b866d770bfbd10a3d711be026e798dbf5013faab`.
- 실제 배포 기준: runtime release `31c1ebac8260e366bec04d6328f3822d9b6d24d3e9916e820c753ecf135217f6`; validator SHA `CDABB2C7103A9E67B6305CF17DDFC628A0270944D6F02055769D531E16AA7D7D`; manifest SHA `4DEB6D523B187C28E9F94D948D8C1F01A3080DDB886DDA66B2E3ECABEE937463`.
- `prepare-slack-stage.py`는 현재 설치의 validator/FILES 계약으로 검증된 파일만 stage에 복사하고 lifecycle 1개와 manifest만 바꾼다. canonical 스킬·역할·다른 런타임 변경은 넣지 않는다. 실행 검증 완료: 후보 release `da82e20d8b1505b43f51c52c02149873e020eff2ba37c48b53a86de8599f1080`, role11/procedure30, 실제 runtime 변경0.
- stage: `$taskArt/runtime-stage/app`; manifest 기준은 `$taskArt/deployment-baseline.json`, 검증 영수증은 `stage-verified.json`.

## 적용 전 필수 근거

1. QPD330의 같은 armId/회차가 native `off_confirmed`이고 캠페인·그룹·소재 실제 GET 모두 OFF. 해당 회차 종료 `result`의 delivered 영수증과 실제 Slack 메시지/첨부를 재조회한다. 미확정 OFF나 미확정 파일 전달이 진행 중이면 중단한다.
2. QP2000C 종료 원장·설정·저장된 예약은 그대로 보존한다. native 교체와 Slack 교체는 root 한 명이 순차 처리한다.
3. 현재 코드가 기준 해시와 같고 검증이 통과해야 한다. 다른 작업으로 바뀌었으면 옛 stage를 강제 덮어쓰지 않고 새 기준에서 이 1개 patch만 다시 준비한다.
4. 아래 서비스의 실제 task 계정은 `LOCAL SERVICE`, 실행은 `C:/KitsServer/runtime/python/pythonw.exe -u C:/KitsServer/app/slack_supervisor.py --server-root C:/KitsServer`이다. 현재 task enabled/Boot 설정과 사용자 설정 파일을 변경하지 않는다. 사용자 로그인용 별도 작업자를 추가하지 않는다.

## 공식 절차의 적용 명령

지난 실제 적용 절차는 `C:/KitsServer/artifacts/reservation-recovery-20261217/apply-slack.ps1`이다. **옛 스크립트를 그대로 실행하면 옛 후보/기준을 적용하므로 금지한다.** 다음 값으로 새 적용 스크립트를 만들고 검사한다:

```powershell
$taskRoot='C:/KitsServer'
$taskArt='C:/Users/윤준호/kitsnode-autobid/tmp/diagnostic-review-fixes-20261217'
$taskStage=Join-Path $taskArt 'runtime-stage/app'
$taskPause=Join-Path $taskRoot 'data/ai-maintenance.pause'
$taskOwner='slack-reconciliation-20261217'
$taskFiles=@('rui_lifecycle.py','skill_deployment_manifest.json')
$taskBackup=Join-Path $taskRoot ('backups/slack-reconciliation-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
$taskBaseline=Get-Content "$taskArt/deployment-baseline.json" -Raw|ConvertFrom-Json
```

새 스크립트는 기존 `apply-slack.ps1`의 기준 해시 재확인·manifest 검사·백업·두 파일 교체·실패 rollback·본인 소유 잠금 해제 순서를 유지하고, 아래 admission을 **추가**한다. 실제 명령 실행은 종료 확인 이후다.

```powershell
# 기준 hash 3개를 Get-FileHash로 deployment-baseline.json과 대조한다.
& "$taskRoot/runtime/python/python.exe" "$taskStage/skill_registry_health.py"
# skillReleaseVerified=true와 위 후보 release 해시 확인.
& "$taskRoot/runtime/python/python.exe" "$taskRoot/app/slack_direct_maintenance.py" --database "$taskRoot/data/jobs.sqlite3" --pause-file $taskPause --owner $taskOwner
if($LASTEXITCODE -ne 0){throw 'maintenance_unavailable'}
& "$taskRoot/runtime/python/python.exe" "$taskRoot/app/collaboration_preflight.py"
```

`restartWithoutModelCallsSafe=true`를 확인한다. 이어 `data/rui-status.json`이 신선한 `state=maintenance`를 반환할 때까지 10초 루프를 기다린다. 이 상태는 이전 tick의 성과 수집/외부 전달이 끝난 뒤 다음 tick이 정비 잠금을 확인했다는 근거다. 단순 12초 sleep만으로 대신하지 않는다. 작업자가 정비 상태로 들어가지 않거나 Rui `sending`이 남아 있으면 멈춘다.

```powershell
Stop-ScheduledTask -TaskName 'Kits-Slack-Bridge'
```

기존 `slack-worker-status.json` PID와 supervisor PID가 종료됐는지 확인한다. 남은 PID는 실행 파일·정확한 `slack_bridge.py`/`slack_supervisor.py` command line을 검증하고, 위 정비/idle 근거가 있을 때만 기존 공식 절차로 종료한다. 모호한 PID 또는 Windows 권한 오류로 종료를 확인할 수 없으면 새 작업자를 중복 실행하지 않는다.

중지 후 새 백업 폴더에 두 런타임 파일을 보관한다. `config/`의 경로·파일 SHA 스냅샷도 유지한다. Rui DB는 SQLite read-only connection의 `backup()`으로 일관된 격리 스냅샷을 만들고, lifecycle 행별 `id/state/text/receipt/path/sha256` SHA를 별도 영수증으로 기록한다. 원문/자격증명은 로그로 출력하지 않는다. DB를 직접 복사하려면 WAL/SHM 누락 위험이 있으므로 SQLite backup API를 우선한다.

기준 hash를 다시 대조한 후 **두 파일만** 교체한다:

```powershell
foreach($taskFile in $taskFiles){Copy-Item -LiteralPath "$taskRoot/app/$taskFile" -Destination (Join-Path $taskBackup $taskFile)}
foreach($taskFile in $taskFiles){Copy-Item -LiteralPath "$taskStage/$taskFile" -Destination "$taskRoot/app/$taskFile" -Force}
& "$taskRoot/runtime/python/python.exe" "$taskRoot/app/skill_registry_health.py"
if($LASTEXITCODE -ne 0){throw 'installed_verification_failed'}
Start-ScheduledTask -TaskName 'Kits-Slack-Bridge'
```

`jobs.sqlite3`·`rui.sqlite3`·발송/중복 방지 원장·큐 파일·설정은 교체/초기화하지 않는다. 정상 교체 대상은 lifecycle module과 검증 manifest뿐이다. 시스템 실행 정책 변경이나 별도 사용자 세션 서비스를 추가하지 않는다. 관리 권한이 필요한 실행 시에는 기존 한 번의 관리자 PowerShell 절차를 사용한다.

## 완료 검증과 rollback

- 실제 설치 hash가 후보와 같고 `skillReleaseVerified=true`, 동일 role11/procedure30인지 확인.
- 기존 PID 종료 및 새 worker PID의 신선한 `connected=true` 확인. task enabled/Boot/LocalService 보존 확인.
- SQLite `quick_check=ok`, 기존 delivered 행의 본문·영수증 불변 확인. 기존 uncertain 텍스트가 같은 client message ID의 실제 Slack 메시지와 대사되어 delivered가 되는 것은 허용한다. uncertain PDF의 재업로드나 새 client message ID 발송은 허용하지 않는다.
- 이 후보 적용 검증 목적으로 새 Slack 메시지를 발송하거나 기존 원장을 지우지 않는다. 기존 종료 메시지 중복0·새 송신 없이 영수증 대사만 수행됐는지 확인.
- 모든 검증 이후에만 본인이 생성한 잠금을 해제한다:

```powershell
if((Test-Path -LiteralPath $taskPause) -and [IO.File]::ReadAllText($taskPause) -ceq $taskOwner){Remove-Item -LiteralPath $taskPause}
```

오류가 나면 single writer/정비 상태를 유지한 채 기존 작업자를 중지하고 **백업된 두 코드 파일만** 되돌린다. 전체 DB를 과거로 복원하면 이미 전달된 메시지를 다시 보낼 수 있으므로 DB rollback을 하지 않는다.

```powershell
Stop-ScheduledTask -TaskName 'Kits-Slack-Bridge'
# 기존 worker 종료·idle를 확인한 뒤:
foreach($taskFile in $taskFiles){Copy-Item -LiteralPath (Join-Path $taskBackup $taskFile) -Destination "$taskRoot/app/$taskFile" -Force}
& "$taskRoot/runtime/python/python.exe" "$taskRoot/app/skill_registry_health.py"
Start-ScheduledTask -TaskName 'Kits-Slack-Bridge'
```

기존/복구 버전 연결이 확인되면 본인 소유 잠금만 해제하고 실패 이유·복구 버전·보존된 영수증을 저장한다. 원장 결과가 불명확하면 pending/uncertain을 그대로 두며 임의 재전송하지 않는다.
