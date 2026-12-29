# 키워드 운영 기능 DB 변경 검토 및 설치

`scripts/install-keyword-operations-windows.cmd`의 기본 실행은 **읽기 전용 미리보기**다. 광고 API, 입찰, 서비스 시작, DB 활성화, 자격증명 생성·회전은 수행하지 않는다. 실제 운영 DB에는 이번 개발 중 실행하지 않았다.

## 필요한 기존 환경

- 기존 standalone 배포와 원본 6개 소스 매니페스트가 일치해야 한다.
- 지정 관리자, 발급된 제한 runtime 역할과 발급 작업 ID, managed connection 및 connection authorization 설치 영수증을 검증한다.
- 기존 daily budget, execution control, exact-session recovery, independent budget latch, rule preparation, execution worker 함수의 현재 내용·보안 설정·ACL이 저장소 소스와 일치해야 한다. 실행 worker 역할의 권한도 검사한다.
- 실행 gate가 OFF이고 실행 중인 규칙이나 미확인·진행 중 입찰 시도가 없어야 한다. 미리보기 이후 실제 설치 트랜잭션에서도 다시 확인하고 잠근다.
- `admin-server.json`, 보호된 `server-secrets.clixml`의 **설치 관리자 DB 접속 정보**, `runtime-secrets/active.clixml`의 기존 runtime 발급 기록이 필요하다. runtime 계정으로 DDL을 실행하지 않는다.

Windows 래퍼는 `New-KitsnodeStandaloneProcessInfo`로 설치 관리자 접속 정보를 내부 로딩한다. 기존 `Get-KitsnodeRuntimeCredential`로 DPAPI/ACL/프로젝트 바인딩과 pending 부재를 검사하고, 해당 기록의 `operationId`만 `KITS_ADMIN_RUNTIME_OPERATION_ID`로 전달한다. 사용자가 작업 ID나 비밀번호를 입력할 필요가 없다. runtime vault 잠금은 읽는 동안부터 자식 종료까지 유지하며 vault 내용은 변경하지 않는다. stdout/stderr 원문이나 비밀번호는 출력하지 않는다.

## 검토 및 실행

```powershell
.\scripts\install-keyword-operations-windows.cmd -SettingsDirectory "C:\경로\KitsnodeAdmin"
```

결과의 `phase=preview`, 모든 `checks=true`, `sources` 6개 파일과 각각의 SHA256을 검토한다. `sourceSha256`은 **파일명·순서·SQL 바이트 전체**를 묶은 SHA256이다. 미리보기는 실행 준비나 실제 광고 검증 완료를 의미하지 않는다.

검토한 동일한 소스 묶음에 한해 다음 명령으로 적용한다.

```powershell
.\scripts\install-keyword-operations-windows.cmd -SettingsDirectory "C:\경로\KitsnodeAdmin" -Apply -SourceSha256 "미리보기에서_검토한_64자리_SHA256"
```

Node 진입점은 `scripts/install-keyword-operations.mjs`다. `KITS_ADMIN_KEYWORD_OPERATIONS_ACTION`의 기본값은 `preview`; `apply`에는 `KITS_ADMIN_KEYWORD_OPERATIONS_INSTALL=reviewed_addon`, `KITS_ADMIN_KEYWORD_OPERATIONS_SOURCE_SHA256`, 기존 `KITS_ADMIN_RUNTIME_OPERATION_ID`가 추가로 필요하다. Windows에서는 보호된 설정을 읽는 래퍼를 사용한다. 접속 URL이나 비밀번호를 CLI 인자로 넘기지 않는다.

## 고정 적용 순서와 재실행

1. `20261204021355_autobid_advertising_profiles.sql`
2. `20261204021657_autobid_campaign_budget_intents.sql`
3. `20261204023528_autobid_cross_exclusion_plans.sql`
4. `20261204023703_autobid_rank_observation_source.sql`
5. `20261204030306_autobid_profile_start_guard.sql`
6. `20261204030938_autobid_group_advertising_intents.sql`

여섯 소스와 비공개 `kitsnode_member_private.keyword_operations_installation` 영수증을 하나의 트랜잭션에서 적용한다. 잠금 제한 2초, 명령 제한 15초를 사용한다. 새 테이블은 RLS 및 raw table/column 권한 부재를 검사하고, private RPC의 허용된 역할만 EXECUTE할 수 있는지 확인한다. 기존 runtime 발급 코드의 허용 목록은 변경하지 않는다.

영수증은 함수 전체 정의·소유자·ACL, 테이블 열·기본값·제약조건·인덱스·정책·트리거와 활성 상태를 기록한 카탈로그 해시를 갖는다. 일치하면 `verified`를 반환하며 CREATE를 재실행하지 않는다. 일부 객체만 존재하거나 영수증 없이 수동 설치되었거나 소스/카탈로그가 달라졌으면 `blocked`다. 임의 복구나 덮어쓰기는 수행하지 않는다.

`keyword_operations_commit_pending`은 COMMIT 응답이 확인되지 않은 상태다. 자동 재시도하지 않는다. 같은 소스로 다시 미리보기를 실행해 영수증과 카탈로그를 검증한다. 설치 성공 후에도 광고 쓰기 기능·자동입찰은 각자의 기본 OFF 설정과 기존 승인 절차를 유지한다.

## 격리 검증

```powershell
node --test keyword-api/src/autobid-keyword-operations-install.test.mjs
node scripts/test-autobid-postgres.mjs --standalone keyword-api/src/autobid-keyword-operations-install.postgres.test.mjs
```

임시 localhost DB에서 미리보기 무변경, 정확한 소스 검토, 전체 롤백, 미확인 COMMIT, 부분 설치 차단, 드리프트 차단, 실제 `kitsnode_autobid_runtime` 계정의 readiness 및 raw table 접근 거부를 검증한다. Windows sanitizer 테스트는 보호된 설정이나 vault를 읽지 않는다.
