# 캠페인 하루 예산 연동

`createNaverCampaignBudgetProvider`는 네이버 검색광고 캠페인의 실제 하루 예산을 읽고 변경하는 서버 전용 어댑터다. 전송 활성화 `enabled`와 별도로 `writeEnabled`를 명시해야 변경할 수 있다. 기본값은 모두 OFF다. 읽기 전용 활성화에서는 예산 조회만 가능하다. 실제 광고주 계정 호출이나 예산 변경으로 검증하지 않았다.

공식 [캠페인 API 스키마](https://naver.github.io/searchad-apidoc/assets/json/ncc-heroes-ncc.json)에서 캠페인 수정은 `PUT /ncc/campaigns/{campaignId}`이며 `fields=budget`으로 예산 필드만 선택한다. 하루 예산은 `useDailyBudget`, `dailyBudget`이다. 일반 입력값을 전체 캠페인 JSON으로 전달하지 않는다.

## 조회와 변경 계약

`read({actor,connectionId,campaignId},{signal})`은 인증된 서버 resolver에서 현재 연결을 조회하고 중앙 운영 자격증명과 기존 계정 resolver로 네이버 계정 매핑을 검증한다. `OWNER`, `MASTER`, `READ_ONLY` 역할의 조회를 허용한다. 고객 ID·캠페인 ID·쇼핑 캠페인 유형이 정확히 일치하는 실제 GET 결과를 반환하며, 관측 전후 연결 결속을 다시 확인한다.

조회 결과는 `budget:{useDailyBudget,dailyBudget}`, `fetchedAtMs`, `fingerprint`, `writeEnabled`, `budgetEnforced:false`다. fingerprint는 연결·권한 세대, 대상 캠페인과 예산을 결속한다. 서버에서 확인된 관리 연결은 개인 소유자 `ownerId`가 null일 수 있지만 renderer가 권한을 정할 수는 없다.

`change({...조회범위,operationId,expectedBudget,expectedFingerprint,useDailyBudget,dailyBudget},{signal})`는 명시적인 사용자 변경 요청을 받는다. 예상 금액뿐 아니라 fingerprint도 같아야 하므로 계정 재연결 후 오래된 확인 화면으로 변경할 수 없다. 변경에는 현재 DB 쓰기 권한과 네이버 `OWNER` 또는 `MASTER` 역할이 필요하다. 예산 범위는 정수 0~10억 원이며 예산 사용 시 1원 이상이다. 예산 사용 해제는 UI에서 별도 확인해야 하며 증액과 동일하게 기록한다.

## 변경 원장과 모호한 결과

주입한 영속 원장은 작업 ID와 요청 fingerprint를 결속한다. 캠페인별 `reserved`, `sending`, `unknown` 작업은 다른 변경을 차단한다. `reserve` 후 계정 역할·현재 예산·연결 결속을 다시 확인하고, 원자적인 `consume`이 성공한 경우 단 한 번 PUT을 보낸다. 응답과 이후 GET 예산이 정확히 같을 때 `applied`로 기록한다.

`consume` 결과가 시간 초과 등으로 모호해도 이미 커밋되었을 수 있으므로 `unknown`으로 취급한다. PUT의 결과가 모호하거나 후속 관측·원장 완료를 확인하지 못해도 자동 재전송하지 않는다. `sending` 또는 `unknown`은 명시적인 조사·조정 절차 전까지 잠금이다. API는 네이버의 원자적 비교 교환을 제공하는 것이 아니므로 마지막 GET과 PUT 사이의 외부 수정 가능성을 완전히 제거할 수는 없다.

## HTTP 경계

`POST /api/autobid-campaign-budget`는 설정된 HTTPS origin, Bearer 세션, 현재 운영자, 요청 제한을 확인한다. 읽기 입력은 `action:'read'`, `connectionId`, `campaignId`이고, 변경은 `action:'update'`와 위 변경 필드가 필요하다. 서버 결속과 자격증명을 요청 본문으로 받지 않는다. 결과는 허용된 필드만 반환하고 원본 오류·자격증명은 노출하지 않는다. 조회와 변경 성공 응답 모두 `writeEnabled`를 포함한다.

네이버 예산은 집계·반영 지연이 있는 설정이다. 정시 즉시 중지나 정확한 실시간 지출 상한을 보장하지 않는다. 캠페인 예산 변경으로 기간 종료·사용자 중지·소재 문제 등의 다른 집행 제한을 해제하지 않는다.
