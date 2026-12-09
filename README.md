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
| `/tools/starter/` | 첫 판매(Starter) 진단 | `marketing-planner.tsx` (`mode="starter"`) |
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
