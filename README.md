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
| `/tools/player/` | PLAYER 사업 성장 진단 (운영 방식 설문 20문항 → 성장 목표 → 사업 현황 → 수익성·성장 격차·검색 수요·광고 효율 → 종합 진단서) | `src/components/player/`, 계산은 `src/lib/player/` |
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

- **흐름**: 인트로 → 운영 방식 설문 20문항 → 성장 목표 → 사업 현황 → 성장 분석(수익성, 성장 격차, 네이버 검색 수요, 광고 효율) → 종합 진단서 → 선택형 상담.
- **설문**: `src/lib/player/survey.ts`.
  - 기획·전략 5문항은 기존 기획 문항(`source: 'original'`)입니다.
  - 상품·브랜딩, 마케팅·판매, 자금·운영 15문항은 확장 문항(`source: 'extension'`)입니다. 아직 기획 확정 전이므로 화면에 '확장 문항'으로 표시합니다.
  - 결과는 응답 개수를 문장으로만 정리합니다. 점수, 백분율, 유형은 만들지 않습니다.
- **계산**: `src/lib/player/analysis.ts` (순수 함수, `PLAYER_LOGIC_VERSION`).
  - 모르는 값은 `null`(미확인)로 두고 0으로 계산하지 않습니다.
  - 일부 비용이 미확인이면 '입력 비용 기준'으로 표시합니다.
- **교차 분석**: `src/lib/player/insights.ts`. 실제 수치에서 확인된 문제를 먼저 놓고, 근거가 된 설문 응답을 함께 보여 줍니다. 우선 점검 사항은 최대 3개입니다.
- **시장 수요**: STARTER와 같은 키워드 서버와 키워드 선택 로직을 씁니다. 조회에 실패하면 '미확인'으로 기록하고 예시 데이터로 대체하지 않습니다.
- **저장**: STARTER와 같은 '내 진단서'(Supabase `user_metadata`, 최대 3개 공유)에 `player` 스냅샷으로 저장합니다.
  - 목록에서 전체/STARTER/PLAYER 필터, 보기, PDF, 다시 진단하기를 쓸 수 있습니다.
  - 같은 사업명의 이전 PLAYER 진단서가 있으면 지표를 비교합니다.
- **인트로 필름**: [docs/higgsfield-player-film.md](docs/higgsfield-player-film.md). 영상 파일이 없으면 실사 사진을 대신 보여 줍니다.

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
