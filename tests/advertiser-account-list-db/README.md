# 관리자 광고주 계정 목록 격리 후보

실제 애플리케이션에 마운트되지 않은 기본 OFF 목록 서비스와 일회용 PostgreSQL 시험이다. `bash tests/advertiser-account-list-db/run-isolated.sh`는 PostgreSQL `initdb`, `pg_ctl`, `psql` 및 Unix 소켓이 필요하며 Windows/WSL에서 아직 검증하지 않았다. 로컬 DB 외 서버에 접근하지 않는다.

개별 관리자 배정은 요구하지 않는다. 서버가 인증한 활성 관리자라면 모든 연결·유효 위임된 광고주에 접근하도록 설계한다. `kitsnode_member_private.assert_ads_operator`, `auth.users`, `auth.sessions`, `kitsnode_ads_private.connections`의 실제 구조를 모사한 합성 스키마에서 검증하며, 연결만으로 자동입찰 위임을 추정하지 않는다. 실제 위임 원천은 아직 정해지지 않아 후보의 provider readiness는 기본 false이고 서비스 역할에 RPC 권한도 주지 않는다. 즉 실제 배포·운영 기능이 아니다.

격리 테스트에서만 readiness와 위임 guard를 대체해 여러 관리자, 위임 여부, 페이지·빈 페이지의 다음 커서, 비관리자/만료 세션 거부, 연결 해제 및 위임 행 잠금 중 fail-closed를 검증한다. guard 계약은 true=유효, false=유효 위임 없음, null=검증 불가/경합이며, null은 해당 광고주를 조용히 빠뜨리지 않고 페이지 전체를 실패시킨다. 실제 guard는 owner·connection·revision 및 동의 상태를 같은 트랜잭션에서 잠가 재검사하고 readiness 변경을 직렬화해야 한다.

페이지는 연결 UUID 순서의 keyset 방식이며 여러 페이지가 단일 스냅샷은 아니다. 목록 조회 중 광고주가 생성·삭제·변경되면 현재 탐색에서 빠질 수 있으므로 새로고침이 필요하다. 목록은 scope UUID와 마스킹된 광고계정 뒤 4자리만 내보내고, 원본 광고계정 ID·customer ID·광고주 ID·자격증명을 반환하지 않는다. 이름은 신뢰할 수 있는 별도 원천이 연결될 때까지 표시하지 않는다. 서버 후보는 동일 페이지를 두 번 확인하지만 이는 전체 기간의 원자적 스냅샷이나 응답 직후 철회에 대한 완전한 보장이 아니다.

`list-http.test.mjs`는 기존 서버 세션 검사기를 사용하지만 Auth 검증 백엔드와 DB RPC 연결은 합성이다. 실제 Supabase Auth, 운영 DB RPC·접근 권한, 앱 origin 및 광고주 이름 조회 경로는 아직 연결·검증하지 않았다.
