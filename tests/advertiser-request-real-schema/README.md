# 운영 스키마 형태의 요청사항 DB 격리 검토 후보

운영 DB의 **스키마 메타데이터만 읽기 전용으로 확인**했다. `kitsnode_member_private.protected_admin_subjects`, `protected_admin_registry_state`, `assert_ads_operator`와 `kitsnode_ads_private.connections`는 존재한다. `connections`의 `read_connected`는 `READ_ONLY` 권한을 포함할 수 있어 입찰 변경 권한을 입증하지 않는다. 테이블·함수 이름 조사에서는 현재 자동입찰 자율 조정 위임 원장을 확인하지 못했다. `invite_consent_candidate`와 네이버 동의 근거를 자동입찰 위임으로 해석하지 않는다.

`request.review.sql`은 실제 운영 마이그레이션이 아니다. 일회용 DB 가드가 있고, 위임 검사 함수는 **항상 false**이며 서버 역할에도 실행 권한이 없어 운영 연결을 허용하지 않는다. 관리자를 개인 광고주별로 배정하지 않으며 모든 등록 관리자가 적법하게 위임된 광고주를 다루는 정책을 목표로 한다. 요청사항은 실행 규칙·위임·실제 입찰과 별도이며, 어느 것도 이 후보를 통해 시작하지 않는다.

`bash tests/advertiser-request-real-schema/run-isolated.sh`는 일회용 PostgreSQL에 운영과 유사한 합성 `auth`, 관리자 registry, `connections`를 만들고 기존 registry 검사 함수 본문을 적용한다. 위임 원천이 없을 때의 거부와 역할별 RPC 거부를 먼저 확인한다. 그 뒤 **테스트 DB에서만** 가짜 위임 함수를 주입해 여러 관리자, 동시 저장·동일 ID 재시도, registry/위임 철회, 연결 해제·재연결, 탈퇴 차단 경합을 검증한다. 별도 경로가 기존 행을 잠그거나 비어 있는 행을 동시에 삽입할 때 무기한 대기하거나 세션 만료 후 저장하지 않는지도 검증한다. INSERT 대기 중 세션 만료를 재현하는 시험은 경합을 관찰하기 위해 격리 DB에서만 lock timeout을 일시적으로 늘리며, 기본 50ms 경합 거부도 별도로 확인한다. 이 합성 위임은 실제 회원 동의의 근거가 아니다.

후보의 외래키는 연결 삭제를 `RESTRICT`한다. 현행 실제 탈퇴 정리 함수는 새 테이블을 모르므로 그대로 적용하면 탈퇴를 막을 수 있다. 요청사항의 보관·삭제 및 기존 동의 이력 1년 정책과의 관계, 실제 위임 범위와 버전, 운영 registry·세션·연결·탈퇴 잠금 순서 및 서비스 전용 RPC 권한은 별도 설계·검증 전제다. 이 후보를 운영 환경에 적용하거나 가짜 위임을 운영에 만드는 것을 금한다.
