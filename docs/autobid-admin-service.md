# 지정 관리자 API와 영속 저장소

새 프로젝트 설치와 전용 설정 서버 역할은 [독립 초기 설치](autobid-standalone-install.md)와 [읽기 전용 준비 상태 점검](autobid-operational-readiness.md)을 따른다. 일반 비소유자 역할에서 설정·상품 저장과 권한 거절을 검증했으며, 설치 연결의 관리자 권한을 앱 서버에 재사용하지 않는다.

2026-12-01. 실제 유니킴 계정 조회·입찰 시험은 사용자 지시 후 마지막에 한다. 아래 구현은 PostgreSQL·로컬 HTTPS·화면을 합성 계정/전송기로 검증한 뒤 승인된 새 프로젝트에 초기 스키마와 서버 전용 DB 계정을 적용했다. 프로그램 Auth 로그인과 네이버 테스트는 하지 않았다.

## 실행 구성

`keyword-api/admin-server.mjs`는 명시적 `KITS_ADMIN_SERVER_ENABLED=configuration_only` 설정에서만 시작한다. 기존 키워드 서버와 별도 프로세스이며 127.0.0.1에만 바인딩한다. HTTPS reverse proxy 또는 로컬 인증서·개인키를 명시할 수 있다. 이 진입점은 자동입찰 호스트를 만들거나 DB gate를 켜지 않는다.

`createAutobidPersistentAdminService`는 실제 Supabase Auth 사용자 검증과 서버 전용 PostgreSQL pool을 결합한다. 지정 관리자 UUID·보호된 관리자 원장·정확한 활성 세션·토큰 만료를 검증한다. 관리자 등록·준비·광고주 위임을 자동으로 생성하지 않는다.

| 경로 | 기능 |
|---|---|
| `/api/admin/session` | 현재 관리자·세션 확인 |
| `/api/advertiser-accounts` | 활성 위임·유효한 광고주만 목록 제공, 탈퇴 예약 대상 제외 |
| `/api/admin/catalog` | 중앙 운영 계정으로 캠페인·그룹·상품·키워드 조회 |
| `/api/advertiser-requests` | 광고주 요청사항 조회·버전 기반 저장 |
| `/api/autobid-product-drafts` | 검증된 쇼핑 상품의 설정 초안 조회·저장 |

서버의 키·고객 ID·관리자 식별자를 요청 본문에서 선택할 수 없다. 계정 목록은 권한을 재확인한 두 조회를 비교하며 현재 최대100개다. 목록이나 조회 성공 자체로 입찰 실행을 승인하지 않는다.

## DB 거래와 상품 증명

`autobid-admin-postgres-store.mjs`는 관리자·세션·소유자 탈퇴 예약·연결·위임을 실제 거래 안에서 재검증한다. 연결/위임 세대와 문서 버전·요청 ID를 결속해 오래된 저장, 다른 계정으로의 재생, 잠금 대기 중 만료와 중복 저장을 거부한다. DB 시간으로 분당120회 호출 제한도 공유한다.

상품 카탈로그는 계정·캠페인·그룹·상품을 공급자 응답으로 검증한 뒤에만 `recordCatalogTargets`를 호출한다. 증명은 같은 권한·세대·계층에 묶고 위임 만료를 넘지 않게 최대5분간 저장한다. 일반 HTTP 요청으로 임의 상품을 등록하는 경로는 없다. 실행 호스트는 별도로 매10분 슬롯 전에 신뢰된 상품 증명을 갱신해야 한다.

새 private schema는 API 역할에 테이블/함수 접근을 부여하지 않는다. 운영 서버 DB 역할과 원장 초기화는 실제 스키마 검토 후 별도로 구성해야 한다. 새 마이그레이션을 기존 운영 DB에 적용하거나 모든 과거 마이그레이션을 무조건 push하지 않았다.

## 연결·탈퇴·보관

연결 해제는 권한/세대를 철회하고 규칙을 중지한다. 확정된 새 관리자·실행 이력은 자유 문안·회원/광고계정 식별자를 제거한 가명 기록으로1년 보관한다. 기존 탈퇴 RPC는 원래 FK 검사 전에 이 처리를 수행하도록 감쌌으며, 기존의 관리자 보호와 다른 서비스의 보호 참조는 유지한다. 원래 함수 본문을 사용하는 격리 시험도 수행했다.

이미 전송됐거나 미확정인 시도 및 현재10분 슬롯의 중복 방지 이력은 삭제하지 않는다. 이 경우 중지·권한 철회를 유지한 pending 상태이며 탈퇴는 기존 `protected_reference`로 반환한다. 이를 가명 처리 완료로 표시하지 않는다.

만료 삭제는 DB 시각과 최대1000개 묶음을 사용한다. `autobid-retention-maintenance.mjs`는 기본 비활성이며 `KITS_ADMIN_RETENTION_ENABLED=true`에서만 서버에 연결된다. 삭제와 개인정보 없는 건수 감사 기록은 같은 거래로 확정한다. 가득 찬 묶음은1분 뒤 이어 처리하고 평상시에는24시간 간격으로 확인한다. 미확정 실행 원장은 이 삭제 대상에 들어가지 않는다. 기존 다른 광고·동의 스키마의 보관 정책까지 바꾼 것은 아니다.

## 입력과 비밀 보관

[Windows 준비 안내](autobid-windows-local-setup.md)의 스크립트는 공개 설정 JSON과 Windows DPAPI로 보호한 서버 인증정보를 분리한다. 로컬 TLS 신뢰는 정확히 설정된 loopback 서버와 인증서 지문에만 적용된다. 원격 PostgreSQL 연결은 `sslmode=verify-full`을 사용한다. 비밀값은 서버 자식 프로세스 환경에만 전달하며, 화면/로그/패키지에는 넣지 않는다.

프로그램은 현재 지정 관리자 계정의 이메일·비밀번호 인증 후 UUID를 검증한다. `kitsnode`라는 이름만 입력하는 별도 사용자명 해석은 연결하지 않았다. 앱 원장은 발급/갱신 전부터 기록되지만, 미확인 원격 철회의 실제 복구 확인자는 여전히 운영 연결의 선행 조건이다.

## 검증 명령

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run test:autobid:offline
npm.cmd run test:autobid:postgres
npm.cmd run test:autobid:package
```

DB 시험은 새 localhost PostgreSQL 클러스터와 매 실행 무작위 marker를 검증한 뒤에만 fixture를 만든다. 기존 localhost DB URL만 설정해서 파괴적인 fixture가 실행될 수 없게 했다. 실제 운영 마이그레이션 적용·실제 계정·설치/자동 시작 검증은 이 결과에 포함하지 않는다. 마지막 검증 수치는 OVERVIEW의 현재 기록을 따른다.
