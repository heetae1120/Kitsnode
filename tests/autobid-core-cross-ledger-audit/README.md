# 자동입찰 제어 원장 분리 재현

일회용 로컬 PostgreSQL에 기존 `core_control`(5분) 및 `executor`(10분) 격리 후보를 **같은 상품과 동의**로 함께 설치한다. 서버와 provider를 연결하거나 실제 입찰을 변경하지 않는다.

`bash tests/autobid-core-cross-ledger-audit/run-isolated.sh`는 상품 소유자의 core 중지가 성공하여 `core_state.running=false`가 된 뒤에도 별도 executor 상태가 켜져 있으면 executor claim이 성공함을 검증한다. 반대로 executor 중지 후 core 상태가 켜져 있으면 core claim도 성공한다. 두 후보를 단순히 함께 사용하면 중지 요청이 다른 실행 경로를 막지 못한다는 의도된 실패 재현이다. 이 시험을 통과했다고 안전한 통합이라는 뜻은 아니다.

사용자는 10분 간격을 선택했다. 통합 전에는 `running`·`control_version`·확인된 입찰가를 하나의 상태로, claim·전송 의도·결과를 하나의 attempt 원장으로 합쳐야 한다. 관리자 시작의 규칙 revision/control version/동의 검사와 소유자·관리자 중지, 10분 DB 시각 slot 유일성, 시간대 경계·상한, 불확실 결과 및 감사·복구를 같은 트랜잭션 경계와 일관된 잠금 순서로 재검증한다. 전송 의도 소비 후 이미 네이버로 보내진 요청은 중지로 취소할 수 없으며 네이버 측 외부 변경과 원자적 비교 갱신도 보장되지 않는다. 본 재현에는 실제 provider, 권한 부여, 운영 DB 변경이나 네트워크가 없다.
