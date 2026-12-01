# 실제 입찰 실행 원장: 격리 통합 후보

이 디렉터리는 일회용 PostgreSQL 전용 검토 자료다. 운영 마이그레이션, 운영 서비스 권한, 스케줄러, 실제 자격증명 또는 네이버 쓰기 설정이 아니다. 모든 SQL은 격리 표식 없이 적용을 거부한다. 실제 입찰은 시작하지 않는다.

## 분리 원장 문제와 통합

`execution.review.sql`은 서로 다른 실행·화면 상태를 사용하던 이전 후보를 재현용으로 보존한다. `tests/autobid-core-cross-ledger-audit/`는 한쪽 중지가 다른 쪽 선점을 막지 못하는 문제를 양방향으로 재현한다. **이 분리본은 사용하면 안 된다.**

`execution-unified.review.sql`은 UI 제어 후보와 같은 `core_state`, `core_gate`, `control_version`과 live rule·동의 guard를 사용한다. 이전 제어 후보의 5분 synthetic claim/finish는 이 조립에서 거부하고 10분 실행 원장만 사용한다. 사용자가 확인 간격 10분을 결정했다. 이 후보의 slot은 DB 시각의 10분 경계에 정렬되며 최초 실행 즉시 여부·정확한 정렬·누락 slot 복구 정책은 별도 확정이 필요하다.

DB는 rule·동의·연결·시간표·DB 시각·확인된 현재가·단일 작성자 확인·하한·시간대 상한·최대 변경폭을 선점과 전송 의도/소비 시 재확인한다. 같은 규칙의 DB 시각이 마지막 관측 시각보다 역행하면 중지하고 control version을 올린다. 제품/계정별 진행 중·미확정·검토대기 작업은 다음 slot도 차단하고 단일 consume만 허용한다. 중지는 인증된 세션과 소유자 또는 기존 검토 운영자 registry를 DB에서 다시 확인하며, UI와 작업자의 같은 상태를 중지한다. `claimed`, `sending`, `consumed`, `unconfirmed`는 inFlight로 표시한다. 이미 전송 중인 요청은 중지 후에도 완료될 수 있다.

규칙 revision이 바뀌면 실행을 중지하고 기존 대상의 현재가와 단일 작성자 확인을 무효화한다. 이전 대상의 늦은 성공이 반환되면 이전 시도는 `unconfirmed`로 보존하고 새 대상의 현재가를 덮지 않는다. 규칙 상태·전송 결과는 같은 DB 트랜잭션에서 기록한다. 검증되지 않은 DB 응답은 JS가 성공으로 해석하지 않는다.

`bash tests/autobid-core-execution-db/run-isolated.sh`는 일회용 DB에서 claim 중복·상한·철회·stop/consume 양방향 경합·결과 저장 롤백·미확정 후 재실행 방지·공통 UI 상태·이전 대상의 늦은 결과를 검증한다. 행 잠금 대기 중 10분 slot과 시간대 만료, 같은 slot 안에서의 시계 역행은 격리 전용 가상 DB 시계를 이용해 확인한 뒤 원래 함수 정의를 복원하고 동일성을 재검사한다. 운영 SQL은 DB `clock_timestamp()`만 사용한다. JS 계산기와 실제 코드 어댑터는 합성 HTTP 공급자로만 연결한다. `bash tests/autobid-core-cross-ledger-audit/run-isolated.sh`는 별도 원장의 과거 결함을 재현한다.

## 운영에 필요한 작업

- 관리자 규칙 생성, 대상 소유권 및 단일 작성자 확인의 실제 발급·회수, `confirmed_bid`의 검증된 채움과 재동의 후 명시적 재시작을 구현해야 한다. 시험은 DB 소유자만 합성 값을 주입한다.
- 서버 HTTP dashboard의 product/rule/result 계약과 이 원장의 status projection을 결합하고, 실제 인증·권한과 데이터 범위를 검증해야 한다. 현재 SQL projection만으로 화면 전체 연동을 주장할 수 없다.
- `verifyEstimateBasis`와 `verifyFinalBidLimit`의 신뢰 가능한 실제 근거와 네이버의 모든 가중치·반올림 규칙, 예산 정책, 서버 전용 자격증명 및 서비스 역할 최소 권한을 완성해야 한다. 테스트는 이 검증 함수를 합성한다.
- 모의/실제 원장, 실제 탈퇴·연결 해제·재시도와 1년 가명 보관, 실패 복구/대조, 시간 경계와 모든 잠금 경로를 운영 스키마에서 통합 검증해야 한다. `claimed`가 고장으로 남으면 이 후보는 자동 복구하지 않고 안전하게 대기한다.
- 공급자의 조건부 쓰기 지원은 확인되지 않았다. 마지막 GET과 PUT 사이 외부 변경을 덮을 수 있으며, 사후 GET이 일치해도 그 경합을 탐지하지 못할 수 있다. 데이터베이스 잠금은 이 네이버 측 경합을 없애지 못한다.
