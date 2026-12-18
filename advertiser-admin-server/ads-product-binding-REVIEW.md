# 광고 성과 상품별 바인딩 검토

> 로컬 검토용이다. 실제 Supabase 조회·승인 API에는 연결되지 않았고 운영에서 사용하면 안 된다.

2026-12-18 Windows 서버의 자동입찰 원본 `keyword-api/src/autobid-performance-report.mjs`를 읽기 전용으로 확인했다. `fingerprintPerformanceBinding`은 다음 순서로 객체를 만들고 `JSON.stringify`의 UTF-8 바이트를 SHA-256(hex)한다.

1. `ownerId`, `connectionId`, `productId`, `campaignId`, `groupId`
2. `customerId`, `adAccountId`, `connectionRevision`
3. `delegationGeneration`, `authorityGeneration`

연결 하나에 지문 하나가 아닌 **상품별 지문**이다. 상품·캠페인·그룹이나 권한 세대가 바뀌면 이전 지문을 그대로 쓸 수 없다. `ads-product-binding.mjs`는 그 순서와 입력 형식을 검토용으로 재현하며, 활성 `product_targets`, `connection_generation`과 `delegation_generation`의 일치 및 `verified_until`을 요구한다. 서버 출력이 공급하는 타임스탬프 타입은 실제 어댑터에서 명시적으로 검증·정규화해야 한다.

원본 `autobid-performance-history-store.mjs`는 저장·조회 시 기존 광고주 연결의 owner, customer, 계정, revision, delegation/authority 세대를 확인하고 상품 대상의 활성·세대·유효기간을 확인한다. 원본 `authorizePersistentConnection`은 관리자·소유자 lifecycle·요청자의 활성 세션·위임 만료도 확인한다. Customer ID나 단순 `active/read_allowed`만으로 소유·위임이 입증되지 않는다.

현재 `ads-supabase-adapters.mjs`는 단일 연결에서 단일 지문을 구하는 **이전 후보 계약**이며 이 산식을 실제 데이터에 적용할 수 없다. 상품별 승인된 대상 목록을 신뢰된 서버에서 조회하고 각 대상의 지문을 독립적으로 생성·조회 전후 재검사하도록 재설계해야 한다. 회사·운영자·증거의 승인 검증, 원본 lifecycle·동의·세션·authority 세대, 소스의 유효기간을 검증하기 전에는 광고 API를 운영에 마운트하지 않는다. 이 모듈은 원본 함수와 실제 Supabase 레코드의 종단 간 일치도 아직 검증하지 않았다.

`ads-product-reader.mjs`는 위 산식을 상품별로 적용하는 미마운트 서비스 후보다. 각 행의 `expires_at`을 조회 전후 검사하고 응답에서 제외한다. 회사 승인과 원본의 `authority_generation`을 포함한 권한 세대·대상 목록의 응답 전 재검사를 요구한다. 이를 위해 신뢰된 `authorizeCompany`, `validateSourceAccess`, 상품별 매개변수 SQL 어댑터가 필요하다. 특히 현재 검토용 승인 증거 테이블은 `authority_generation`을 기록하지 않으므로 운영 SQL과 승인·회수 정책을 보완해야 한다. 모의 의존성 테스트는 실제 소유·위임 검증이나 Supabase의 RLS를 대신하지 않는다.

최종 응답 전 신뢰된 `verifyFinalAuthority`가 DB 시간으로 소속·승인 증거·원본 수명·모든 상품 대상과 성과 보관 만료를 다시 확인하도록 하는 계약을 추가했다. **구현체는 아직 없고**, 콜백 부재·거부·검증 시점이 역행하거나 만료된 경우 결과를 반환하지 않는다. 분리된 DB 간 확인은 원자적이라고 보장할 수 없으며, 같은 DB라도 검증 트랜잭션이 끝난 직후 권한이 회수되는 경쟁 상태를 완전히 없애지는 못한다. 현재는 모의 테스트만 있으며 운영 연결은 금지한다.
