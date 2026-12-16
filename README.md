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

- `/tools/admin/`: 상담·설문 목록과 STARTER 시장 자료 검수 (관리자 로그인 필요)

## STARTER 시장 진입 진단

`/tools/starter/`에서 판매 조건과 추가 비용을 입력하면 **예상 수익 확인 → 결과 보기 → 시장 진입 진단서**로 진행합니다. 재고 일정과 광고 시뮬레이션은 선택 사항입니다. 기간·광고비 없이도 저장과 PDF 출력이 가능합니다.

**계산·화면 구현 완료 / 운영 데이터 미연결** (2026-12-16 로컬 검증 기준). 가습기 실자료는 최근 검색량, 동급 상품, 브랜드, 리뷰 이력, 광고 판매가, 비교어 모두 0건입니다. 사용 권한을 확인한 공급처나 운영자 검수본이 있어야 해당 항목을 평가합니다.

- 승인 자료가 없으면 시장 진입 판단을 보류하고 내 비용 기준 개당 이익, 수수료, 이익률, 전량 판매 이익을 표시합니다. 동급 광고 가격이 없을 때 손실을 피하는 최저 판매가와 가격을 바꾼 경우의 이익을 계산합니다. 전량 판매·광고비 제외 조건으로 반품과 고정비까지 반영하고 손익분기 판매가는 원 단위로 올립니다.
- **네이버 쇼핑에서 검색**은 클릭할 때 대표어로 새 창을 여는 링크입니다. 검색 결과를 자동 수집하거나 진단서에 가져오지 않습니다.
- **예시 보기 · 가상 데이터**에서 검수용 가습기 예시와 판매가 변경을 체험할 수 있습니다. 예시를 닫으면 본인 진단으로 돌아옵니다. 예시에는 저장·PDF 기능이 없으며 자료 조회 실패 시 예시를 사용하지 않습니다.
- **누적 리뷰 많은 순**은 동일 규격의 일반 검색 상품 최대 40개에서 브랜드별로 누적 리뷰가 가장 많은 상품 하나를 선정합니다. 동률은 첫 노출 순이며 최대 10개 브랜드를 표시합니다. 각 상품의 7일·30일 이력이 있을 때만 증감을 함께 보여 줍니다. 누적 리뷰 수로 브랜드 전체 판매량을 추정하지 않습니다. 최근 리뷰 평가는 기존의 첫 노출 상품 기준을 유지합니다.
- Supabase가 없는 환경에서는 [서버 운영자의 로컬 검수](keyword-api/README.md#서버-운영자의-로컬-검수)로 승인 요약을 만들 수 있습니다. 원본과 서버 환경 파일은 저장소에 넣지 않습니다.

- [관리자 등록·승인 절차](keyword-api/README.md#starter-시장-자료)에서 서버 권한과 저장소 설정을 확인하세요. 공개 화면은 `GET /api/starter-market` 한 경로만 사용합니다. 상품명 또는 수정한 대표어, 기기와 선택한 규격 식별자만 조회에 쓰며 예산·비용은 전송하지 않습니다.
- [표본 검증](keyword-api/src/market-evidence.mjs)은 승인 자료 한 건 안에서 고유 상품, 브랜드, 리뷰, 광고가와 비교군을 계산합니다. 같은 제품군·규격의 최신 유효 기록을 사용하며 이전 승인본을 쓸 때는 관측일을 표시합니다.
- [점수·판매 판단](src/lib/starter-entry.ts)은 [공통 기준](keyword-api/src/market-model.mjs)과 기존 `salesFundedMarketingPlan`을 사용합니다. 판매가를 바꾸면 수수료와 고정비 배분을 다시 계산합니다. 광고 시뮬레이션은 시장 평가에 관여하지 않습니다.
- [결과 화면](src/components/starter-entry-view.tsx)과 [PDF](src/lib/diagnosis-pdf.ts)는 `starter.entry`의 저장 시점 요약을 공유합니다. 계정당 기존 3건 한도를 유지합니다. `starter.opportunity`에 남은 KITS-OP-1.0 기록은 당시 값 그대로 열며 새 진단의 입력 자료로 변환하지 않습니다.

### KITS-MARKET-2.0 초기 가설

각 항목은 100점 만점에 비중 20%입니다. 같은 세부 카테고리·출처·기간·기기·정렬·관측 방식의 비교어가 지표당 20개 이상일 때 백분위 `100 × (낮은 값 수 + 동률 수 ÷ 2) ÷ 비교어 수`를 씁니다. 대상과 중복어는 제외합니다.

| 항목 | 산식과 유효 조건 |
|---|---|
| 시장 수요 | 최근 30일 검색량의 백분위. 검색 횟수는 관심 규모를 나타냅니다. |
| 상품 경쟁 여유 | 검색량 ÷ 전체 검색 결과 상품 수의 백분위. 검색량이 대상의 0.5~2배인 비교어만 사용합니다. |
| 브랜드 진입 여지 | 동급 일반 상품 상위 40개 중 브랜드 식별률 80% 이상. 유사 수요 비교군의 브랜드당 검색량 백분위와 식별 상품 내 상위 3개 브랜드 외의 비중을 절반씩 반영합니다. |
| 최근 리뷰 흐름 | 상위 10개 브랜드의 첫 노출 상품 중 7일 자료가 있는 8개 이상에서 일평균 중앙값을 구해 같은 방식으로 집계한 비교군과 비교합니다. 30일 자료는 참고용입니다. |
| 판매가 경쟁력 | 같은 세션의 네이버 쇼핑검색광고 1·2페이지 검수 완료 및 고유 동급 상품 3개 이상. 중앙값 이하는 100점, 초과율 1%당 2점씩 최저 0점까지 차감합니다. |

항목을 먼저 반올림하고 평균을 다시 반올림합니다. S 90점, A 75점, B 60점, C 40점 이상이며 40점 미만은 D입니다. 5항목을 모두 평가하면 종합 등급, 수요·상품·브랜드를 포함한 4항목이면 잠정 등급을 표시합니다. 나머지는 종합 보류입니다. 광고비 제외 개당 이익이 0원 이하이면 가격과 비용 조정을 우선합니다. 등급은 키츠노드의 자체 비교 기준이며 성공 확률을 나타내지 않습니다.

### 자료 취득 범위

2026-12-15에 확인한 [네이버 공지](https://developers.naver.com/notice/article/32530)에 따르면 쇼핑 검색 API는 기존 키를 포함해 2026-07-31 종료됐고 API HUB로 이관되지 않았습니다. [검색광고팀 안내](https://github.com/naver/searchad-apidoc/issues/1532)에 따라 STARTER 시장 조사에서 `/keywordstool`과 그 과거 조회값을 제외했습니다. [광고 목록 관련 답변](https://github.com/naver/searchad-apidoc/issues/948)과 [리뷰 관련 답변](https://github.com/commerce-api-naver/commerce-api/discussions/3564)도 확인했습니다. 추정 입찰가, 광고 경쟁 지수, 쇼핑 클릭 지수를 판매가·상품 경쟁도·절대 검색량으로 대체하지 않습니다.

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
- **시장 수요**: 기존 PLAYER 키워드 조회 경로를 사용합니다. 조회에 실패하면 '미확인'으로 기록하고 예시 데이터로 대체하지 않습니다.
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
