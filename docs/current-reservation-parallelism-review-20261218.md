# 현재 예약·네이버 적용 경로의 병렬화 검토 — 2026-12-18

사용자 요청: 현재 광고 예약과 네이버 적용 로직을 분석해 병렬화할 구간과 시간 단축 변경안을 제시한다. 삭제한 새 예약 엔진을 복원하지 않는다. 이번 작업은 소스 분석·문서 작성이며 실행 코드·설치본·광고·예약·운영 DB를 변경하지 않았다.

## 판단

줄일 구간이 남아 있다. 우선순위는 독립 GET 동시 처리, 미래 예약의 불필요한 그룹 ON→OFF 제거, 요청 안의 중복 공통 조회 축소, 등록 후 전체 예약 재순회 축소다. 그룹 start나 제외어 PUT을 Promise.all로 감싸는 방식은 현재 원장/순서/캠페인 잠금 계약과 맞지 않는다.

10초는 확정 클릭부터 모든 대상의 서버 규칙 준비·로컬 원장 저장·필수 광고 상태 확인이 끝난 시각까지로 정의한다. 현재 전체 성공 소요 시간 분포가 없으므로 10초 달성 여부나 절감 초 수를 단정하지 않는다. 기존 211→125ms는 한 대상의 읽기 구간 수치다.

## 현재 실제 경로

```mermaid
flowchart TD
  A[검토 화면: 설정 목록·상품 연결·제외어 미리보기] --> B[최종 확정]
  B --> C[선택 그룹 전체 사전 점검: 최대 두 그룹 동시]
  C --> D[설정·그룹 재확인]
  D --> E[캠페인 종료: 기존 예약 해제·실행 정지·OFF 확인]
  E --> F[그룹별 순차 OFF]
  F --> G[제외어 계획 재생성·변경 내용 대조]
  G --> H[계획 confirm]
  H --> I[네이버 제외어 apply·읽기 확인·원장 확정]
  I --> J[그룹별 순차 ON 복원]
  J --> K[그룹별 순차 start 요청]
  K --> L[각 요청: 사전 점검·광고 준비·서버 규칙 준비]
  L --> M[각 요청: 로컬 예약 arm·전체 runNow]
  M --> N[모든 선택 그룹의 완료 상태 표시]
```

- `saved-advertising-profiles.tsx:108`의 확정 처리에서 전체 사전 점검 후 `executeReviewedPreparation`, 이어 `startReviewedGroups`를 호출한다.
- `operation-start-flow.ts:75` 이후는 설정 재조회, 그룹 읽기, 캠페인 종료, 그룹 OFF, 제외어 prepare/confirm/apply, 그룹 ON 복원을 수행한다. 미래 예약도 같은 경로다.
- `group-start-flow.ts:46` 이후는 최종 설정 목록 대조 후 각 그룹 `api.start`를 순차 호출한다.
- `profile-execution-bridge.cjs:20` 이후는 각 start에 대해 다시 preflight → native prepareStart → HTTP start → arm을 기다린다.
- 서버 `autobid-profile-execution.mjs:34` 이후는 대상·profile/draft/control·제외어를 검사한 뒤 saved-settings 경로와 최종 재검증을 수행한다.

## 병목 후보와 변경안

### 1. 네이버 독립 GET 동시 처리 — 첫 적용 후보

`autobid-group-advertising-provider.mjs:39`의 snapshot은 campaign → group → ad GET을 순차 실행한다. 세 ID가 이미 검증된 binding에 있으므로 계정 매핑/권한 확인이 끝난 뒤 이 세 조회를 제한 병렬화하고, 세 응답의 계정·계층·상태를 모두 대조할 수 있다. 이 snapshot은 상태 읽기뿐 아니라 PUT 직전·직후에도 반복되어 한 지점의 개선 효과가 누적된다.

`autobid-rule-preparation-reader.mjs`도 계정 목록 확인 후 group → ad를 순차 조회한다. 정확한 ID가 있으므로 두 GET을 함께 읽고, 두 응답과 유효 입찰가를 함께 검증하는 변경이 가능하다. 세 번의 prepare/save/approve 관측을 없애는 변경과는 구분한다.

`autobid-cross-exclusion-cohort.mjs:45` 이후의 그룹·소재 읽기, `autobid-cross-exclusion-store.mjs:113` 이후의 그룹별 상품 연결 및 `:141` 이후의 현재 제외어 읽기도 독립 대상별 제한 병렬화 후보다. 전체 결과를 검증한 뒤 계획을 생성해야 한다. 같은 상품인지 아직 모르는 모든 후보를 한 상품이라고 가정해 한 번에 처리해서는 안 된다.

`autobid-cross-exclusion-provider.mjs:70`의 campaign/group GET 쌍은 이미 동시 처리다. 화면의 사전 점검과 서버 profile/draft/control 읽기 일부도 이미 병렬화되어 있으므로 새 개선으로 중복 계산하지 않는다.

설계 조건:

- 우선 계정/권한과 정확한 대상 ID를 확정한다. 그 뒤 독립 GET만 병렬화한다.
- 전체 요청 안에서 네이버 GET 동시 수를 제어한다. 그룹 두 개 × 그룹 내부 세 개가 무제한으로 겹치지 않게 한다. 초기 값 2는 프로그램 설계 제안이며 네이버 공식 한도라는 뜻이 아니다.
- 하나라도 실패하면 새 변경을 시작하지 않는다. 진행 중 읽기를 취소/정리하고 현재 세션·대상·TTL을 다시 확인한다.
- 같은 pg client의 query를 Promise.all로 감싸도 PostgreSQL protocol상 병렬 처리 효과가 없으며, 별도 client도 같은 권한/캠페인 lock에 대기할 수 있다. 외부 GET 병렬화와 DB 병렬화를 구별한다.

추가 범위 비용: anchorGroupId가 있는 prepare/preview는 선택한 실행 그룹만 읽는 것이 아니라 같은 캠페인의 모든 선택 설정을 먼저 상품별로 분류한다. 화면에서 한두 그룹만 선택했더라도 캠페인에 저장·선택된 그룹이 많으면 조회 비용이 늘 수 있다. 누락 그룹을 숨기지 않기 위한 검사이므로 생략 대신 제한 병렬화와 정확한 전체 구성 대조를 사용한다.

### 2. 미래 예약의 중간 그룹 ON→OFF 제거 — 효과가 큰 경로 축소 후보

`operation-start-flow.ts:112` 전후의 준비 마지막은 선택한 그룹을 ON으로 복원한다. 이후 미래 예약의 서버 start는 running=false로 규칙을 준비하고, native host의 `stopped` 처리에서 `switchCampaignOff`를 호출한다. `advertising-schedule-host.cjs:126`은 등록된 그룹과 소재를 OFF하고 최종 상태를 확인한다.

따라서 해당 조건에서는 그룹이 준비 중 OFF → 복원 ON → 예약 대기 OFF를 거친다. 복원 ON이 실행된 그룹마다 group PUT 두 번과 각각의 reserve/consume/GET 확인을 없앨 여지가 있다. 모든 그룹에서 항상 두 번 발생한다는 의미는 아니다.

변경 제안:

1. 최종 확정 시 선택 그룹 전체를 미래 예약/즉시 시작으로 분류한다.
2. 미래 예약이며 개별 입찰 사용이 확인된 그룹은 제외어 준비 후 OFF를 유지한다.
3. 서버 규칙은 기존 registerOnly 경로로 준비하고 현재 원장에 저장한다.
4. 최종 캠페인·그룹·소재 OFF를 확인한 뒤에만 예약 완료로 표시한다.
5. 시간 경계를 넘어 즉시 시작 조건이 되면 자동으로 ON하지 말고 재검토한다.

주의: 현재 `prepareStart`는 소재 ON을 요구하고, 개별 입찰 전환 모듈은 그룹입찰이면 실제 입찰 전환 조건을 추가 확인한다. 화면의 ON 호출만 지우면 기능이 깨질 수 있다. group bid 전환·미확정 전환·불일치 설정은 기존 경로 또는 별도 명시 준비로 처리해야 한다. 소재 OFF 상태의 재등록 계약도 native와 함께 검토한다. 다음 실제 시작 시 소재 ON 복구는 프로그램이 직접 OFF한 소유 기록과 수동 OFF 우선권을 유지한다.

### 3. 등록한 캠페인 중심의 예약 확인 — 불필요한 전체 순회 축소

`advertising-schedule-runtime.cjs:115`의 arm은 저장 후 `await host.runNow()`를 호출한다. `advertising-schedule-host.cjs:245`의 runNow는 같은 관리자의 모든 기록을 순차 확인하고 마지막에 전체 `journal.observe`도 기다린다. 다중 그룹 등록은 이를 그룹마다 반복한다.

이 사실만으로 모든 과거 기록이 외부 GET을 한다고 단정하지 않는다. off_confirmed·비활성 상태의 빠른 반환과 복구 확인 간격 제한이 존재한다. 다만 다른 캠페인의 실행 확인/복구와 보고 IO가 이번 등록의 대기 경로에 들어갈 수 있다.

변경 제안:

- 같은 캠페인의 관련 예약 전체를 검증하는 targeted 처리 메서드를 기존 host에 추가한다. 새 arm 하나만 보면서 캠페인 공통 종료 범위를 놓쳐서는 안 된다.
- 등록 완료의 필수 원장 저장·OFF 확인은 기다리고, 다른 캠페인 점검과 일반 보고 집계는 기존 주기 처리로 돌린다.
- 다른 캠페인의 실제 종료 경계가 임박한 경우 먼저 처리하거나 우선순위를 보장한다. 긴 등록 때문에 timer가 굶지 않게 한다.
- 다중 그룹을 한 묶음으로 준비하는 후속 최적화는 부분 실패·각 operationId·수동 종료 세대·복구 상태를 보존하는 별도 변경으로 검증한다.

### 4. 요청 내부 중복 조회·DB 왕복 축소 — 두 번째 적용 후보

현재 예약 start 한 건은 다음을 반복한다.

- 화면 사전 점검 뒤 native start에서 다시 preflight.
- outer profile start와 inner saved settings start의 target 준비.
- prepare/save/approve 각각의 네이버 입찰 관측과 계정 매핑; 그 전에 ensureIndividual도 자체 관측.
- outer `verifyCrossProfile`와 실제 start 직전 `beforeStart`의 `verifyAppliedProfile`.
- native prepare/arm/host 및 renderer의 설정·상태 재조회.

각각 시점이 달라 모두 단순 중복이라고 삭제할 수는 없다. 특히 광고 스위치와 제외어가 바뀌기 전의 점검 결과는 바뀐 뒤의 최종 증거를 대체하지 못한다.

변경 제안:

- 동일 읽기 단계의 같은 세션·connection/delegation 세대·캠페인·profile revision·rule/control version에 한해 계정 매핑과 공통 캠페인 GET의 진행 중 요청을 합친다.
- 쓰기 전/후 phase는 분리한다. PUT 후에는 이전 snapshot을 재사용하지 않는다. 장기 캐시나 renderer 제공 ready boolean은 사용하지 않는다.
- 초기 전체 사전 점검은 광고 변경 전의 실패 발견용으로 유지한다. 중간 중복 확인을 줄일 때도 native/server 최종 current authority·버전·unknown 차단을 유지한다.
- prepare→save→approve의 DB 상태 순서는 유지한다. 완전 동일한 승인 규칙을 재사용하는 빠른 경로는 profile/draft/rule/control/승인 기한/설정 fingerprint 전체 일치와 미확정 요청 부재를 SQL에서 확인하는 계약이 필요하다. 이번 분석만으로 관측 세 번을 한 번으로 줄일 수 있다고 결론내리지 않는다.
- cross store의 reserve/consume/finish는 현재 캠페인 잠금 아래 여러 query를 수행한다. 이 잠금의 범위를 넓히거나 원격 API를 기다리는 동안 유지하지 않고, 같은 의미의 SQL 작업을 묶어 DB 왕복을 줄이는 방안을 후속 검토한다.

## 그대로 병렬화하면 안 되는 구간

| 구간 | 이유 | 권장 |
| --- | --- | --- |
| 캠페인 종료와 그룹 변경 | 캠페인 종료는 예약 해제·규칙 정지·drain·전체 상태 확인을 포함 | 선행 완료 경계 유지 |
| 같은 그룹의 group/ad 스위치 | native pending과 DB unresolved가 그룹 단위이며 상대 스위치 불변 검사 존재 | 같은 그룹은 순차 |
| 제외어 confirm과 apply | 적용 전 정확한 계획 확정 필요 | 순차 |
| 제외어 각 step PUT | provider는 ADD→REMOVE 순서, DB consume은 이전 모든 step applied를 요구 | 현 계약에서는 순차 |
| 각 그룹의 start 전체 | 캠페인·제외어·host queue 및 일부 성공 시 상태 영향을 공유 | 현재는 순차, 내부 조회부터 최적화 |
| prepare/save/approve | 다음 단계가 이전 단계의 ID·버전·저장 상태에 의존 | 순차 |
| OFF 전 입찰 drain | 실제 전송 중 입찰은 취소 완료를 추정할 수 없음 | 완료 확인 유지 |

서로 다른 그룹의 스위치는 향후 제한 병렬화 후보지만 우선 적용 대상은 아니다. 각 그룹의 durable intent가 별도여도 공유 캠페인/동일 상품 control fingerprint·공통 권한 잠금에 영향을 받을 수 있다. 읽기 병렬화와 달리 실제 병렬 쓰기 허용은 두 그룹 성공·한 그룹 unknown·수동 캠페인 종료·권한 철회·늦은 응답을 함께 검증해야 한다.

제외어 PUT 병렬화는 store의 `step_index` 의존성을 바꿔야 하며 단순 loop 수정으로 해결되지 않는다. 시작 전에 모든 그룹의 제외어가 확인되어야 하는 현재 경계와 수동 제외어 보존·행 수·소유 원장을 유지해야 한다. 초기 속도 개선 범위에서는 제외한다.

## 실행 우선순위와 완료 기준

1. **계측:** 확정 클릭부터 준비·네이버 GET/PUT·DB/host queue·저장·최종 확인의 wall time, 호출 수, 기다린 시간을 기록한다. 현재 Server-Timing은 일부 서버 단계만 포함하고 전체 native/UI/queue를 포함하지 않는다. 중첩·병렬 duration을 단순 합산하지 않는다.
2. **작은 변경:** group provider snapshot, rule reader, cohort/제외어 그룹 읽기의 제한 병렬화. 같은 요청 수로 임계 경로 감소를 비교한다.
3. **경로 축소:** 미래 예약의 group ON→OFF 생략과 캠페인 대상 runNow. 개별 입찰 정상 경로부터 적용한다.
4. **공통 조회 축소:** 같은 phase의 요청 합치기와 DB 왕복 축소. 최종 쓰기 증거를 남긴다.
5. **필요 시 후속:** 서로 다른 그룹의 스위치 병렬화/현재 규칙 재사용은 별도 계약·회귀 후 검토한다.

검증은 1/2/여러 그룹, 전부 ON/일부 OFF, 제외어 변경 있음/없음, 개별/그룹입찰, 신규/재등록, 다음 날·자정·확정 중 경계 통과로 나눈다. 실패/unknown·수동 종료·화면 이동·권한 변경 시 새 PUT 없음, 성공한 변경 재전송 없음, 예약 파일 보존을 검사한다. 네이버 PUT 수·GET 수와 합성 지연 테스트를 비교하고, 실제 업무 예약의 확정→완료 P50/P95를 별도로 확인한다.

10초 목표는 우선 ‘현재 실행·미확정 요청이 없고, 개별 입찰과 저장 조건이 준비된 소수 그룹의 미래 예약’에 대해 평가한다. 실행 중 입찰 drain·외부 API 장애·추가 입찰 준비가 필요한 경우까지 10초 성공으로 보장하지 않는다. 원장 저장 이전에 완료 표시하거나 10초 timeout을 성공으로 치환하지 않는다.
