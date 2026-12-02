# 실행 규칙 준비·승인 추가 설치

`scripts\install-rule-preparation-windows.cmd`의 기본 동작은 읽기 전용 미리보기다. `20261202005139_autobid_rule_preparation.sql`의 SHA256와 기존 기본 설치·지표 이력·두 삭제 예약·인증/실행 제어 영수증을 확인한다. 적용은 `-Apply -SourceSha256 <검토한 해시>`를 명시한다. 관리자와 실행 게이트 OFF를 요구하며 실제 계정 로그인·광고 조회·입찰을 수행하지 않는다.

공유 설치 잠금 안에서 사전 조건을 재확인하고 스냅샷·함수·연결 변경 트리거·만료 인덱스, 비공개 `rule_preparation_installation` 영수증과 별도 정리 예약을 한 거래에 설치한다. 함수/테이블/인덱스/트리거·정책·권한 지문을 기록해 부분 설치나 변조를 덮어쓰지 않는다.

정리 예약은 KST 매일 04:20(UTC `20 19 * * *`)이다. 공식 두 인수 `cron.schedule(schedule,command)`로 이름 없는 새 작업을 만들고 전용 작업 ID·고정 명령 표식으로 검증한다. 기존 예약을 수정하거나 다른 예약 이름을 덮어쓰지 않는다. 소유자 전용 정리를 1,000개씩 최대 100회·5분 한도로 실행해 만료 준비만 삭제한다. 사용 가능한 준비와 실제 규칙·승인 기록은 삭제하지 않는다.

COMMIT 응답이 불확실하면 `rule_preparation_commit_pending`으로 남기며 자동 재시도하지 않는다. 기본 미리보기로 정확한 영수증·스키마·예약을 다시 확인해야 `verified`가 된다. Windows 래퍼는 DPAPI 금고 잠금과 제한된 출력 검증을 유지하며 상속된 네이버·활성화 환경값을 제거한다.

`npm.cmd run test:autobid:rule-preparation-install`로 일회용 PostgreSQL과 합성 cron에서 사전 조건·검토 해시·다른 예약 충돌·DDL 롤백·COMMIT 불확실·비공개 권한·만료 삭제·연결 변경 폐기를 검증한다. 실제 적용 기록은 오버뷰에서 구분한다.

## 실제 적용 기록 (2026-12-02)

자동입찰용 새 프로젝트에서 사전 조건 8개를 확인하고 검토 소스를 적용했다. 별도 미리보기의 `verified`와 제한 런타임 역할 준비 점검 6개 통과를 확인했다. 소스 SHA256는 `db5df1cfb54f77507c31ebe01a2b6e08615621cdf1ff01e8ced942416d59f14e`다. 04:20 정리 예약은 등록·메타데이터 확인 상태이며 정식 예약의 실제 실행 완료를 의미하지 않는다. 기존 두 예약과 관리자·실행 OFF를 유지했다. 실제 계정에서 준비·규칙 저장·승인·Auth·네이버 조회·입찰은 실행하지 않았다.

Supabase CLI 보안 advisor를 `default_transaction_read_only=on` 연결로 적용 전후 실행했다. 적용 후 ERROR/WARN 0개, 의도적으로 앱 정책을 만들지 않은 비공개 RLS 테이블의 INFO 22개를 확인했다. 공개 정책을 추가하지 않고 직접/열 권한·함수 실행 권한을 별도 검증했다. [Supabase RLS 공식 안내](https://supabase.com/docs/guides/database/postgres/row-level-security)
