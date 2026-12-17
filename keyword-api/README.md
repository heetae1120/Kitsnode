# KITS 네이버 키워드 조회 서버

GitHub Pages는 정적 호스팅이므로 네이버 비밀 키로 서명하는 서버를 실행할 수 없습니다. 이 디렉터리는 Pages와 분리해 배포하는 작은 Node.js API입니다. **실제 키는 프런트엔드·GitHub 저장소·채팅에 넣지 마세요.**

KITS-STARTER-3.0은 사용자 입력만으로 계산하며 광고 키워드 조회와 [시장 자료 등록·조회](#starter-시장-자료)를 호출하지 않습니다. 기존 KITS-MARKET-2.0 자료 검수 경로는 별도로 유지합니다.

## 공식 제공 항목

네이버 공식 `naver/searchad-apidoc` 저장소의 `gh-pages:assets/json/ncc-keywordstool.json`과 Python 서명 예제를 확인해 구현했습니다.

- `GET https://api.searchad.naver.com/keywordstool`
- `hintKeywords`: 쉼표로 구분, 최대 5개. `showDetail=1`.
- `relKeyword`: 입력/연관 키워드
- `monthlyPcQcCnt`, `monthlyMobileQcCnt`: 최근 30일 검색 횟수. `<10`은 정확한 0이 아닌 0~9 범위입니다.
- `monthlyAvePcClkCnt`, `monthlyAveMobileClkCnt`: 최근 4주의 키워드 광고별 월평균 클릭 지표
- `compIdx`: PC 광고 경쟁 정도. high/mid/low를 높음/중간/낮음으로 표시합니다.

전체 네이버 검색어의 실시간 인기 순위, 실제 평균 CPC, 구매전환율을 이 API에서 얻었다고 표시하지 않습니다. 화면의 순위는 조회·필터 결과 안에서 기기별 검색량을 정렬한 값입니다.

## 환경변수

`.env.example`을 `.env.local`로 복사하고 **자신의 PC 또는 배포 서비스의 비밀 환경변수 설정에서** 입력합니다. `.env.local`은 Git에서 제외됩니다.

| 이름                         | 내용                                                                                                      |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `NAVER_SEARCHAD_API_KEY`     | API 라이선스 키                                                                                           |
| `NAVER_SEARCHAD_SECRET_KEY`  | HMAC 서명용 원문 비밀 키                                                                                  |
| `NAVER_SEARCHAD_CUSTOMER_ID` | 고객 ID                                                                                                   |
| `ALLOWED_ORIGINS`            | 허용할 프런트엔드 origin. 기본 `https://heetae1120.github.io`. 여러 개는 쉼표로 구분하며 경로는 넣지 않음 |
| `KEYWORD_API_PORT`           | 로컬 서버 포트, 기본 8787                                                                                 |
| `KEYWORD_API_HOST`           | 로컬 바인딩, 기본 127.0.0.1                                                                               |

프록시에서만 치환되는 placeholder 비밀 키로는 HMAC을 만들 수 없습니다. 실제 서명 가능한 원문 값을 서버의 안전한 비밀 환경변수에 등록해야 합니다.

## 로컬 실행

외부 의존성이 없는 Node.js 22 이상 서버입니다. 저장소 루트에서:

```sh
npm run keywords:server
```

프런트엔드는 별도 터미널에서 `npm run dev`로 실행합니다. 서버 `.env.local`의 `ALLOWED_ORIGINS`에 개발 페이지의 origin(`http://localhost:3000`)을 넣습니다.

키워드 도구의 **조회 서버 연결**에서 `http://localhost:8787/api/keywords`를 저장하고 검색합니다. 키가 없으면 503과 설정 필요 메시지를 반환하며 가짜 실데이터를 반환하지 않습니다.

## 별도 서버 배포 예: Vercel

1. 동일 GitHub 저장소를 새 Vercel 프로젝트에 연결합니다.
2. **Root Directory를 `keyword-api`**, Framework Preset을 **Other**로 선택합니다. 루트 Next.js 프로젝트를 다시 배포하는 방식이 아닙니다.
3. 위의 네이버 인증 정보 세 가지를 서버 환경변수로 등록합니다. `ALLOWED_ORIGINS=https://heetae1120.github.io`도 설정합니다.
4. 배포합니다. `vercel.json`에 API 함수와 정적 안내 페이지가 정의되어 있습니다.
5. 발급된 주소의 `/api/keywords`를 사이트의 **조회 서버 연결**에 입력·저장합니다. 주소는 비밀 값이 아니며 현재 브라우저에만 저장됩니다.

필요하면 프런트엔드 빌드에 비밀 값이 아닌 `NEXT_PUBLIC_KEYWORD_API_URL=https://your-api.vercel.app/api/keywords`를 지정해 기본 주소를 고정할 수도 있습니다. 그 외 네이버 키에는 절대 `NEXT_PUBLIC_`을 붙이지 마세요.

조회 서버는 **https://kitsnode.vercel.app/api/keywords**에 배포되어 있습니다. GitHub Pages 빌드는 이 주소를 기본 조회 서버로 사용하며, 브라우저에서 별도로 저장한 서버 주소가 있으면 해당 설정을 우선합니다. CORS와 배포 응답을 확인했으며, **2026-10-29 실제 검색광고 계정으로 검색량 조회에 성공**했습니다. `미니가습기` 요청이 HTTP 200과 `source: "naver"`인 연관 키워드 716개를 반환했습니다. 이 개수와 검색량은 조회 시점에 따라 달라집니다. 쇼핑 검색 API는 2026-07-31 종료됐습니다. Production에 등록된 검색광고 인증 정보는 네이버에서 유효한 조합이어야 합니다. 서버 서명·매핑·CORS·캐시·오류 처리는 모의 응답 테스트로 검증합니다.

## 동작과 제한

### 인증 오류 진단

`NOT_CONFIGURED`(누락 또는 공백뿐인 값), `INVALID_AUTH_CONFIG`(앞뒤 공백·실제/문자열 줄바꿈·따옴표·헤더에 사용할 수 없는 문자)는 네이버에 요청하지 않고 503을 반환합니다. 값을 자동으로 잘라내거나 디코딩하지 않습니다. Vercel 환경변수에는 `.env` 문법의 따옴표나 `이름=` 부분을 붙이지 말고 값만 입력하세요.

상류 오류 응답과 검색광고 설정 오류에는 `diagnosticId`가 포함됩니다. Vercel Runtime Logs에서 이 ID 또는 `naver_searchad_error`를 검색하세요. 서버 로그에는 변수 이름별 이상 유형, 상류 HTTP 상태, 고정 서명 방식과 경로, 밀리초 타임스탬프, `clockSkewMs`가 남습니다. `clockSkewMs`는 로컬 시각에서 네이버 응답의 `Date`를 뺀 대략적인 값이며 네트워크 지연과 초 단위 반올림을 포함합니다. `Date`가 없거나 유효하지 않으면 `null`입니다.

네이버 오류 JSON의 `code`와 `message`를 `upstreamError`에 추출해 **서버 로그에만** 기록합니다. RFC 7807 오류는 `type`과 `title`·`detail`을 각각 같은 두 진단 필드로 매핑하며, 동일한 마스킹·길이 제한을 적용합니다. 인증 키·비밀 키·고객 ID·서명과 그 URL 인코딩/Base64 표현, 입력 키워드·요청 URL을 `[REDACTED]`로 마스킹하고 인증 헤더 표현도 제거합니다. 마스킹 후 제어문자를 제거하고 code는 80자, message는 500자로 제한합니다. 전체 응답이나 다른 JSON 필드, 헤더 원문은 기록하지 않으며 클라이언트에는 네이버 code/message를 전달하지 않습니다. 본문은 최대 16KB까지만 읽습니다. `parseStatus`가 `parsed`면 추출 성공이며, 비문자열·비숫자 필드는 `null`입니다. `empty`, `invalid_json`, `too_large`, `unavailable`이면 두 필드는 `null`로 남고 기존 오류 응답은 유지됩니다.

`NAVER_AUTH_ERROR`(상류 401/403)이고 설정 이상이 없다면, 같은 검색광고 계정에서 발급한 API 라이선스 키·원문 비밀 키·고객 ID 조합인지, API 사용 권한이 있는지 확인하세요. 개발자센터 Client Secret이나 네이버 클라우드 인증 방식과 혼용하면 안 됩니다. 비밀 키가 Base64처럼 보여도 디코딩하지 않습니다. 서명은 [공식 예제](https://github.com/naver/searchad-apidoc/blob/master/python-sample/examples/signaturehelper.py)와 같이 원문 UTF-8 키로 `timestamp.GET./keywordstool`을 HMAC-SHA256 처리하고 결과를 Base64로 인코딩합니다. 쿼리 문자열은 서명에서 제외합니다.

Vercel에서 실제 호출 중인 배포의 Production/Preview 환경에 세 변수가 모두 등록되어 있는지 확인하고, 값을 수정한 뒤 새로 배포하세요. 설정이 정상이어도 로그만으로 키 일치 여부나 권한을 확정할 수는 없습니다. 실제 키를 채팅이나 이슈에 붙여 넣지 마세요.

- 서버가 HMAC-SHA256(`timestamp.GET./keywordstool`) 서명을 생성하며 브라우저에는 키를 전달하지 않습니다.
- 서버 origin 허용 목록, 클라이언트별 분당 20회 제한, 인스턴스별 분당 60회 상류 호출 제한, 10분 캐시를 둡니다. 캐시 재사용 시 실제 최초 조회 시각을 유지합니다.
- 제한과 캐시는 인스턴스 메모리 기준입니다. 여러 인스턴스로 공개 운영한다면 호스팅 방화벽·공유 제한 저장소 등에서 통합 한도를 적용하세요.
- 네이버 요청은 최대 8초, 반환 목록은 최대 1,000개입니다. 잘린 응답은 표시합니다.
- 인증 실패·할당량·타임아웃·응답 오류는 명시적인 오류를 반환합니다. 자동으로 데모 결과로 바꾸거나 인증 값·상류 오류 원문을 응답에 노출하지 않습니다.
- CORS는 허용 origin만 응답합니다. CORS 자체가 API 이용 인증을 대신하지는 않습니다.

## STARTER 시장 자료

이 경로는 정적 페이지와 같은 저장소의 별도 Node 서버를 사용합니다. 네이버 [쇼핑 검색 API 종료 공지](https://developers.naver.com/notice/article/32530)에 따라 기존 키로도 2026-07-31 이후에는 쇼핑 검색을 호출할 수 없습니다. API HUB 대체 경로도 없습니다. [검색광고팀의 2026-12-08 답변](https://github.com/naver/searchad-apidoc/issues/1532)에 따라 상품 선정과 시장 조사에 `/keywordstool` 자료를 사용하지 않습니다. 레거시 `mode=shopping` 코드는 이전 인터페이스 호환용입니다.

### 서버와 권한 설정

웹 관리자 업로드는 아래 세 단계를 모두 사용합니다. 별도 저장소가 없는 서버에서 소규모 자료를 검수할 때는 3번의 허가 설정과 [로컬 검수 절차](#서버-운영자의-로컬-검수)를 따릅니다.

1. 기존 상담 관리자와 동일한 Supabase 프로젝트에 [starter-market.sql](starter-market.sql)을 적용합니다. 원본은 RLS와 권한 회수로 비공개이며 서버의 `service_role`로만 승인 기록을 등록·조회합니다. 새 회원 테이블은 필요하지 않습니다.
2. 서버에서 기존 `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CONSULTATION_ADMIN_EMAILS`, `ALLOWED_ORIGINS`를 사용합니다. 브라우저는 기존 상담 API와 같은 디렉터리의 `starter-market`으로 연결됩니다. 공개 환경변수에는 서버 비밀값을 넣지 마세요.
3. 계약 또는 검수 자료의 증빙을 확인한 운영자가 서버 전용 `STARTER_MARKET_SOURCES`에 JSON 배열을 설정합니다. 미설정 기본값은 `[]`입니다. 아래 구조에서 빈 값은 실제 허가 정보로 채웁니다. `grant`는 비공개 허가 기록 식별자, `name`은 표시 허가된 출처명입니다. `from`과 `until`은 KST 허가 기간입니다. `scopes`에는 확인된 범위만 넣습니다.

```json
[{"id":"","name":"","grant":"","from":"","until":"","scopes":[],"hosts":[]}]
```

시장 분석 `research`, 상품명·집계·가격·리뷰의 고객 표시 `display`, 비공개 원본 및 회원 요약 보관 `storage`, 진단서 출력 `pdf`가 모두 허가된 출처만 사용할 수 있습니다. `links`와 `hosts`의 정확한 호스트명이 함께 허용된 HTTPS 상품 링크만 표시합니다. 허가 기한 이후에도 저장한 요약의 열람과 PDF 이용이 가능한지 확인하세요. 서버는 승인 시점의 허가 설정 해시를 대조합니다. 설정을 바꾸면 종전 승인은 신규 조회에서 빠지므로 해당 범위를 재검수하세요. 원본 보관 기한과 삭제는 계약에 맞춰 별도로 관리합니다.

### 관리자 절차와 JSON 서식

`/tools/admin/`에 로그인하고 **STARTER 시장 자료 검수**에서 빈 서식을 내려받습니다. 같은 권한과 관측 조건의 대표어·규격·기기별로 한 파일씩 작성하고, 사용하지 않는 배열은 `[]`로 둡니다. 원본 파일은 공개 저장소에 넣지 않습니다. 모든 일시는 초 단위 `YYYY-MM-DDTHH:mm:ss+09:00`입니다. 자료가 없는 숫자는 `null`로 둡니다.

| 필드 | 입력 기준 |
|---|---|
| `source`, `reference`, `version` | 서버에서 승인한 출처 ID, 원본 추적용 기록 ID, 표본 버전입니다. 같은 관측의 수정본은 버전을 바꿉니다. |
| `keyword`, `aliases`, `category`, `family`, `spec` | 대표어, 같은 뜻의 별칭 배열, 세부 분류, 제품군, 비교 규격입니다. 본품과 부속품, 방식과 용량을 구체적으로 구별합니다. |
| `device`, `sort`, `method`, `observedAt`, `expiresAt` | `pc` 또는 `mobile`, 정렬, 관측 프로토콜, 관측일시, 자료 만료일시입니다. 프로토콜에는 순위 산정·비교군 집계 방법을 포함합니다. |
| `days`, `searches`, `results`, `registered` | `30`, 관측 종료일 기준 30일 절대 검색 횟수, 동일 조건 전체 결과 수입니다. 검증된 전체 등록 수에만 `registered=true`를 씁니다. |
| `products`, `ads` 공통 | 상품 ID `id`, 최초 노출 순서 `rank`, 상품명 `title`, 실제 `brand`, 원 단위 무조건 판매가 `price`, `priceType=sale`, `kind=standard`, 일치하는 `family`와 `spec`을 기록합니다. 판매처나 제조사로 브랜드를 채우지 않습니다. 렌탈·묶음·조건부 할인·소모품·액세서리는 별도로 분류해 평가에서 제외합니다. |
| `products` | `channel=organic`인 일반 검색의 동급 상품을 순서대로 담습니다. `url`은 선택입니다. 중복 ID를 제거한 첫 40개가 브랜드 표본입니다. |
| `reviewMethod=net` | 상품별 누적 `reviews`, 집계 단위 `unit`과 `stable=true`가 필요합니다. `history`에 동일한 출처·기기·상품 ID·집계 단위로 관측한 과거 누적값과 일시 `at`를 담습니다. 7일·30일 전 같은 시각 자료만 비교합니다. 통합, 옵션 변경, 리뷰 이관 때에는 `stable=false`로 표시합니다. |
| `reviewMethod=created` | 상품별 `created`에 같은 ID와 집계 단위, `complete=true`, 전체 작성 일시 배열 `timestamps`와 완전한 범위 `(from, to]`를 제공합니다. `to`는 현재 관측 시각과 같습니다. 집계가 바뀐 상품은 제외합니다. |
| `ads` | 상단 `session`과 행별 `session`이 같고 `channel=naver-shopping-ad`, `verified=true`인 광고만 씁니다. 페이지별 순위와 `page`를 기록합니다. 실제로 확인한 페이지만 상단 `checkedPages`에 넣습니다. `[1,2]`가 모두 확인되어야 점수를 냅니다. 입찰가·CPC는 제외합니다. |
| `peers` | 공급처가 같은 방법으로 집계한 비교어별 원자료 요약입니다. 각각 출처, 원본 참조, 세부 분류, 기기, 정렬, 관측 방식·시각, 기간 및 검색량을 기록합니다. `results`는 전체 결과 수, `products`, `identified`, `brands`는 각각 상위 고유 상품·브랜드 식별 상품·고유 브랜드 수입니다. `reviewDays=7`, 같은 `reviewMethod`, 유효 대표 상품 수 `reviewN`, 일평균 중앙값 `reviewMedian`을 사용합니다. 사전 산정 점수는 받지 않습니다. |

**자료 불러오기**에서 1.9MB 이내 JSON을 선택합니다. `POST /api/starter-market`의 `preview`에서 서버가 관리자 세션과 허가, 유효 건수와 제외 사유를 검사합니다. 결과를 검토하고 **검수 완료 및 승인 저장**을 누르면 `approve`에서 같은 관리자·파일·허가에 대한 서명을 대조하고 재검증합니다. 저장 직후 자동 재조회하며 **대표어 재조회**와 **승인 원본 다운로드**로 대조할 수 있습니다. 원본을 다시 받는 `GET ?original=<승인 UUID>`도 관리자 인증이 필요합니다.

기존 시장 분석 모듈의 `GET /api/starter-market?keyword=...&device=pc`는 정규화한 대표어와 별칭으로 찾고, 규격이 모호할 때 반환된 후보의 `choice`로 다시 조회합니다. 기기별 자료를 합산하지 않습니다. 같은 규격에서 요청 기기가 없으면 사용 가능한 관측 기기를 명시합니다. 최신 관측이 만료되면 유효한 이전 승인본을 날짜와 함께 표시합니다. 유효한 승인본이 없으면 해당 사유를 반환합니다. 원본 상품 ID, 비교어 목록, 허가 증빙, 승인자 정보는 공개 응답에 넣지 않습니다.

실제 제휴 피드나 예약 수집은 연결되어 있지 않습니다. 각 업로드에 실재하는 이력을 포함해야 합니다. 자료가 없을 때 테스트 응답으로 대체하지 않습니다. [STARTER 계산 기준](../README.md#starter-시장-진입-진단)과 [테스트](../tests/starter-entry.test.ts)를 참고하세요.

### 서버 운영자의 로컬 검수

아래 명령은 프로젝트 루트에서 실행합니다. 서버 전용 `STARTER_MARKET_SOURCES`는 상단의 허가 설정과 동일한 값을 사용합니다. 운영자가 출처와 실제 허가 범위를 먼저 확인해야 합니다. 확인값은 미리 본 내용의 변경을 검사할 뿐 자료 사용 권한을 부여하지 않습니다.

1. 저장소 밖에 운영자 전용 폴더를 만들고 **웹 관리자와 같은 빈 서식**을 생성합니다. 아래 경로는 예시입니다.

```sh
mkdir -p -m 700 "$HOME/kits-private"
npm run market:review -- --template "$HOME/kits-private/products.json"
```

2. 위 표에 따라 승인 근거가 있는 자료로 채웁니다. 일반 상품의 누적 리뷰만 확보했다면 `products`에 동급 상품과 `reviews`를 기록하고 이력이 없는 행은 `history: []`로 둡니다. `searches`, `results`가 없으면 `null`, `ads`, `peers`, `checkedPages`가 없으면 `[]`입니다. 필요한 출처와 관측 조건은 그대로 기록합니다. 복수 표본은 각각 작성한 객체를 하나의 JSON 배열에 담습니다.
3. 미리보기에서 출처, 규격, 기기, 관측일, 유효·제외 건수와 브랜드별 누적 리뷰 최다 상품을 원본과 대조합니다. 조건이 맞으면 출력된 검수 확인값을 두 번째 인수로 넣습니다. 파일 변경이나 권한 변경 시 다시 검수해야 합니다. 기존 출력 파일은 덮어쓰지 않습니다.

```sh
npm run market:review -- "$HOME/kits-private/products.json"
npm run market:review -- "$HOME/kits-private/products.json" '검수확인값' "$HOME/kits-private/approved.env"
```

4. 다음과 같이 로컬 서버에서 확인합니다. 웹 앱은 `NEXT_PUBLIC_CONSULTATION_API_URL=http://127.0.0.1:8787/api/consultations`로 실행하고 해당 앱의 주소를 `ALLOWED_ORIGINS`에 포함합니다.

```sh
node --env-file-if-exists=keyword-api/.env.local --env-file="$HOME/kits-private/approved.env" keyword-api/server.mjs
```

승인 파일에는 검색용 대표어·별칭, 허가 설정 해시, 규격 식별자와 표시용 요약이 들어 있습니다. 원본 파일·상품 ID 목록·비교어 원문·권한 증빙을 복사하지 않습니다. `STARTER_MARKET_CATALOG` 값은 gzip과 Base64로 인코딩되어 있어 암호화 효과는 없습니다. 서버 전용으로 보관하며 공개 빌드와 저장소에 넣지 마세요. 서버의 환경변수 용량 한도를 넘는 자료는 관리자 저장소를 사용하세요.

이 경로는 `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`가 모두 없을 때만 공개 요약 조회에 사용합니다. 일부만 설정되거나 저장소가 응답하지 않을 때 임의 전환하지 않습니다. 관리자 원본 조회 및 업로드는 비활성화됩니다. 자료가 만료되면 동일한 조건의 유효한 이전 관측을 찾습니다. 허가가 변경되거나 만료된 출처는 신규 조회에서 제외합니다.

### 키워드 통계 부가 필드

키워드 통계 응답에는 제공된 경우 `pcCtr`, `mobileCtr`, `adDepth`를 추가로 매핑합니다. 각각 `monthlyAvePcCtr`, `monthlyAveMobileCtr`, `plAvgDepth`에서 읽으며 월간 검색량이나 클릭 수로 임의 역산하지 않습니다.

## 조회 전용 추정 입찰가와 경쟁 상품 후보

- `GET /api/keywords?mode=bid-estimate&keywords=키워드&device=PC&position=3`: **파워링크** Estimate API를 서명한 POST로 조회합니다. 외부 클라이언트에는 GET만 허용하며 실제 입찰 변경 API는 호출하지 않습니다. PC 위치는 1~10, MOBILE은 1~5입니다. 결과는 `source: "naver-bid-estimate"`, `bids: [{keyword, bid}]`이며 미제공 입찰가는 null입니다. 이 값은 시장 전체의 실제 평균 CPC가 아닙니다.

### 쇼핑검색광고 추정 입찰가

`GET /api/keywords?mode=shopping-bid-estimate&targetType=id&targetId=광고소재ID&device=PC&position=3`

`targetType=id`는 `nad-`로 시작하는 광고 소재 ID, `targetType=product`는 네이버 쇼핑 상품 ID를 받습니다. 스마트스토어 상품번호와 다를 수 있습니다. 기존 검색광고 인증으로 공식 `POST /npla-estimate/average-position-bid/{type}`를 조회하며 쇼핑 검색 OpenAPI 인증은 필요하지 않습니다. 기기·목표 위치 범위는 파워링크와 같습니다. 응답은 `source: "naver-shopping-bid-estimate"`, `adType: "shopping-search"`, `targetType`, `targetId`, `device`, `position`, `bid`, `fetchedAt`입니다. 미제공·다른 ID·다른 위치의 결과는 `bid: null`이며 파워링크 추정가로 대체하지 않습니다. 광고 유형·ID 유형·기기·목표 위치별 캐시를 분리합니다.

2026-10-29 운영 인증으로 소재 ID의 PC 목표 3위 추정값 조회(HTTP 200)를 검증했습니다. 개인 소재 ID는 문서·공개 화면의 기본값에 저장하지 않았습니다. 추정가는 실시간 낙찰가나 실제 평균 CPC가 아니며, 이 API는 입찰을 변경하지 않습니다. 조회 모드 추가로 자동입찰 기능이 활성화되는 것은 아닙니다.
