# 요청사항 DB·RPC 통합 마이그레이션 검토 초안

## 상태: 운영 배포 불가

이 디렉터리의 SQL 파일은 `npx --yes supabase@3.4.0 --workdir tests/advertiser-request-migration migration new advertiser_request_foundation`으로 생성한 **격리 검토 초안**이다. 표준 `supabase/migrations/`가 아니며, `kits.autobid_isolated_fixture=yes` 없이는 바로 실패한다. 실제 운영 위임 원천이 없으므로 읽기/저장·목록의 위임 guard는 기본 거부, RPC는 `service_role`까지 실행 권한이 없다. 이 파일을 표준 마이그레이션 경로로 옮기거나 운영 환경에 적용하면 안 된다.

운영 DB의 스키마 메타데이터만 읽어 `kitsnode_ads_private.connections`, `kitsnode_member_private.protected_admin_*`, `assert_ads_operator` 및 `auth.sessions` 사용 경로가 있음을 확인했다. 연결의 `read_connected`는 읽기 전용 권한을 포함하며, 자동입찰 위임 원천은 확인되지 않았다. 기존 광고 연결이나 네이버 약관 동의를 광고주가 정한 자율 조정 범위에 대한 위임으로 간주하지 않는다. 인증된 모든 활성 관리자가 유효한 연결·위임 범위를 검증한 광고주를 다룬다는 정책이며, 개인별 배정을 필수로 가정하지 않는다.

## 통합 내용과 격리 확인

초안은 기존 [저장·조회 후보](../advertiser-request-real-schema/request.review.sql)와 [목록 후보](../advertiser-account-list-db/list.review.sql)를 묶어 실제 스키마 형태의 관리자 registry, 활성 세션, 광고주 연결, 위임 계약과 RPC 이름·권한을 함께 검토한다. 요청사항은 실제 입찰 규칙과 별도로 다루며 광고 실행이나 외부 요청을 만들지 않는다. 목록은 원본 계정·고객 ID와 사용자 식별정보를 반환하지 않는다.

`bash tests/advertiser-request-migration/run-isolated.sh`는 로컬 일회용 PostgreSQL, 합성 회원/연결, 저장소에 있는 관리자 검사와 탈퇴 정리 함수 본문을 사용한다. SQL 가드, 미승인 상태의 목록·조회·저장 거부, `anon`·`authenticated`·`service_role` 권한 차단, 기존 탈퇴 정리와 외래키 경계를 검증한다. 실제 Supabase Auth, 운영 DB, 실제 고객 정보는 사용하지 않는다. 개별 기능의 합성 위임, 버전·동시 요청·철회 경합은 각 후보의 격리 테스트에서 따로 검증한다.

## 완료 전 반드시 해결할 것

- 광고주가 승인할 자율 조정의 범위, 버전·변경·철회 절차를 정하고 실제 위임 원장을 선택하거나 구현한다. 목록과 저장·조회가 **동일한 권위 있는 원장**을 트랜잭션에서 잠가 검사해야 한다.
- 요청사항 데이터의 보관·삭제 정책과 기존 동의·시험 이력의 가명 처리 1년 보관 결정을 구분해 정한다. 현재 초안의 연결 외래키는 `RESTRICT`이며, 요청사항이 존재하면 실제 기존 탈퇴 정리 함수의 연결 삭제가 실패하는 것이 격리 시험에서 재현된다. 탈퇴를 방해하지 않도록 실제 정리·보관 경로를 통합하기 전까지 운영에 적용할 수 없다.
- 운영 DB의 실제 관리자 registry·세션·연결·탈퇴 잠금 순서와 권한, 함수 소유자·RLS·service-only 접근을 재검증한다. 페이지 목록은 keyset이며 단일 스냅샷이 아니다.
- 정책 확정 후에만 실제 개발 DB에서 스키마를 완성하고 Supabase CLI를 통해 정식 migration 생성·검증 및 advisors를 수행한다. 실제 운영 적용·실계정 검증은 별도 작업이다.
