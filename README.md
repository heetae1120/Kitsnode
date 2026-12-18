# KITSNODE

브랜드 성장을 돕는 크리에이티브 스튜디오 홈과, 셀러를 위한 판매·광고 진단 도구를 함께 제공하는 Next.js 정적 사이트입니다.

- 사이트: **https://heetae1120.github.io/Kitsnode/**
- 키워드·상담 조회 서버(별도 배포): **https://kitsnode.vercel.app/api/keywords** — 소스는 [`keyword-api/`](keyword-api/README.md)
- 이전 버전 설명: [docs/readme-history.md](docs/readme-history.md)

## 광고주 어드민 개발 로드맵

> **상태: 0단계 조사 진행 중 / 화면 미리보기 제작 · 2026-12-18.** [광고주 어드민 미리보기](https://kits-advertiser-workspace.junho960809.chatgpt.site)는 Sites의 소유자 전용 시안입니다. 별도 Sites 프로젝트로 관리하며 이 저장소의 Next.js 서비스에 통합된 운영 화면이 아닙니다. 메뉴와 달력 탐색만 확인할 수 있으며 회원가입, 광고·주문 데이터 연동과 업무 저장은 구현되지 않았습니다. [통합 기획 오버뷰](docs/advertiser-admin/OVERVIEW.md)와 아래 체크리스트에서 단계별 실제 진행 상태를 관리합니다.

**진입 원칙:** 키츠노드 로그인 후 팝업 또는 직접 주소로 별도 어드민에 진입하고, 독립된 어드민 계정으로 다시 로그인합니다. 자동입찰 데이터는 파일을 페이지에 올리는 방식이 아니라 회사·계정 권한을 확인한 서버가 Supabase에서 조회해 전달합니다.

### 0. 데이터·외부 연동 검증

- [x] 기존 저장소의 광고 성과 조회 후보와 데이터 연결 구조를 조사하고, 권한을 검증하는 서버 경유 조회 방식을 정리한다.
- [x] Sites에서 데이터 미연결 상태의 화면 시안을 제작하고 키츠노드의 네이비·하늘색 및 Pretendard 디자인에 맞춰 개선한다. (운영 기능 구현 완료를 의미하지 않음)
- [x] 현재 연결 가능한 `kits` 프로젝트의 계정 연결·일별·시간별 전환 매출을 읽기 전용으로 점검하고 결과와 한계를 기록한다. [조사 결과](docs/advertiser-admin/OVERVIEW.md#0단계-조사와-화면-시안)
- [ ] 실제 운영 Supabase 권한·스키마와 자동입찰 수집 전체 흐름을 확인하고 회사별 격리를 검증한다.

- [ ] 기존 자동입찰의 계정·성과·입찰 이력 및 키워드 단위 저장 범위와 수집 주기를 확인한다.
- [x] Chrome에서 원본 프로젝트 `uuzkmitudexhttyxcfws`의 연결 ID 누락과 시간대 전환 매출 저장 현황을 읽기 전용으로 확인한다. [원본 조사 결과](docs/advertiser-admin/OVERVIEW.md#0단계-조사와-화면-시안)
- [x] 서버의 자동입찰 프로그램에서 전환 필드 읽기와 연결 ID 저장 코드를 읽기 전용으로 확인한다.
- [ ] 구매 전환이 확인된 동일 광고·날짜의 네이버 API 원본 응답 및 과거 생성 이력을 대조해 시간대 구매 전환 매출·연결 ID 누락의 원인과 귀속·보관 기준을 확정한다.
- [ ] 광고주별 기존 `connections`의 소유·위임·만료와 기존 onboarding의 재사용 범위를 검증한다.
- [ ] 스마트스토어 다중 판매자 서비스 등록 유형·판매자 승인·주문 및 클레임 API의 조건을 확인한다.
- [ ] 키워드 데이터의 광고 관리 목적과 시장 조사 목적을 분리하고, 각 출처의 현재 허가·표시·보관 조건을 확인한다.
- [ ] 광고·재고·사용자·주문 데이터의 백업, 복구, 환경 분리 및 운영 책임을 결정한다.

### 1. 어드민 계정·광고주 회사

- [x] 독립 인증, 회사·직원·광고 계정 연결과 읽기 권한의 [설계 초안](docs/advertiser-admin/permissions-design.md) 및 [검토용 SQL](docs/advertiser-admin/permissions-schema-review.sql)을 작성하고 임시 로컬 DB에서 기본 격리를 검증한다. 운영 DB 적용과 가입·초대 기능은 별도 작업이다.

- [ ] 어드민을 별도 웹 페이지로 구성하고, 키츠노드 로그인 사용자에게 진입 팝업·이동 버튼과 어드민 직접 주소를 제공한다.
- [ ] 키츠노드와 완전히 분리된 어드민 인증 저장소·가입·로그인·세션을 구성한다. 키츠노드 로그인만으로 어드민에 자동 로그인하거나 광고 데이터를 연결하지 않는다.
- [ ] 광고주 회사·관리자·직원 초대·역할·권한, 초대 만료·취소와 관리자 교체를 구현한다.
- [ ] 관리자 가입 시 Customer ID로 기존 광고 계정 후보를 찾고, 회사·소유·위임 확인 후 연결한다. 직원은 관리자의 초대로 소속된다.
- [ ] 고객사별 광고 계정·스토어·직원 연결과 권한 변경 이력을 관리한다.
- [ ] 두 회사 간 데이터, 파일, API, AI 접근 차단과 퇴사자의 접근 회수를 검증한다.

### 2. 상품·원가·재고

- [ ] 회사별 상품·옵션·SKU·원가와 권한 모델을 설계한다.
- [ ] 고정 엑셀 양식·직접 등록, 필수값·중복 검사, 미리보기, 적용 결과·이력을 구현한다.
- [ ] 실제 재고·예약 수량·판매 가능 재고와 입출고 원장을 구성하고 초기 기준 시각을 관리한다.
- [ ] 기존 재고 테이블의 재사용 여부와 파일 중복 적용·동시 변경·복구를 검증한다.

### 3. 스마트스토어 주문과 재고

- [ ] 판매자별 명시적 승인 및 연결·해지, 상품·옵션과 내부 SKU 매핑을 구현한다.
- [ ] 주문·부분 취소·반품·교환 상태 수집과 재고 예약·출고·검수 후 복구 정책을 확정한다.
- [ ] 중복·지연·순서 뒤바뀜·누락 재수집을 처리하고 상품 미연결 및 오류를 검토 대기로 분리한다.
- [ ] 초기 단방향 주문 → 어드민 재고 반영과 역전송 여부를 결정하고 실판매자 승인 환경에서 검증한다.

### 4. 광고·캘린더·키워드

- [ ] 회사별 광고 성과·입찰·확인 가능한 상태 이력과 갱신·지연·데이터 없음 상태를 표시한다.
- [ ] 개인 일정은 본인만, 회사 공유 일정은 회사 구성원에게 노출하고 수정·엑셀 권한을 분리한다.
- [ ] 날짜별 광고와 시간대별 성과를 제공하고, 광고비·구매 전환 매출이 동일 기준으로 검증된 경우에만 ROAS를 계산한다.
- [ ] 광고 관리 목적에 허용된 키워드 탐색·관련어·PC/모바일 지표와 관심어 보관함을 제공한다.
- [ ] 허가된 검색 추이의 상대 지수와 절대 검색 횟수·자사 광고 성과를 출처·기간·갱신 시각으로 구분한다.
- [ ] 광고주별 키워드와 기존 광고 성과 연결을 검증하고 권한에 따른 메모·공유·업무 등록을 구현한다.
- [ ] 쇼핑 카테고리·급상승 이슈는 출처·재사용 허가·비용·갱신 주기를 확인한 뒤 제공한다.

### 5. 보고서·업무·확장

- [x] 어드민 공통 계산 모듈에서 ROAS·기간 전체 비용 대비 ROI·기초/기말 평균 재고원가 기준 회전율과 결측·분모 0 처리를 구현한다. [계산 정의](docs/advertiser-admin/OVERVIEW.md#어드민-공통-지표-계산-모듈)
- [ ] 판매 매출·광고 전환 매출을 분리하고 비용·반품·원가·귀속 및 범위 검증 계약을 확정해 위 모듈을 실제 어드민 데이터와 화면에 연결한다.
- [ ] 보고서와 담당자·기한·상태가 있는 업무 및 회사 공유 일정을 구현한다.
- [ ] 사용자 승인과 권한에 맞춰 뉴스·메일·발신자 알림·선택 번역을 연동한다.
- [ ] API·MCP·CRM·SNS 연결 상태와 권한·동기화·오류를 공통 관리하고 각 서비스별 지원 범위를 검증한다.
- [ ] 리뷰 모니터링은 공식적으로 이용 가능한 데이터 경로와 조건이 확인될 때만 자동화 범위를 확정한다.
- [ ] 운영사 화면에서 가입·연결 승인, 수집 실패·지연, 재처리, 감사 이력과 백업 복구를 검증한다.

**키워드 사용 경계:** 네이버 검색광고팀의 [2026-12-08 답변](https://github.com/naver/searchad-apidoc/issues/1532)에 따르면 `/keywordstool`은 본인 또는 위임받은 계정의 광고 관리 용도로 사용하며, 판매 상품 선정·시장조사에 사용하지 않습니다. 시장 탐색과 상품·재고 의사결정에는 별도의 허가된 출처가 필요합니다. 검색 추이 상대 지수를 절대 검색량으로 환산하지 않습니다.


## 페이지 구성

### 공개 페이지

| 경로 | 내용 | 주요 파일 |
|---|---|---|
| `/` | 크리에이티브 스튜디오 홈 (배경 순환, 성장 기록, 업무 소개, 진단 선택) | `src/components/agency/agency-home.tsx`, `service-gallery.tsx`, `agency.css` |
| `/tools/` | 상품 진단 (`?view=ad-check`로 광고 점검 화면) | `src/components/marketing-planner.tsx` |
| `/tools/start/` | 첫 판매 진단 소개 → `/tools/starter/`로 이동 | `src/app/tools/start/page.tsx` |
| `/tools/starter/` | STARTER 수익 구조 진단 | `marketing-planner.tsx` (`mode="starter"`) |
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

## STARTER 수익 구조 진단

`/tools/starter/`에서 **판매 조건 → 추가 비용 → 예상 수익 확인 → 결과 보기 → 종합 진단서**로 진행합니다. 두 입력 화면 다음에 수익 요약과 진단서가 이어집니다. 재고·재발주 일정, 광고 시뮬레이션, 상세 비용은 진단서 하단에서 선택해서 엽니다.

[계산 모듈](src/lib/starter-finance.ts)의 **KITS-STARTER-3.0**은 키츠노드 자체 평가 기준입니다. 상품명, 총예산, 판매가, 상품 원가, 초도 수량, 배송·물류비, 포장비, 수수료율, 예상 반품률, 반품 처리비, 제작비, 인증비를 사용합니다. 실제 비용이 없으면 0을 입력합니다. 추가 비용 화면에서 **참고값 넣기**를 누르면 빈칸에만 포장비 1,000원, 배송·물류비 3,000원, 수수료 7%, 반품률 5%, 건당 처리비 5,000원, 제작비와 인증비 각 0원이 들어갑니다. 이 값은 계산용 예시이며 수정할 수 있습니다. 직접 입력한 값과 0원은 유지합니다. 참고값이 남아 있으면 진단서와 PDF에 표시합니다. 반품률이 0%이면 처리비를 묻지 않습니다. 판매가와 초도 수량은 양수이고 수량은 정수입니다. 수수료율과 반품률은 0~100%입니다.

### 계산과 등급

- 개당 변동비 = 원가 + 판매가 × 수수료율 + 배송·물류비 + 포장비 + 반품률 × 건당 처리비. 백분율은 100으로 나눠 사용합니다.
- 개당 공헌이익 = 판매가 − 개당 변동비. [결과 화면](src/components/starter-finance-view.tsx)은 ‘한 개를 판매하면 얼마가 남을까요?’로 설명합니다. 초기 고정비는 제작비와 인증비의 합입니다.
- 전량 판매 이익 = 개당 공헌이익 × 초도 수량 − 초기 고정비. 이를 초도 수량으로 나누면 고정비 배분 후 개당 이익, 총매출로 나누면 최종 이익률입니다. 광고비와 입력하지 않은 세금 등은 제외합니다. 손실의 부호를 보존합니다.
- 손익분기 수량 = 올림(초기 고정비 ÷ 개당 공헌이익). [marketingBreakEvenUnits(input, 0)](src/lib/marketing-plan.ts)으로 자동 광고비를 제외합니다. 개당 공헌이익이 양수이고 고정비가 0이면 0개입니다. 개당 공헌이익이 0 이하이면 도달 불가로 처리합니다. 처음 이익이 양수인 수량은 내림(초기 고정비 ÷ 개당 공헌이익) + 1개입니다. 미판매 재고와 정산 시차 때문에 현금 회수 시점은 별개입니다.
- 초기 필수 지출 = 원가 × 초도 수량 + 초기 고정비. 잔여 운영자금 = 총예산 − 초기 필수 지출. 부족 시 최대 매입량은 0과 내림((총예산 − 초기 고정비) ÷ 원가) 중 큰 값입니다. 원가가 0원이면 고정비 부족 시 0개, 고정비 충당 시 금액에 따른 수량 제한이 없습니다. 잔여 자금은 반품·정산 지연·재발주 예비비입니다.

| 항목 | 배점 | 평가 비율 | 비율 기준점(%) | 대응 원점수 |
|---|---|---|---|---|
| 상품 수익성 | 40 | 개당 공헌이익 ÷ 판매가 | 0, 10, 20, 30, 40, 100 | 0, 40, 60, 75, 90, 100 |
| 손익분기 안정성 | 30 | 손익분기 수량 ÷ 초도 수량 | 0, 20, 40, 60, 80, 100 | 100, 90, 75, 60, 40, 0 |
| 초기 자금 안정성 | 30 | 잔여 운영자금 ÷ 총예산 | 0, 10, 20, 30, 40, 100 | 0, 40, 60, 75, 90, 100 |

각 구간에서 두 기준점 사이를 직선으로 보간합니다. 평가 비율은 점수 계산 시 0~100%로 한정합니다. 손익분기에 도달할 수 없으면 해당 항목은 0점입니다. 예산이 0원이면 비율을 계산하지 않고 자금 항목을 0점으로 둡니다. 예산 초과 시에도 자금 항목은 0점입니다.

항목 등급은 반올림 전 원점수 기준입니다. **종합점수 = 반올림(상품 수익성 × 0.4 + 손익분기 안정성 × 0.3 + 초기 자금 안정성 × 0.3)** 입니다. S는 90점 이상, A는 75점 이상, B는 60점 이상, C는 40점 이상이며 나머지는 D입니다. 전량 판매 이익이 0원 이하이면 D, 예산 초과 시 최고 C입니다. 중복 시 D를 우선하고 계산점수와 원등급, 위험 사유를 함께 표시합니다. 이 점수로 판매 성공 확률이나 시장 수요를 예측하지 않습니다.

### 시나리오·저장·기존 진단서

- 판매 비율 25·50·75·100%와 슬라이더는 비교 가정입니다. 판매 수량은 내림(초도 수량 × 판매 비율)으로 잡습니다. 누적 손익은 판매 수량 × 개당 공헌이익 − 초기 고정비이고 미판매 재고의 수량과 매입원가는 별도 표시합니다.
- 판매가를 바꾸면 수수료, 이익, 점수, 제안이 함께 바뀝니다. 다음 전량 판매 이익률 목표(10·20·30·40%)에 필요한 최소 판매가는 수수료 외 개당 비용과 배분 고정비의 합을 (1 − 수수료율 − 목표 이익률)로 나눠 원 단위로 올립니다. 실제 판매 가능성은 별도 확인해야 합니다. 자금 부족과 손실을 우선 점검하고, 수량·원가·고정비·수수료 등 개별 변경 효과를 비교해 최대 세 가지를 제시합니다.
- 광고비·클릭당 비용·전환율·ROAS는 비교용 가정에만 사용합니다. 신규 진단은 키워드·시장 조회 API를 호출하지 않으며 가상 경쟁사 자료를 넣지 않습니다. 페이지 로드 후 오프라인에서도 계산됩니다. 회원 저장과 상담 접수에는 연결이 필요하며 PDF는 사이트의 글꼴 파일을 불러옵니다.
- [저장 자료](src/lib/starter-document.ts)의 `starter.finance`와 [PDF](src/lib/diagnosis-pdf.ts)는 같은 계산 결과를 사용합니다. 계정당 STARTER·PLAYER 합계 3건 한도를 유지합니다. KITS-OP-1.0(`starter.opportunity`)과 KITS-MARKET-2.0(`starter.entry`)은 [기존 진단서 보기](src/components/starter-report.tsx)에서 저장된 결과로 열립니다. 명시적으로 다시 진단하면 새 모델을 적용합니다.
- [기존 시장 평가](src/lib/starter-entry.ts), [기존 상품 기회 평가](src/lib/starter-opportunity.ts), [운영자 자료 등록·승인](keyword-api/README.md#starter-시장-자료)과 [표본 검증](keyword-api/src/market-evidence.mjs)을 보존했습니다. 경쟁사 분석 재개 여부는 [공급처·이용 조건 조사](docs/starter-market-data-feasibility.md)를 참고하세요.

[산식·호환성 테스트](tests/starter-finance.test.ts)는 `npm test`에 포함됩니다. 추가 브라우저 검증은 로컬 빌드의 `out/`을 127.0.0.1에서 제공한 뒤 `KITS_STARTER_TEST_URL`에 해당 주소를, `KITS_PLAYWRIGHT_PATH`에 playwright-core 모듈 경로를, 필요하면 `KITS_CHROME_PATH`에 Chromium 경로를 지정하고 `node --test tests/starter-entry-browser.test.mjs tests/starter-library-browser.test.mjs`로 실행합니다. 두 번째 테스트는 실제 계정 대신 메모리에만 저장하는 회원 클라이언트로 저장·재열람·한도 동작을 확인합니다.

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
