# 쇼핑광고 교차 제외 등록 전송과 순위 식별 검증

## 확인한 공식 API

[네이버 공식 FAQ](https://github.com/naver/searchad-apidoc/wiki/FAQ)의 쇼핑광고 제외 검색어 예제와 [Target API 명세](https://naver.github.io/searchad-apidoc/assets/json/ncc-heroes-ncc.json)를 확인했다. 그룹 제외 검색어는 `/ncc/targets` 조회와 `/ncc/targets/{targetId}` PUT으로 관리한다. 유형은 `RESTRICT_KEYWORD_TARGET`, 소유 대상은 광고그룹 ID다. 검색어 행의 `type:1`은 일치, `type:2`는 구문이다.

PUT은 행별 추가가 아니라 **전체 검색어 목록 교체**다. 요청에서 기존 검색어가 빠지면 삭제되는 계약이므로, 현재 수동 등록 행을 읽고 보존하지 않고 새 대표 키워드만 전송하면 안 된다. `/ncc/managedKeyword`는 단어 정보 조회이며 제외 등록 경로가 아니다. 파워링크 키워드 확장용 restricted-keywords 경로도 쇼핑 그룹 제외 API와 다르다.

`autobid-cross-exclusion-provider.mjs`는 위에 문서화된 API만 사용한다. 대상 Target이 없거나 여러 개면 차단하며, 확인되지 않은 생성 경로를 추정해 POST하지 않는다. 실제 계정의 Target 응답 형식과 반영을 검증하지 않았고, 실계정 요청도 하지 않았다.

## 읽기·실행 인터페이스

`createNaverCrossExclusionProvider({enabled,writeEnabled,resolveBinding,resolvePlan,getOperatorCredentials,fetcher,journal,now,timeoutMs})`의 기본 transport와 write는 OFF다.

- `readGroup({actor,connectionId,campaignId,groupId},{signal})`: 현재 연결 권한, 네이버 계정, 캠페인·그룹 계층과 Target을 확인한다. `targetId`, `rows:[{keyword,matchType}]`, `fingerprint`, `groupStopped`, `automationRunning`, `fetchedAtMs`, `writeEnabled`를 반환한다. 읽기만으로 관리 소유권이 생기지 않는다.
- `apply({actor,connectionId,campaignId,operationId,planId,planVersion,planHash},{signal})`: 저장소에서 사용자 확정 계획을 다시 읽어 실행한다. 요청 본문에서 제외 검색어 행이나 관리 소유권을 받지 않는다. `crossExclusionPlanHash(plan)`으로 검토한 정확한 계획을 결속한다.

`actor`는 서버 세션의 `id`, `sessionId`, `expiresAtMs`다. resolver는 현재 연결·위임·세대·읽기/쓰기 권한과 해당 그룹의 `automationRunning`을 반환한다. 이 값은 renderer가 결정할 수 없다.

서버 계획은 다음 필드를 가진다.

```text
id, version, connectionId, campaignId, confirmed:true,
productCohortVerified:true, shoppingProductId,
groups:[{
  groupId, profileId, profileRevision, representativeKeyword,
  expectedTargetId, expectedSnapshotFingerprint,
  ownershipRevision, ownershipVerified:true,
  managedRows:[{keyword,matchType}],
  desiredManaged:[{keyword,matchType:'EXACT'}],
  deviceScopeVerified?, devices?
}]
```

동일 상품 묶음, 프로필 버전, 관리 소유권, 기기 범위의 검증 표시도 신뢰된 저장소의 결과여야 한다. PC/모바일의 실제 범위가 서로 겹치지 않는 경우만 대표 키워드 중복 예외를 허용한다. `_PC`나 `_MO` 이름만 보고 판단하지 않는다.

## 영속 원장과 사용자 확정 경계

`autobid-cross-exclusion-store.mjs`와 `autobid-cross-exclusion-http.mjs`에 아래 계약의 영속 저장소와 HTTP 경계를 구현했다. CLI로 생성한 `20261204023528_autobid_cross_exclusion_plans.sql`에 확정 계획·소유권·실행 원장·단계 테이블과 내부 RPC를 정의했다. 운영 DB에는 적용하지 않았다. 실제 runtime 역할을 사용한 폐기 가능한 로컬 PostgreSQL에서 전체 흐름을 검증했다. 테스트의 메모리 대역을 운영 원장으로 사용하면 안 된다.

1. `resolvePlan(input,{signal}) -> {ok:true,plan}`: 현재 세션·운영자·광고주 위임을 재검증하고, 요청한 확정 계획과 정확한 프로필 버전·동일 상품·관리 소유권 이력을 조회한다.
2. `journal.reserve({...context,plan,steps,bindings}) -> {ok:true,state,replayed}`: 캠페인을 원자적으로 잠그고 확정 계획 해시·버전, 모든 프로필·소유권 버전, 모든 그룹의 중지 상태를 독립 재검증한다. 작업 ID는 불변이며 캠페인별 기존 reserved/sending/unknown 작업은 새 실행을 막는다. 단계의 `expectedRowsHash`, `desiredRowsHash`, 대상 Target ID와 순서를 기록한다.
3. `journal.consume({...context,...step,binding,bodyHash,body}) -> {ok:true,consumed:true}`: 정확한 다음 단계만 한 번 소비한다. 전달된 해시를 그대로 신뢰하지 않고 전체 body, 저장된 단계와 확정 계획·소유권 이력에 맞는지 확인한다. 모든 관련 그룹의 자동입찰이 여전히 중지인지 트랜잭션에서 재확인한다. 관리 소유권을 클라이언트 `managedBy` 문자열로 생성하지 않는다.
4. `journal.finishStep({...context,...step,outcome,observedFingerprint?,observedRows?})`: 적용 결과를 기록한다. 실제로 새로 추가한 검색어와 기존 프로그램 소유 행만 관리 이력으로 이어간다. 원래 있던 수동 검색어는 원하는 목록과 같더라도 프로그램 소유로 승격하지 않는다.
5. `journal.finish({...context,outcome})`: 모든 단계가 확인돼야 applied다. 부분 적용이나 모호한 응답은 unknown으로 남기고 다른 실행·설정 시작을 막는다. 원장 재시작 후에도 이 차단은 유지돼야 한다.

`context`는 서버 actor, 연결·캠페인, operationId, planId, planVersion, planHash다. `step`은 stepId, groupId, targetId, phase:add/remove, expectedRowsHash, desiredRowsHash다. 원장 상태는 reserved/sending/applied/unknown/blocked다. API는 소비 시각부터 재전송을 금지하고, consume 응답 자체가 모호해도 unknown으로 처리한다. 서명 PUT과 결과 GET을 관측해도 제공자 원자적 비교 교환이나 완전한 외부 경쟁 제거를 주장하지 않는다.

`createAutobidCrossExclusionStore`는 기본적으로 기존 프로필 RPC와 좁은 `cross_exclusion_group_state` 함수를 통해 실제로 선택된 프로필과 신선한 상품 계층 증명, 중지된 실행 규칙을 읽는다. 별도 `resolveCohort` 콜백이 실제 소재 응답으로 동일 상품 묶음을 증명해야 한다. 클라이언트는 prepare에서 그룹·소재 식별자만 보낼 수 있고, 키워드·소유권·제외 검색어 행은 서버가 구성한다.

`POST /api/autobid-cross-exclusions`의 동작은 다음과 같다.

- `prepare`: connectionId, campaignId, operationId, groups:[{groupId,productId}]를 받아 변경·제거·보존 목록과 검토용 planId/version/hash/만료 시각을 반환한다. 광고 설정 변경은 없다.
- `confirm`: planId, planVersion, planHash, operationId로 정확한 사용자 검토를 확정한다. 현재 프로필·소유권·권한이 바뀌면 거절한다.
- `apply`: 확정한 planId/version/hash를 기존 전송기에 전달한다. 별도 서버 write 플래그가 켜져야 한다.
- `read`: 저장된 검토와 applied/unknown 등 결과를 조회한다.

검토 유효 기간은 기본 15분과 동일 상품 증명의 최대 5분 중 짧은 쪽이다. 이전 계획과 단계별 관측 이력은 보존한다. 불확실한 실행이 남아 있으면 DB 트리거가 기존 실행 경로의 해당 그룹 시작과 프로필 변경을 차단한다.

prepare는 같은 캠페인의 **선택된 모든 프로필**을 먼저 열거한다. 선택에서 빠진 그룹도 실제 소재 ID 응답으로 상품을 확인한다. 같은 상품의 선택된 그룹을 빼면 `cohort_incomplete`, 상품을 확인하지 못하면 `cohort_unverified`로 차단한다. 제목으로 다른 상품이라고 가정하지 않는다. 이 전체 선택 구성은 확인·실행·시작 검증 시 다시 비교한다. 따라서 실제로 선택된 동일 상품 그룹이 하나뿐이면 명시적인 1개 그룹 계획도 적용할 수 있고, 이후 같은 상품 그룹을 추가 선택하면 이전 계획의 시작 증명이 무효가 된다. 선택되지 않은 기존 광고를 프로그램이 관리하는 그룹으로 임의 간주하지 않는다.

모든 새 테이블은 RLS를 켜고 public/anon/authenticated/service_role/config/runtime의 직접 권한을 주지 않는다. `cross_exclusion_data`의 정해진 명령만 내부 서버가 호출한다. 함수가 선택하는 SQL은 코드에 고정돼 있고 호출자 SQL 문자열을 실행하지 않는다. 실제 runtime 역할에 대한 기존 자격증명 발급 테이블 권한 허용 목록을 확장하지 않는다. 중지·결과 기록은 위임 철회 뒤에도 원래 활성 세션과 작업에 결속해 처리할 수 있다.

## 저장 설정 ON 전 적용 상태 증명

`store.verifyAppliedProfile({actor,connectionId,campaignId,groupId,productId,profileId,profileRevision})`은 해당 그룹을 포함한 가장 최근 applied 계획을 조회한다. 현재 선택된 프로필·키워드·버전·연결 세대, 전체 선택 구성, 계획 안의 모든 관리 소유권과 완료 단계 수가 맞아야 한다. 해당 그룹의 현재 네이버 제외 목록을 GET으로 다시 읽어 최종 예상 목록의 의미 해시와 비교하고, 두 번째 DB 검사로 조회 중 설정 변경을 막는다. 그룹 광고가 이미 ON인 것은 허용하지만 그 그룹의 자동입찰은 시작 전 중지 상태여야 한다. 다른 그룹의 자동입찰이 실행 중이어도 현재 그룹의 시작 검증을 할 수 있다.

검증 성공 시 private `cross_exclusion_start_attestations`에 현재 actor/session, 정확한 프로필·계획·설정·소유권·세대에 묶인 30초 일회용 시작 증명을 기록한다. 직접 테이블 접근은 허용하지 않는다. 규칙 시작 직전 트리거에서 승인 원장의 actor/session을 사용해 `cross_exclusion_profile_start_ready(actor,session,connection,group,product,settings)`를 호출한다. 이 함수는 현재 전체 구성과 권한을 다시 검사한 뒤 증명을 한 번 소비한다. 다른 세션·변경된 예산/입찰/시간표·오래되거나 이미 소비한 증명은 시작에 사용할 수 없다. 이미 running인 규칙을 다시 확인하는 것은 새 증명을 소비하지 않는다.

시작 후 외부에서 제외 검색어가 수정되는 상황을 계속 감시하고 자동 정지하는 기능은 이 시작 증명만으로 구현되지 않는다. 감독·수집 주기의 별도 연동에서 관리해야 한다. 이 검증은 광고 자체의 ON/OFF나 네이버 광고 노출을 대신하지 않는다.

## 동일 상품 묶음의 실제 응답 검증

`createAutobidCrossExclusionCohortResolver`는 GET만 수행한다. 각 소재 ID·그룹·캠페인·고객과 중앙 운영 계정의 매핑을 검증하고 전후 연결 세대를 재확인한다. 소재 응답의 `referenceKey`와 `referenceData.id`가 같고, 모든 그룹의 해당 ID와 `mallProductId`가 모두 같아야 동일 상품으로 판단한다. 제목이나 모델명이 같다는 이유로 묶지 않는다.

이 필드 계약은 [네이버 공식 저장소의 실제 응답 예제](https://github.com/naver/searchad-apidoc/issues/1332)를 근거로 한 제한적인 계약이다. 공식 스키마의 모든 응답에서 항상 제공된다고 가정하지 않으며, 실제 GET에 필드가 없거나 값이 맞지 않으면 `cohort_unverified`로 거절한다. sourceContract는 `naver_shopping_reference_key_id_v1`이다. 이 읽기로 PC/모바일 타겟팅까지 증명하지 않으므로 `deviceScopeVerified:false`를 유지한다. 실계정 응답 검증과 Target 실제 반영 테스트는 별도 단계다.

## 적용 순서와 수동 항목 보존

모든 그룹이 네이버에서 `userLock:true`이고 프로그램에서도 중지라고 확인돼야 한다. 각 그룹의 변경 계획을 미리 검증한 뒤 모든 그룹의 추가 단계를 먼저 적용하고, 이후 프로그램 소유의 낡은 항목만 제거한다. 중간 합집합이 70개를 넘으면 제거부터 실행하는 대신 계획을 차단한다.

수동 행의 keyword, type, date를 유지한다. 알 수 없는 Target 행 구조, 변경된 관측 fingerprint, 빠진 소유 행, 수동 구문 제외와 대표 검색어 충돌은 자동 처리하지 않는다. 부분 실패 시 자동 원복 PUT이나 재전송을 하지 않으며 그룹을 시작하지 않는다.

저장소·소유권 또는 실제 응답 검증이 준비되지 않으면 확정 계획과 그룹별 추가·보존·제거 목록을 검토 자료로 제공하고, 네이버 애즈 화면에서 수동 적용한 결과를 다시 확인하는 절차를 사용한다. 수동 적용 확인 전 ‘교차 제외 완료’로 표시하지 않는다.

## 기존 순위 캡처의 구체적인 한계

현재 `browser-extension/shopping-capture/page-functions.mjs`의 `findAds`는 광고 배지가 있는 카드의 상위 3개 **제목만** 반환한다. `positionAd`는 제목과 카드 순서가 유지되는지만 확인한다. 광고 링크를 클릭하지 않는다.

`background.mjs`는 그 3개를 캡처하고 `rank:index+1`, `device:'PC'`로 저장한다. 상품·몰·소재·광고그룹 ID를 수집하거나 연결하지 않는다. `complete:true`도 첫 페이지 상위 3개 캡처의 완료이며 전체 광고 순위나 모든 지면의 완전성을 의미하지 않는다. `capture-core.mjs`는 쇼핑검색 첫 페이지와 검색어 URL을 검증하지만 그룹 식별을 제공하지 않는다. manifest의 activeTab 권한과 팝업 버튼으로 실행되는 사용자 캡처이지 서버 주기 수집기도 아니다.

따라서 이 기존 제목 캡처 데이터를 곧바로 그룹별 실제 순위 자동입찰에 사용하면 안 된다. 같은 상품을 여러 그룹에 넣었을 때 제목만으로 어떤 소재가 노출됐는지 구분할 수 없다. 식별자가 없는 결과는 `autobid-keyword-operations.mjs`의 관측 검사에서 `ambiguous_group_attribution`으로 차단한다. 이 조사를 위해 실광고를 클릭하거나 브라우저의 광고 설정을 수정하지 않았다.

후속으로 PC 쇼핑검색의 `data-shp-contents-id` 소재 ID와 `ad_expose_order` 광고 순서가 실제 관측돼 별도 `ad-rank-page.mjs`와 서버 결속 검사를 추가했다. 이는 기존 제목 캡처와 다른 계약이다. 새 수집기의 범위·근거·테스트는 `autobid-keyword-rank-readiness.md`의 ‘새 PC 쇼핑검색 소재 ID 수집 코어’를 참고한다. 모바일·통합검색까지 검증한 것으로 확대해서 표시하지 않는다.
