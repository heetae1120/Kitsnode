# 운영 전 로컬 설정 보고서

`scripts/admin-operations-plan.mjs`는 관리자 서버와 앱의 **공개 설정 두 파일만** 읽어 연결 일치·기능 의존성·실행 정책을 보고한다. 파일을 변경하거나 프로그램을 시작하지 않는다. DB·Auth·네이버 요청, DPAPI 복호화, 인증서·비밀키 내용 조회, 관리자 활성화, 입찰 게이트 변경을 수행하지 않는다. 기본 위치는 `%LOCALAPPDATA%\KitsnodeAdmin`이다.

```powershell
& "$env:USERPROFILE\node24-kits\node-v24.14.1-win-x64\node.exe" `
  "$env:USERPROFILE\kitsnode-autobid\scripts\admin-operations-plan.mjs"
```

`--settings-directory '<설정 폴더 절대경로>'`로 별도 공개 설정을 읽을 수 있다. 입력 JSON은 정규 파일·상위 실제 경로를 확인하고 서버 32 KiB, 앱 8 KiB 이하로 제한한다. 링크·junction, 잘못된 JSON, 알 수 없는 설정 필드는 차단한다. 새 API 필드나 원본 UUID·프로젝트 ref·키·경로·오류 문구는 결과에 반환하지 않는다.

확인 항목은 프로젝트·관리자 UUID·publishable 키·loopback HTTPS 주소·공개 인증서 경로 결속과 아래 기능 의존성이다. `Set-KitsnodePerformanceEnvironment`의 현재 의존성과 같은 순서로 검사하며 값은 실제 boolean이어야 한다.

보고 → 지표 이력 → 포그라운드 정기 수집 → 당일 예산 → 실행 제어 → 설정 준비·승인 → 실행 워커

이 보고서는 JavaScript에서 파싱한 숫자 값을 검사한다. PowerShell은 JSON의 `5.0`·`5e0` 같은 표기를 실수형으로 읽어 처리량 설정을 거부할 수 있다. 처리량은 `5` 같은 정수 표기를 사용하며, 실제 시작 시의 PowerShell 검증이 최종 기준이다. 이 보고서가 시작 검증을 대체하지 않는다.

앱과 서버의 포그라운드 수집 설정도 일치해야 한다. 워커를 선택한 설정은 명시적 `naver_average_position_bid_v1` 모델, `provider_echo` 또는 검토한 `reviewed_request_contract`, 1~100개 처리량을 요구한다. 기본 처리량은 슬롯당 5개다. `retentionEnabled`는 별도 회원 보관 정리 유지보수의 서버 실행 옵션으로, 지표 365일 보관과 다른 항목이다. 현재 서버에서는 이 옵션을 켤 수 없으므로 보고서도 차단한다.

결과의 단계는 `configured_only`(검사한 공개 설정에서 기능 OFF), `requires_review`(기능 선택이 있어 별도 검토 필요), `blocked`(파일·설정 오류)다. `ok=true`는 로컬 설정 보고서 검사를 통과했다는 뜻이다. 입찰 실행 준비 완료나 실제 운영 상태 확인을 뜻하지 않는다. `ready` 필드를 제공하지 않는다. 공개 설정은 실행 중 프로세스에 반영됐는지도 별도 확인해야 한다.

결과에는 지표 365일 저장과 만료 삭제의 DB 일정 확인 필요, KST 당일 누적 보고 비용·VAT 포함·원천 지연·미확인 수집 범위, 비용 누락을 0원으로 취급하지 않는 정책, 예산 도달 시 중지 및 다음 날 관리자 재시작 필요를 고정 계약으로 표시한다. 광고 상품별 예산·정확한 설정 승인·위임 상태·현재 비용을 이 도구가 검증하지는 않는다.

선택한 릴리스의 전체 파일 무결성을 같은 보고서에 포함할 수 있다.

```powershell
& "$env:USERPROFILE\node24-kits\node-v24.14.1-win-x64\node.exe" `
  "$env:USERPROFILE\kitsnode-autobid\scripts\admin-operations-plan.mjs" `
  --release '<릴리스 절대경로>' --sha256 '<별도로 검토한 전체 SHA-256>'
```

릴리스가 없어도 공개 설정 보고서는 유효하다. 릴리스 해시 검증은 설치 파일의 무결성만 확인한다. 설치된 DB 스키마·소스 영수증, 역할·금고 표식, 관리자 원장·입찰 게이트, 실제 만료 삭제 일정, 인증서 내용·유효기간, Auth 로그인, 네이버 권한·응답, 승인 규칙·당일 비용, 미확정 요청의 확정 증빙은 항상 `unverified`로 남는다. 실제 유니킴 테스트 및 운영 활성화는 사용자의 별도 지시 때 수행한다.

자동 검증은 `keyword-api/src/autobid-admin-operations-plan.test.mjs`에 있다. 기본 OFF·1년 저장 정책·기능 의존성·모델·처리량, 프로젝트/관리자/키 결속, 미지 API 필드와 비밀값 비노출, 공개 파일의 크기·링크 거부, 선택적 릴리스 전체 검증을 임시 파일로 확인한다.
