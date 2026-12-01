# Supabase 지표 자동 삭제

지표는 KST 지표 날짜부터 365일간 조회할 수 있다. 만료 행은 기존 RLS와 조회 조건에서 즉시 제외한다. 별도 DB 예약 작업은 **매일 한국 시간 04:00**에 만료 행을 실제 삭제한다. PC·앱이 꺼져 있어도 DB가 운영 중이면 실행할 수 있으며 Windows 서비스·부팅 시 자동 시작과는 별개다.

## 예약 계약

- 작업 식별 라벨: `kitsnode-performance-history-expiry-v1`. 이름 충돌 시 기존 작업을 덮어쓰는 named API 대신, 항상 새 행을 추가하는 공식 unnamed API를 사용한다. `cron.job.jobname`은 null이고 비공개 영수증의 정확한 job ID로 관리한다.
- 스케줄: UTC/GMT 기준 `0 19 * * *` (KST 04:00)
- 명령: `/* kitsnode-performance-history-expiry-v1 */ SET statement_timeout = '5min'; SELECT kitsnode_autobid_admin.run_performance_history_cleanup();`
- 함수는 DB 소유자 권한의 invoker로 실행한다. 공개 API·일반 앱 DB 계정에는 실행·영수증 조회 권한을 주지 않는다.
- 기존의 `purge_performance_history(1000)`를 최대 100번 호출해 실행당 최대 100,000행을 정리한다. 만료되지 않은 지표는 삭제하지 않는다. 동일 작업의 중복 실행은 DB advisory 잠금으로 건너뛴다.
- 한도에 도달한 잔여 자료는 다음 예약 시 다시 처리한다. DB 만료 제외는 이미 적용되므로 잔여 만료 자료가 앱에 노출되지는 않는다. 물리 삭제는 만료 직후부터 다음 정리 시간 사이에 지연될 수 있다.
- DB 내부의 비공개 설치 영수증에는 마지막 완료 시각·삭제 건수만 기록한다. pg_cron의 `cron.job_run_details`에서도 예약 실행 상태를 확인할 수 있다. 설치 성공과 실제 예약 실행 성공은 별도로 확인한다.

Supabase Cron은 DB 내부의 pg_cron을 사용한다. [공식 Supabase 문서](https://supabase.com/docs/guides/cron)와 [pg_cron 문서](https://github.com/citusdata/pg_cron)를 기준으로 구현했다. 설치 도구는 pg_cron의 사전 로드·현재 DB·UTC/GMT 시간대·활성 작업 실행 설정을 확인한다. 잘못된 설정을 추정해 작업을 등록하지 않는다.

## 설치와 변경 경계

`scripts/configure-performance-history-cleanup-windows.cmd`는 기본 읽기 전용 미리보기다. 실제 적용에는 `-Apply -SourceSha256 <검토한 소스 해시>`를 명시한다. 명시적 적용은 이미 제공된 pg_cron 확장을 DB에 활성화할 수 있지만, 서버의 전역 시간대·사전 로드 설정을 바꾸거나 재시작하지 않는다.

정확한 기존 지표 저장 설치 영수증·기본 설치 manifest·지정 관리자·제한된 서버 역할을 확인하고, 관리자·입찰 OFF를 유지한다. 하나의 DB 거래에서 검토한 추가 소스·전용 영수증·정확한 예약 작업을 등록한다. 다른 소유자의 같은 이름 작업이나 수정된 함수·영수증·스케줄은 덮어쓰지 않는다. 일치하는 설치는 SQL을 재적용하지 않고 `verified`로 끝난다. COMMIT 응답이 불확실하면 `cleanup_commit_pending`으로 남기며 자동 재시도하지 않는다.

`cron.job`의 직접 수정·테이블 잠금·행 잠금 권한을 요구하지 않는다. [공식 pg_cron 구현](https://github.com/citusdata/pg_cron/blob/main/src/job_metadata.c)은 unnamed `cron.schedule(schedule,command)`에는 UPSERT를 추가하지 않고 새 ID를 반환한다. 반환 ID와 명령 라벨·소유자·DB·시간·실행 여부·cron 호스트·포트를 대조하고, 기존 예약과 경쟁해 중복이 발견되면 자기 거래를 롤백한다.

추가 SQL은 CLI로 생성한 `supabase/migrations/20261201162043_autobid_performance_daily_cleanup.sql`이다. 기존 지표 저장 SQL·고정 설치 manifest·세 개의 기존 저장/정리 함수 정의는 변경하지 않는다. 실제 광고 데이터 조회·Auth 로그인·입찰·Windows 자동 시작을 수행하는 경로가 없다.

## 검증 범위

2026-12-02 실제 자동입찰용 Supabase 프로젝트에서 적용과 읽기 전용 재검증이 모두 통과했다. 활성 예약은 KST 매일 04:00이며 관리자·입찰 OFF를 유지했다. 기존 설치 manifest·지표 저장 소스와 세 함수의 정의도 유지했다. 소스 SHA256는 `1f6cd883fdbaf6fc9259acbe6ebb004842065f8fe968e5f8dd3b48d4f03cf51f`다. 이는 예약 등록 검증이며 첫 예약 시각의 실행 완료를 의미하지 않는다. 실제 네이버 조회·Auth 로그인·유니킴 시험은 수행하지 않았다.

이후 같은 정리 함수를 호출하는 별도의 임시 예약으로 실제 스케줄러 실행도 확인했다. `cron.job_run_details`의 성공 상태와 정리 완료 기록을 확인했으며 만료 자료가 없어 삭제는 0건이었다. 임시 예약만 제거하고 정식 일일 예약이 그대로 일치하는 것을 재검증했다. 정식 04:00 실행 이력과 이 일회성 검증을 구분한다.

격리 PostgreSQL 시험은 SQL 인터페이스만 구현한 **합성 cron 스키마**를 사용한다. 실제 테이블·함수·권한·삭제·거래 롤백·이름 충돌·변조 거부를 검증하지만 pg_cron 백그라운드 데몬이 예약 시각에 실행됐다고 주장하지 않는다. 실제 환경에서는 설치 후 예약 카탈로그와 실행 이력을 따로 확인해야 한다. 실제 유니킴 계정 시험은 사용자 별도 마지막 지시 전까지 보류한다.
