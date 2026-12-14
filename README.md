# KITSNODE

브랜드 성장을 돕는 크리에이티브 스튜디오 홈과, 셀러를 위한 판매·광고 진단 도구를 함께 제공하는 Next.js 정적 사이트입니다.

- 사이트: **https://heetae1120.github.io/Kitsnode/**
- 키워드·상담 조회 서버(별도 배포): **https://kitsnode.vercel.app/api/keywords** — 소스는 [`keyword-api/`](keyword-api/README.md)
- 이전 버전 설명: [docs/readme-history.md](docs/readme-history.md)

## 페이지 구성

### 공개 페이지

| 경로 | 내용 | 주요 파일 |
|---|---|---|
| `/` | 크리에이티브 스튜디오 홈 (GSAP 스크롤 장면) | `src/components/agency/`, `src/data/agency-content.ts` |
| `/tools/` | 상품 진단 (`?view=ad-check`로 광고 점검 화면) | `src/components/marketing-planner.tsx` |
| `/tools/start/` | 첫 판매 진단 소개 → `/tools/starter/`로 이동 | `src/app/tools/start/page.tsx` |
| `/tools/starter/` | STARTER 수익성·시장 진입 진단 | `marketing-planner.tsx` (`mode="starter"`) |
| `/tools/player/` | PLAYER 사업 성장 진단 (사업 이해 25문항 → 성장 목표·매출 단계 → 사업 현황 → 수익성·성장 격차·검색 수요·광고 효율 → 90일 실행 계획 → 종합 진단서) | `src/components/player/`, 계산은 `src/lib/player/` |
| `/tools/style/` | BUSINESS STYLE 나의 사업 스타일 찾기 (운영 스타일 설문 20문항, 선택 서비스) | `src/components/style/`, `src/lib/business-style.ts` |
| `/tools/keywords/` | 네이버 키워드 검색량 도구 | `src/lib/naver-keywords.ts` |
| `/tools/market/` | 사업 진단 입력 | `src/components/business-intake.tsx` |
| `/tools/about/` | 소개와 설문(`#survey`) | `src/components/about-gallery-hero.tsx` |
| `/tools/survey/` | `/tools/about/#survey`로 이동 | |
| `/privacy/2026-11-23/`, `/terms/2026-11-23/` | 현재 개인정보 처리방침·이용약관 | |
| `/privacy/`, `/terms/`, 이전 날짜 경로 | 이전 버전 보존용 | |

### 회원·광고 영역 (`/store/`)

- `/store/login/`, `/store/signup/`, `/store/username-setup/`: 회원 로그인·가입·아이디 설정 (Supabase)
- `/store/ads/manual-request/`: 광고계정 연결 확인 요청
- 환경변수를 `true`로 지정했을 때만 보이는 페이지입니다. 지정하지 않으면 운영 종료 안내(`RetiredTool`)를 표시합니다.

| 경로 | 환경변수 |
|---|---|
| `/store/ads/` | `NEXT_PUBLIC_AD_ANALYSIS_PAGE_ENABLED` |
| `/store/ads/connect/` | `NEXT_PUBLIC_AD_CONNECTION_PAGE_ENABLED` |
| `/store/ads/diagnostic/` | `NEXT_PUBLIC_AD_DIAGNOSTIC_PAGE_ENABLED` |
| `/store/ads/review/` | `NEXT_PUBLIC_AD_REVIEW_PAGE_ENABLED` |
| `/store/ads/simulation/` | `NEXT_PUBLIC_SHOPPING_PILOT_SIMULATION_PAGE_ENABLED` |
| `/store/ads/weight-diagnostic/` | `NEXT_PUBLIC_WEIGHT_DIAGNOSTIC_ENABLED` |
| `/store/ads/autobid/` | `NEXT_PUBLIC_AUTOBID_ADMIN_MOCK_ENABLED` |

### 운영 종료 경로

`/tools/bidding/`, `/tools/rankings/`, `/tools/seo/`, `/tools/traffic/`, `/tools/negative-search/`, `/store/`, `/store/sales/`, `/store/ads/example/`는 기존 링크 호환을 위해 남겨 둔 운영 종료 안내 페이지이며 검색엔진 색인에서 제외됩니다.

### 관리자

- `/tools/admin/`: 접수된 상담·설문 목록 확인 (로그인 필요)

## STARTER 종합 상품 진단

판매 조건 → 추가 비용 → 진단 결과 순서입니다. 결과는 **예상 수익 확인**과 **종합 상품 진단** 두 화면입니다. 전량 판매 이익을 확인하고 ‘종합 결과 보기’를 선택하면 기간 입력 없이 시장 조회를 시작합니다. 재고·재발주 일정, 목표 기간별 판매 계획, 광고비 상세 시뮬레이션, 추가 비용은 하단에서 펼쳐 봅니다. 목표 기간은 직접 지정하기 전까지 미설정입니다.

- [결과 화면과 상태 관리](src/components/starter-opportunity-flow.tsx)와 [화면·보관함 공통 보고서](src/components/starter-opportunity-view.tsx)는 STARTER 분기에서 사용합니다. 기존 Signal Wave와 브랜드 색, Pretendard Variable을 사용하고 도표는 계산 결과로 그립니다.
- [수익과 점수](src/lib/starter-opportunity.ts)는 기존 `salesFundedMarketingPlan`과 `budgetOutcome`을 사용합니다. 개당 이익은 전량 판매 이익을 재고 수로 나눈 값으로 제작비·인증비를 포함합니다. 광고 비교 기본값은 키츠노드 가정인 클릭당 1,000원, 구매 전환율 3%, 주문당 1개입니다. 광고 의존 시의 위험을 보기 위해 처음에는 전량을 광고로 판다고 가정합니다. 사용자가 광고 판매 비중 또는 총광고비를 바꿀 수 있습니다.
- 주문당 광고비는 CPC ÷ 전환율(소수), 광고 판매 개당 이익은 개당 이익 − 주문당 광고비 ÷ 주문당 수량입니다. 손익분기 CPC는 개당 이익 × 주문당 수량 × 전환율, 손익분기 전환율은 CPC ÷ (개당 이익 × 주문당 수량)입니다. 광고 전 개당 이익이 0 이하이면 손익분기 광고 지표는 산출하지 않습니다. 총이익에서는 선택한 광고비만 한 번 뺍니다. 광고 가용액은 초기 예산에서 초도 매입비와 고정비를 먼저 뺀 금액으로, 판매 시 발생하는 변동비와 별도 운영자금은 따로 고려합니다.
- [스냅샷](src/lib/starter-document.ts)은 기존 `starter.logic=1`에 선택 필드 `opportunity`를 추가합니다. 평가 버전, 입력 및 가정, 점수와 미평가(null), 조회 상태·출처·시점, 표본 통계와 결론을 기록합니다. 목록과 PDF는 저장 시점의 수치를 쓰며 이전 진단서는 새 항목을 미분석으로 표시합니다. STARTER·PLAYER 합계 3개, 기존 Supabase 인증과 압축 한도를 사용합니다. 중간 저장은 기기에 화면, 키워드, 광고 조건, 일정 입력을 보관하며 이어서 열면 시장 자료를 다시 조회합니다.

### 잠정 평가 기준 KITS-OP-1.0

점수는 키츠노드의 자체 비교 기준입니다. 판매 성공 확률이나 네이버 공식 평가와는 별개입니다.

| 항목 | 배점 | 산식 |
|---|---:|---|
| 수익성 | 40 | 광고 전 이익률 30%까지 최대 25점, 광고 판매 개당 이익률 15%까지 최대 15점을 각각 비례 배점합니다. 음수는 해당 부분 0점이며 합계는 반올림합니다. |
| 시장 수요 | 15 | 대표어 30일 검색량 1만 회까지 비례 5점과 관련 키워드 대비 상대 순위 10점을 합합니다. |
| 시장 경쟁력 | 25 | 상품당 검색량이 같은 카테고리의 관련어보다 높을수록 상대 순위에 따라 25점까지 줍니다. 전체 상품 수 0 또는 미확인은 보류합니다. |
| 가격 경쟁력 | 20 | 동급 광고 상품 3개 이상에서 표시가 중앙값과 일치하면 20점입니다. 가격 차이의 절댓값이 중앙값의 50%에 이를 때까지 선형으로 감점합니다. |

상대 순위는 비교어 중 더 낮은 값의 수에 동률 수의 절반을 더해 비교어 수로 나눈 값입니다. 검색량 0은 순위 점수가 0입니다. 비교어 3개 미만, 범위 양끝의 점수가 다른 경우는 해당 항목을 보류합니다. 확인한 항목의 배점만 합산해 보여 주며 모두 평가한 경우에만 총점이 생깁니다. 광고 전 이익이 0 이하이면 수익 구조 개선을 우선합니다. 광고 판매 개당 이익 또는 광고 후 총이익이 0 이하이거나 자금이 부족하면 조건 개선을 안내합니다. 그 외에는 자료가 부족하면 추가 확인, 전 항목 확인 시 70점부터 판매 검토 가능으로 표시합니다.

### 네이버 자료 및 확인 범위

[시장 조회](src/lib/starter-market.ts)는 상품명에서 추출한 대표어와 관련어만 전송합니다. 네이버 검색광고 키워드 도구의 최근 30일 PC·모바일 검색량에서 대표어 일치 항목만 사용합니다. `<10`은 0~9회로 유지합니다. 수요 비교에는 대표어를 포함한 상위 관련어 3개를 사용합니다. 쇼핑 표본에서 공통 카테고리를 확인할 수 있으면 그 집단을 우선합니다. 관련어 검색량을 고객 수로 합산하지 않습니다.

- 일반 상품 수는 네이버 쇼핑 검색의 `total`이며 중복과 무관 상품을 포함할 수 있습니다. 상품당 검색량은 대표어 검색 횟수 ÷ 전체 검색 상품 수입니다. 상위 10개 이내 표본의 고유 상품 3개 이상에서 과반을 차지하는 카테고리가 같을 때만 상대 공급 밀도를 비교합니다. 연관 쇼핑 조회 실패 시 대표어 표본은 유지합니다.
- 상품은 상품 ID, 링크, 정규화한 제목 순으로 식별합니다. 브랜드는 `brand`만 사용하며 유니코드 NFKC, 소문자, 띄어쓰기·기호 제거로 중복을 줄입니다. 확인율은 고유 상품 중 브랜드가 확인된 비율, 집중도는 브랜드가 확인된 노출 중 1위의 비중입니다. 브랜드당 검색량은 대표어 검색량 ÷ 표본의 고유 브랜드 수입니다. 고유 상품 5개·확인율 60% 미만 등 자료 부족 시 판단을 보류합니다. 집중도 50% 이상이면 반복 노출을 우선 점검하고, 그 외 수요 10점 이상·관측 브랜드 3개 이하면 차별화 기회를 살핍니다. 이 지표는 총점에 들어가지 않습니다.
- 일반 쇼핑 검색과 입찰가 추정 API에서 실제 광고 1~2페이지 목록을 확인할 수 없습니다. 기존 브라우저 조회도 최대 3건만 다룹니다. [관리자 검수 어댑터](src/lib/starter-ad-prices.ts)의 `verifiedObservations`에 허용된 자료를 `AdObservation` 형식으로 등록하고 사이트를 다시 빌드합니다. 한 묶음은 동일 대표어·대상 상품·기기·시각의 쇼핑검색광고 1~2페이지입니다. 광고 표기, 실제 표시가, 상품 ID·링크, 페이지·위치, 브랜드와 동급 여부를 검수합니다. 렌탈·구성·용량·액세서리 등은 별도 분류합니다. 최근 30일 내 최신 유효 묶음에서 동급 상품 ID별 첫 가격만 집계합니다. 등록 자료가 없으면 일반 쇼핑 검색가를 참고용으로만 표시합니다.
- 2026-12-14 운영 조회에서 검색량은 정상 응답, 쇼핑은 `503 SHOPPING_NOT_CONFIGURED`였습니다. [조회 서버 안내](keyword-api/README.md)에 따라 쇼핑 권한과 서버 설정이 필요합니다. 조회 실패를 점수 0으로 바꾸지 않습니다.

## PLAYER 사업 성장 진단

- **흐름**: 인트로 → 1단계 사업 이해(안내 → 5개 영역 → 요약) → 성장 목표·매출 단계 → 사업 현황 → 성장 분석(수익성, 성장 격차, 네이버 검색 수요, 광고 효율) → 90일 실행 계획(선택) → 종합 진단서(5개 섹션) → 선택형 상담.
- **1단계 사업 이해**: `src/lib/player/discovery.ts` (`player-discovery-2026-12-v1`), 화면은 `src/components/player/player-discovery.tsx`.
  - 「기업 운영 진단지 작성2」 31~35쪽 '킷츠노드 기업 컨설팅 사전 설문' 23문항 + 후속 2문항(Q3-1 희망 고객, Q4-1 희망 판매 경로) = 기본 25문항. 현재 사업·기획·전략·마케팅·브랜딩·해결 과제 5개 영역을 영역당 한 화면으로 묻습니다.
  - 단일·복수 선택, 직접 입력, 5단계 응답, 조건부 질문(Q14는 Q13에 따라 선택지가 바뀜, 기타·대표 문구 입력)을 섞었고 점수화하지 않습니다. 숨겨진 답(조건이 바뀐 Q14, 다른 선택지를 고른 뒤의 기타 내용)은 저장하지 않습니다.
  - 현재 고객/희망 고객(`customerNow`/`customerWant`), 현재 판매 경로/희망 판매 경로(`channelNow`/`channelWant`)는 따로 저장하고, 요약에서 '현재 → 희망'으로 나란히 보여 줍니다. 차이를 문제로 판단하지 않습니다.
  - 진단서 스냅샷의 `discovery` 필드에 저장됩니다. 운영 스타일 응답(`answers`)과 섞이지 않으며, 2~5단계의 계산은 사업 이해 응답을 쓰지 않습니다. 종합 진단서·PDF의 02 섹션은 사업 이해 요약을 보여 줍니다.
- **운영 스타일 설문(BUSINESS STYLE)**: `/tools/style/` 독립 서비스로 옮겼습니다. PLAYER 이용에 필요하지 않습니다. 운영 스타일 응답이 없는 PLAYER 진단은 50:50 같은 대체 값을 만들지 않고, 성향 근거 없는 교차 분석·참고 전략으로 진행합니다.
- **설문**: `src/lib/player/survey.ts` (`player-survey-2026-12-v2`). 문항은 「기업 운영 진단지」 6~7쪽 20문항을 데이터로 옮긴 것입니다. BUSINESS STYLE이 그대로 사용합니다.
  - 기획·전략(계획↔실험), 마케팅(신규↔기존), 조직 운영(기준↔자율), 브랜딩(일관↔맞춤) 영역마다 5문항입니다.
  - 응답은 A·B 사이 5단계(4/3/2/1/0점)와 '해당 경험이 없어요'(계산 제외)입니다.
  - 영역별 A% = 점수 합 ÷ (유효 응답 수 × 4) × 100, B% = 100 − A%입니다. 유효 응답이 3개 미만이면 결과 대신 '응답이 더 필요합니다'를 표시합니다. 45~55%는 균형형으로 봅니다.
  - 이전 설문(`survey-v1.ts`)은 예전 진단서를 보여 줄 때만 씁니다. 이전 응답을 새 문항으로 바꾸지 않고, 운영 스타일 비교는 같은 설문 버전끼리만 합니다.
- **매출 단계별 전략**: `src/lib/player/strategies.ts`. 연매출 1억/10억/100억 원대 × 4개 영역 × A/B 24개 조합과 균형형 문구입니다. 기획 자료 3~4쪽과 가까운 문구는 출처를 표시했고, 나머지는 새로 쓴 **초안**(`STRATEGY_STATUS='draft'`)이라 기획 확정이 필요합니다.
- **계산**: `src/lib/player/analysis.ts` (순수 함수, `PLAYER_LOGIC_VERSION`).
  - 모르는 값은 `null`(미확인)로 두고 0으로 계산하지 않습니다.
  - 일부 비용이 미확인이면 '입력 비용 기준'으로 표시합니다.
- **교차 분석**: `src/lib/player/insights.ts` (`player-rules-2026-12-v2`). 실제 수치나 사용자가 답한 운영 현황으로 확인된 점검 사항만 만들고, 근거를 실제 데이터·설문 기반 해석·가정 기반 계산·추가 확인으로 나눠 보여 줍니다. 우선 점검 사항은 최대 3개이며 빈자리를 채우지 않습니다.
  - 사업 현황의 '운영 현황 추가 확인' 4문항(신규 고객 매출, 고객 확보 비용, 승인 지연, 채널별 메시지)은 기획 자료의 예시를 판단하기 위해 새로 만든 선택 문항입니다.
- **90일 실행 계획**: `src/lib/player/plan.ts`. 선택 사항입니다. 현재값은 진단에서 계산된 값만 미리 채우고 목표값은 사용자가 정합니다. DAY 01–14 / 15–30 / 31–90 구간은 제안 구성입니다.
- **시장 수요**: STARTER와 같은 키워드 서버와 키워드 선택 로직을 씁니다. 조회에 실패하면 '미확인'으로 기록하고 예시 데이터로 대체하지 않습니다.
- **저장**: STARTER와 같은 '내 진단서'(Supabase `user_metadata`, 최대 3개 공유)에 `player` 스냅샷으로 저장합니다.
  - 목록에서 전체/STARTER/PLAYER 필터, 보기, PDF, 다시 진단하기를 쓸 수 있습니다.
  - 같은 사업명의 이전 PLAYER 진단서가 있으면 지표를 비교합니다.
  - 새 항목(설문 기간, 매출 단계, 운영 현황, 실행 계획, 운영 스타일)은 선택 필드라 예전 진단서도 그대로 열리며, 예전 진단서는 이전 버전 설문으로 표시합니다.
- **상담**: 진단 요약을 함께 보내는 데 동의한 경우에만 운영 스타일 요약과 실행 계획 요약을 상담 요청에 포함합니다.
- **인트로 필름**: [docs/higgsfield-player-film.md](docs/higgsfield-player-film.md). 영상 파일이 없으면 실사 사진을 대신 보여 줍니다.

## BUSINESS STYLE (나의 사업 스타일 찾기)

- 진단 선택 화면(`/tools/`)의 STARTER·PLAYER 카드 아래 가로형 메뉴로 들어갑니다. 경로는 `/tools/style/`입니다.
- 예전 PLAYER 1단계였던 운영 스타일 설문 20문항, 5단계 원형 응답, '해당 경험이 없어요', 운영 기간 선택, 영역별 퍼센트 계산과 결과 그래프를 그대로 재사용합니다(`SurveyIntro`·`SurveyFlow`·`StyleBars`). PLAYER 5단계 진행 표시는 보이지 않습니다.
- 결과 저장: 로그인 회원의 계정 메타데이터 `kitsnode_business_styles`에 최대 3개까지 저장합니다. STARTER·PLAYER 진단서(`kitsnode_diagnoses`, 최대 3개)와 별도이며 그 자리를 차지하지 않습니다. 저장한 결과는 결과 화면과 계정 페이지의 '내 진단서'에서 보고 삭제할 수 있습니다.
- 운영 스타일 설문 도중에 멈춘 예전 PLAYER 임시저장은 열 때 그 응답을 BUSINESS STYLE 임시저장으로 옮기고(이미 진행 중인 것이 있으면 덮어쓰지 않음), PLAYER는 사업 이해부터 이어집니다.

## 진단 중간 저장·이어하기

- STARTER(`/tools/starter/`), PLAYER(`/tools/player/`), BUSINESS STYLE(`/tools/style/`)은 서로 다른 키에 입력 중인 진단을 이 기기의 브라우저(localStorage)에 자동 저장합니다. 화면의 '중간 저장' 버튼으로 바로 저장할 수도 있습니다. 서버로는 전송하지 않습니다.
- 저장된 진행 내용이 있으면 진단을 열 때 '이어서 진단하기' 또는 '처음부터 새로 시작하기'를 고릅니다. 새로 시작하면 확인 후 진행 내용만 지우며 '내 진단서'는 바뀌지 않습니다.
- 30일이 지난 진행 내용은 열 때 자동으로 지웁니다. 로그인 복귀·다시 진단하기로 들어온 경우와 편집 미리보기에서는 묻지 않습니다.
- 코드: `src/lib/diagnosis-progress.ts`, `src/components/diagnosis-progress.tsx`.

## 상담·설문 접수

상담·설문 응답은 서버로 전송됩니다. 접수 주소는 `src/lib/consultation-api.ts`에서 정합니다.

- `NEXT_PUBLIC_CONSULTATION_API_URL`이 있으면 그 주소를 사용합니다.
- 없으면 키워드 서버 주소의 `consultations` 경로(기본 `https://kitsnode.vercel.app/api/consultations`)를 사용합니다.
- 편집 미리보기(`kits_editor`, `kits_preview`, `kits_live_editor` 쿼리)에서는 접수하지 않습니다.

설정 방법은 [docs/consultation-admin-setup.md](docs/consultation-admin-setup.md)를 참고하세요.

## 개발과 검증

Node.js 24 / npm 11 기준입니다. 저장소 루트에서 실행합니다. 처음 설정은 [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md)를 참고하세요.

```sh
npm ci
npm run dev
```

```sh
npm test
npm run typecheck
npm run build
npm start
```

- `test`: `tests/*.test.ts` 전체 실행
- `build`: `out/`에 정적 사이트 생성
- `start`: `out/`을 3000번 포트에서 제공
- `keywords:server`: 로컬에서 `keyword-api` 서버 실행 (`keyword-api/.env.local` 사용)

## 배포

- **사이트**: `.github/workflows/pages.yml`이 `main`에 push될 때 테스트·정적 빌드 후 GitHub Pages에 게시합니다. 다른 브랜치에 push해도 배포되지 않습니다. 빌드 시 `PAGES_BASE_PATH=/Kitsnode`가 자동 지정됩니다.
- **CI**: `.github/workflows/ci.yml`이 `main` push와 pull request에서 실행됩니다.
- **조회 서버**: `keyword-api/`를 Vercel에 별도로 배포합니다. 네이버 API 키 등 인증 정보는 그 서버의 비밀 환경변수에만 넣고, 클라이언트 코드나 채팅에 넣지 마세요.

## 관련 문서

- [네이버 API 기능 검토](docs/naver-api-capabilities.md)
- [스튜디오 홈](docs/creative-studio-home.md), [진단 스튜디오](docs/diagnosis-studio.md)
- [스토어 회원 영역](docs/store-member-area.md)
- [방문 분석](docs/analytics.md)
- [광고 진단 기준](AD_HEALTH.md)
- [키워드 조회 서버](keyword-api/README.md)

## 기술 스택

Next.js App Router(정적 export), TypeScript, Tailwind CSS 4, GSAP, Supabase, Lucide 아이콘. 폰트는 Pretendard Variable을 자체 호스팅합니다(라이선스 `public/licenses/Pretendard-OFL.txt`).
