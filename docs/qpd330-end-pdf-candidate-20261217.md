# QPD330 종료 PDF 생성 실패 진단·후보 — 2026-12-17

23시 종료 회차의 lifecycle `87c53aa8900cf4be0684df5cd4cb5cc0c62bc7e791574aecedcf0e67bb3db25b`를 읽기 전용으로 조사했다. 원장은 delivered, path/sha256=null이며 성과 시간행은2개, 노출65·클릭2·광고비110원·구매0이다. 전달된 기존 메시지·발송 영수증·행은 수정하거나 재발송하지 않았다.

## 확인 근거

- 실제 회차 body와 실제 수집 원본 `C:/KitsServer/data/diagnostic-api/298aaa43-58d4-5f04-ad00-e8e1e2a2ce96.data.json`을 격리 임시 폴더에서 현재 실제 renderer에 입력하면 PDF50,517바이트가 생성된다. 템플릿 무결성 검사도 통과한다.
- 실제 광고문서 보관소에는 해당 occurrence의 고정 보관 token `ea4f8573be81` 폴더가 없다. 실패는 정상 보관 이전 단계에 있다.
- `ad_report_policy.archive()`는 보관 경로를 `checked_directory(base)`로 검사해 드라이브 루트부터 사용자 프로필·OneDrive의 부모 폴더까지 `mkdir/lstat`한다. LocalService 쓰기·읽기는 보호된 programReportRoot 이하에 허용되어 있지만 `C:/Users/윤준호`, OneDrive와 Documents 부모 ACL에는 LocalService 읽기 허용이 없다. 기존 원본 읽기·저장은 trusted report root를 base로 삼아 이 부모 접근을 요구하지 않는다.
- 기존 lifecycle은 renderer 예외를 삼키고 안내 문구만 저장한다. 최초 자연 실패의 정확한 예외명/호출 stack을 과거 로그에서 복원하지는 못했다. 따라서 실제 LocalService에서의 다음 PDF 생성 검증은 별도로 남는다.

## 최소 수정

`archive()`에 선택적 `trusted_base`를 추가하고, lifecycle PDF 보관만 현재 관리 설정의 `programReportRoot`를 전달한다. 기존 보호 root의 stat·경로 포함·symlink 검사와 immutable 원본 검증을 유지한다. 사용자 프로필 권한을 넓히거나 보관 경로를 허용 root 밖으로 옮기지 않는다. 다른 archiver 호출의 기본 동작은 유지한다.

이 후보는 앞서 검증한 Slack Unicode 이모지 alias 대사를 함께 포함한다. 변경 모듈은 `rui_lifecycle.py`, `ad_report_policy.py` 두 개이며 검증 manifest를 추가로 교체한다. 정식 적용은 root 한 명이 담당한다.

## 검증

- 신규 PDF 회귀3개 통과: 보호된 부모 lstat 접근 거부를 가정하면 기존 unanchored 호출은 PermissionError, trusted root 호출은 정상 보관; 허용 root 밖 보관은 거부; 실제 QPD330 종료 body/시간 성과로 격리 PDF·구간성과원본 JSON 생성 성공.
- alias 회귀5개, 기존 lifecycle15개 통과. 실제 Slack 발송·PDF 업로드·행 초기화0.
- stage는 현재 실제 release `78c0e20ed182a16970fbbf48e56c5576b9487208879543965cb7964c9156ea48`의 검증된 전체 allowlist를 기준으로 두 모듈만 교체했다. 실제 validator 검증 통과. 새 release `bca50a83e224ddae04f50257614111dbf33f80483d79238a80ae85a40d9a45c5`.
- 후보 `tmp/diagnostic-review-fixes-20261217/pdf-candidate/`, 실행 준비 스크립트 `apply-slack.ps1`, PowerShell 구문 오류0. 최종 script SHA `C73904536898900CAE4D4A9FAD82C9ED641FB886CC61BFB95177CB29D6F9422F`.

후보·stage·스크립트 작성만 수행했다. 운영 서비스/코드 교체·재시작·발송은 수행하지 않았다. 이전 alias-only stage/script 대신 이 PDF 통합 후보를 검토하고 적용한다. 권한 부족으로 Stop-ScheduledTask가 거부되면 런타임 파일 교체 전 중단하고 본인이 만든 정비 잠금을 해제한다. 중지 요청이 성공했으나 worker 신원을 확인하지 못하는 경우에는 중복 재시작을 막기 위해 잠금을 유지하고 관리자 복구가 필요함을 보고한다.

최종 스크립트는 위 부분실패를 예방하도록 정비 잠금·StopTask **이전**에 기존 LocalService worker/supervisor의 정확한 CommandLine·ExecutablePath 접근을 검사한다. 현재 계정이 이를 읽을 수 없으면 `windows_administrator_required`로 운영 변경 전에 중단한다. 실제 관리자 실행은 root가 사용자에게 제공하는 하나의 최종 승인·실행 경로로 수행한다.

정상 적용 후에도 기존 delivered 종료 메시지의 `파일0` 결과를 몰래 바꾸거나 새 PDF를 업로드하지 않는다. 현재 동일 회차의 재전송이 아닌, 다음 승인된 실제 PDF 생성/보관 경로에서 LocalService 검증을 완료한다.
