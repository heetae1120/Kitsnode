# 모의 자동입찰 회원 동의 검토 후보

실제 운영에 배포하지 않는 별도 격리 검토물이다. `policy.txt`는 모의 처리만 다루는 미승인 초안이며 서비스에서 실제 회원 동의로 수집할 수 없다. 조회 연결 동의, 네이버 초대 동의 및 실제 입찰 위임 동의와는 별개다.

`member-consent-http.review.mjs`는 기본 OFF이고, 실제 연결 시 기존 `createActiveSessionVerifier`와 서버 전용 scope 조회/서비스 RPC가 주입되어야 한다. `view`는 검증된 회원에게 대상과 설정 revision, 정확한 정책 전문·버전·해시를 돌려준다. `accept`는 표시된 revision과 본문 해시를 요구하고 `revoke`는 revision과 관계없이 가능하다. 재전송의 `replayed`는 과거 작업이 존재함만 뜻하며 현재 동의 상태를 보증하지 않는다.

`member-consent.review.sql`은 이전 격리용 formal worker에 모의 동의를 결합한다. 세션, 회원, 대상 및 연결 revision을 확인하고, 동의·철회 시 scope revision을 바꾸어 이미 선점된 작업을 무효화한다. claim/load/append는 매번 동의와 연결·대상 결속을 재검사한다. 이벤트는 작업 ID 중복을 다루며, 테이블은 RLS 및 직접 권한 차단을 적용한다. 모든 SQL은 격리 표식 없이는 실행되지 않는다. DB 함수의 service_role 인자는 반드시 토큰을 검증한 서버가 공급해야 한다.

실행: `node --test tests/autobid-consent-integration/member-consent-http.test.mjs` 및 `bash tests/autobid-consent-integration/run-isolated.sh`. 실제 GoTrue 인증 서버나 운영 DB를 검증하는 테스트는 아니며, 보존 정책, 실서비스 UI, 대상 목록/상태 조회, 철회·탈퇴에 따른 모든 기존 경로와 운영 마이그레이션은 별도로 확인해야 한다.
