# 운영 계정에 위임된 광고계정의 API 조회

2026-12-01. 프로그램 로그인은 `kitsnode` 관리자 계정으로 지정하고, 네이버 광고관리에서는 광고주가 `kitsnode` 광고 운영 계정에 권한을 부여하는 구조다. 두 인증은 별개다. 광고주는 자신의 API 비밀키를 제공하는 대신 운영 계정에 필요한 접근 권한을 부여한다.

[네이버 검색광고 공식 답변](https://github.com/naver/searchad-apidoc/issues/1296)은 계정 접근 권한을 받은 사용자가 자신의 API 라이선스로 광고주 광고를 관리할 수 있다고 안내한다. 프로그램의 API 연결은 여전히 필요하다. 운영 계정의 API 라이선스·비밀키·검색광고 고객 ID를 서버에서 관리하고, 대상 광고주의 광고계정 번호와 검색광고 고객 ID를 구분한다. 네이버의 실제 변경 가능 범위와 키워드·상품별 쓰기는 별도 검증한다.

## 구현된 조회 경로

`keyword-api/src/autobid-delegated-naver-catalog.mjs`의 `createAutobidDelegatedNaverCatalog`는 기존 관리자 카탈로그와 계정 해석·서명 GET 어댑터를 결합한다. 기본값은 비활성이며, 명시적인 전송 함수 없이 켤 수 없다. 이 모듈 자체는 HTTP 경로나 운영 저장소가 아니다.

1. 기존 카탈로그가 로그인 세션·관리자 자격과 대상 연결·위임을 검증한다. 화면에서 받는 값은 작업 종류와 내부 연결 ID, 필요한 캠페인·그룹 ID뿐이다.
2. 신뢰하는 서버 저장소가 승인된 연결의 광고계정 번호와 고객 ID를 확인한다. 클라이언트가 보낸 API 키·비밀키·고객 ID는 입력 검증에서 거부된다.
3. 서버의 중앙 운영 계정 인증정보로 `/ad-accounts`를 조회한다. 운영 계정의 고객 ID를 요청 헤더에 사용하고, 응답에 있는 해당 광고계정의 검색광고 고객 ID가 저장된 값과 일치해야 다음 단계로 진행한다.
4. 같은 운영 계정의 라이선스·비밀키로 서명하되, 대상 광고주의 고객 ID를 `X-Customer`에 넣어 캠페인·그룹·상품·키워드 GET을 수행한다.
5. 조회 전후에 연결·위임·권한 세대를 재확인하고, 종료 시 원래 카탈로그가 세션과 권한을 다시 검증한다. 철회되거나 재연결된 조회 결과는 반환하지 않는다. 화면에는 정제된 항목만 반환하고 API 인증정보는 반환하지 않는다.

`READ_ONLY` 역할도 조회에는 사용할 수 있다. 조회 성공이나 이 역할 목록만으로 입찰 변경 권한이 있다고 판정하지 않는다. 각 읽기마다 중앙 인증정보를 다시 불러와 키 교체를 반영하며, 계정 조회를 캐시해 철회 확인을 생략하지 않는다. 취소 시 전송 신호를 중단하고 후속 조회도 진행하지 않는다. 공급자 측 철회와 요청 사이 경합을 원자적으로 제거한다는 보장은 없다.

## 서버 의존성 계약

- `verifySession(token)`: 서버가 실제 인증한 `{id, sessionId}` 또는 거부 결과.
- `authorize({actorId, sessionId, connectionId})`: 기존 카탈로그의 승인 바인딩. `ownerId`, `connectionId`, `customerId`, `connectionRevision`, `delegationGeneration`, `authorityGeneration`, `readAllowed`를 반환한다.
- `resolveConnection(binding)`: 신뢰하는 저장소에서 같은 바인딩과 문자열 `adAccountId`를 조회한다. 연결·위임·권한 변경을 세대에 반영하고 불일치나 철회는 거부한다. 필요한 요청별 세션 문맥은 서버에서 결속해야 한다.
- `getOperatorCredentials()`: 서버 비밀 저장소에서 `{apiKey, secretKey, principalCustomerId}`를 반환한다. 광고주나 화면 입력에 따라 인증정보를 선택하지 않는다.
- `fetcher`: 명시적으로 주입한 네트워크 전송. 테스트는 모두 가짜 전송을 사용한다.

## 검증 및 남은 작업

Windows Node.js 24에서 아래 명령으로 신규 11건과 기존 18건, 총 29건을 검증했다. 서명·계정 헤더, 읽기 권한, 외부 입력 거부, 잘못된 계정 매핑, 위임 철회, 재연결 세대 변경, 취소, 비밀정보 비노출, 인증정보 교체를 포함한다.

```powershell
node --test keyword-api/src/autobid-delegated-naver-catalog.test.mjs keyword-api/src/autobid-admin-catalog.test.mjs keyword-api/src/naver-account-map.test.mjs keyword-api/src/naver-ad-read.test.mjs
```

운영 인증·저장소·네이버 계정에 활성화하지 않았다. 중앙 비밀 저장소와 실제 연결·위임 저장소를 구현·검증해야 하고, 실제 응답 계약과 권한은 최종 실계정 시험 때 확인해야 한다. 유니킴 계정에 접근할 수 있는 운영 계정으로 진행하는 실제 조회·입찰 시험은 사용자의 별도 지시 전까지 수행하지 않는다.
