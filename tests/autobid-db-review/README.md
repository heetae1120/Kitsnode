# 격리 실제 입찰 원장 검토 시험

`bash tests/autobid-db-review/run-live-foundation.sh`는 일회용 로컬 PostgreSQL과 합성 데이터만 사용한다. SQL은 테스트 fixture이며 Supabase 마이그레이션이 아니다. 실제 계정·동의·서비스 권한·입찰 전송을 생성하거나 검증하지 않는다.

비활성 원장의 권한 회수, 원본 모의 제어 보존, 대상 일치 검사, 모의 중지와 실제 원장 중지의 잠금 경합을 모델에서 확인한다. 특히 모의 제어 중지는 관리자 버튼 외의 이유로도 발생하므로, 관련 트리거는 운영 중지 정책으로 승인된 것이 아니다. 운영 스키마·모든 회원 삭제 경로·감사 보존과 잠금 순서, 실제 동의 및 전송 경합은 별도 검증이 필요하다.

`bash tests/autobid-db-review/run-live-draft-consent.sh`는 별도 합성 원장에서 초안 동의의 소유자·세션·규칙 버전·철회와 멱등성을 시험한다. 모의 정책 식별자와 해시는 합성 값으로 바꾸었다. 이 시험은 실제 동의 문안의 승인, 실제 세션 제공자, 운영 탈퇴 경로 또는 실행 권한을 검증하지 않는다.

`bash tests/autobid-db-review/run-durable-lifecycle.sh`는 최신 저장소의 탈퇴·연결 해제 함수 일부와 합성 원장을 결합해 삭제, 타 회원 이력 보존 및 잠금 순서 충돌을 재현한다. 단발 시험 원장과 guarded retry도 합성 모형이고 정책 식별자와 해시는 변경했다. retry fixture는 테스트를 위한 함수 발췌이며 Auth Admin 삭제를 대체하도록 운영에 연결해서는 안 된다. 실제 Auth Admin 부수효과와 운영의 모든 삭제·쓰기 경로는 이 시험 범위가 아니다.

`bash tests/autobid-db-review/run-reconciliation.sh`는 가짜 공급자의 시간 초과, 미확정 결과 보류, 중복 전송 거부와 읽기 관찰 기록을 한 격리 DB에서 시험한다. 원본의 실제 시험 원장 기반 탈퇴 사전 정리 부분은 포함하지 않는다. 이 SQL과 관측 결과는 운영 권한이나 실제 요청의 성공을 증명하지 않는다.

`bash tests/autobid-db-review/run-live-ledger.sh`와 `bash tests/autobid-db-review/run-live-ten-minute.sh`는 단계별 합성 원장·전송 의도·관찰 및 10분 슬롯 중복 경계를 시험한다. 두 실행 파일의 SQL은 분리된 격리 fixture이며 `run-live-foundation.sh`의 통합 초안에 별도로 겹쳐 적용하지 않는다. DB 시간 기준 동시성 시험은 외부 공급자와 DB 사이 원자성을 보장하지 않는다.

`run-timetable-disconnect-race.sh`, `run-timetable-retention-race.sh`는 기존 모의 시간표와 연결 해제·회원 삭제 간 경합을 재현한다. 보존 fixture의 시간표 payload는 개인정보나 영업상 민감한 정보를 포함할 수 있으므로, 가명화만으로 운영 보존이 적절하다고 판단하지 않는다. `run-operator-authority.sh`는 과거 모의 원장의 권한 시험이고 현재 관리자 API의 완전한 인증 검증이 아니다. `run-live-consent-guard.sh`의 동의·전송은 합성이다.
