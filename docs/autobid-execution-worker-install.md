# 전용 실행 RPC와 자격증명 설치

`scripts\install-execution-worker-windows.cmd`는 기본 읽기 전용 미리보기다. 새 소스 `20261202012142_autobid_execution_worker.sql`은 NOLOGIN 실행 그룹, 소유자 전용 자격 검사 함수와 전용 실행 RPC만 추가한다. `-Apply -SourceSha256 <검토한 해시>`를 명시해야 적용한다. 기존 기본 설치·지표/예산/인증·실행 제어·준비 구조와 예약 영수증을 확인하고 관리자·게이트 OFF를 요구한다.

역할·함수 정의·권한과 비공개 `execution_worker_installation` 영수증을 한 거래에 설치한다. 부분 역할이나 다른 기존 함수를 덮어쓰지 않는다. COMMIT 불확실은 `execution_worker_commit_pending`이며 기본 미리보기로 정확한 영수증을 재확인하기 전까지 재적용하지 않는다. 기존 관리자 역할은 워커 RPC를 호출할 수 없고, 워커 그룹도 실행 원장·Auth·관리자 표에 직접 접근하거나 승인·게이트를 변경할 수 없다. 준비 점검은 함수 실행 권한과 스키마 USAGE를 함께 확인해 실제 호출 가능성을 판정한다.

## 별도 로그인 발급과 금고

`scripts\issue-worker-credentials-windows.cmd`는 기본 비활성이다. 검토한 소스에 대해 `-Create -SourceSha256 <해시>`를 명시하면 최초 `kitsnode_autobid_worker` 로그인만 발급한다. 기존 역할을 회전·재발급하지 않는다. 그룹은 `kitsnode_autobid_execution_worker` 하나만 상속하며 상위 역할 관리 권한은 없다. 소스 해시·발급 작업 UUID를 DB 역할 표식으로 결속한다.

무작위 비밀번호는 DB에 SCRAM 검증값으로 전달하고, 실제 연결 정보는 현재 Windows 사용자의 DPAPI 금고 `%LOCALAPPDATA%\KitsnodeAdmin\worker-secrets`에 별도로 저장한다. pending 저장 → DB COMMIT 확인 → active 전환 순서이며, 불확실 결과는 pending을 남기고 자동 복구·재발급하지 않는다. 기존 `runtime-secrets`와 역할 검증을 공유하지 않아 계정이 섞이지 않는다. 금고에는 현재 사용자·SYSTEM만 접근하며 비밀번호·DB 주소를 출력하지 않는다.

Windows 시작 도구는 실행 기능을 명시한 경우에만 전용 금고를 읽는다. 상속된 실행 활성화·DB URL·모델 정책을 제거하고 공개 설정과 금고에서 검증한 값을 사용한다. 앱 DB 풀과 워커 DB 풀은 같은 프로젝트·DB의 서로 다른 고정 계정이어야 한다. 워커 풀은 스키마·역할·함수 본문·전용 작업 표식을 읽기 전용으로 점검한 후에만 구성된다.

## 검증과 적용 기록 (2026-12-02)

일회용 PostgreSQL에서 최초/실패 설치·변조·COMMIT 불확실·별도 역할 발급과 실제 SCRAM 인증을 검증했다. 별도 HBA 규칙에서 잘못된 비밀번호를 거절하는 것도 확인했다. Windows DPAPI 저장·확정·롤백·역할 혼동·pending 차단·상속 환경 제거와 출력 제한도 실제 프로세스로 시험했다.

자동입찰용 새 Supabase 프로젝트에 워커 소스 SHA256 `ec0f938b5f5d09aa7d777d2c1ddc60574331098bf3acdb2920edc18277c08471`을 적용하고 별도 미리보기에서 `verified`를 확인했다. 전용 로그인과 DPAPI active 금고를 발급했으며 실제 제한 계정의 읽기 전용·역할·함수·직접 접근 금지·발급 표식 점검 5개가 통과했다. 관리자·실행 게이트·워커 기능 설정은 OFF다. 실제 워커 타이머·Auth·네이버 조회/입찰·유니킴 테스트는 시작하지 않았다.

예산 중지 보완은 최초 파일을 수정하지 않은 `20261202012206_autobid_independent_budget_day_latch.sql`로 적용했다. 현재 인증/실행 제어 4개 소스 묶음 SHA256는 `2e69efe3619b5fb451e4aabcb5d5468cd01cde7fcc39798c6d408f8d35438b60`다. 기존 2개·3개 소스 영수증의 정확한 해시와 함수 지문이 일치할 때만 후속 보완을 적용한다. 다른 중지 사유나 수동 대조 뒤에도 같은 날 예산 중지를 보존한다.

적용 후 DB 보안 advisor를 읽기 전용 연결로 실행해 ERROR/WARN 0개와 비공개 RLS 테이블의 의도된 무정책 INFO 23개를 확인했다. 공개 정책을 추가하지 않고 직접/열 권한과 함수·스키마 실행 권한을 별도로 검증했다. [Supabase RLS 안내](https://supabase.com/docs/guides/database/postgres/row-level-security)
