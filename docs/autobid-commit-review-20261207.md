# 자동입찰 미커밋 변경 검토 — 2026-12-07 한국 시간

## 확인 결과

- 브랜치: `codex/autobid-windows-admin-server-20261201`
- 검토 시작 시 기존 추적 파일 변경 101개. 스테이징된 파일은 없다.
- 신규 파일은 이번 화면 개선 외에 이전 기능 개발, 테스트, 운영 점검 자료가 함께 있다. 파일 단위 전체 추가로 커밋하면 관련 없는 기록까지 포함된다.
- `git diff --check`는 종료 코드 0이었다. 이 검사는 미추적 신규 파일이나 기능 정상 작동을 검증하는 검사가 아니다.
- 이번 요청은 커밋할 내용 파악이므로 커밋·푸시는 하지 않았다.

## 권장 커밋 구성

| 구분 | 포함할 내용 | 대표 파일·범위 |
|---|---|---|
| 저장 설정·예약 광고 기반 기능 | 저장 프로필, 그룹·캠페인 광고 제어, 교차 제외, 예약 실행·중지, 서버 경로와 데이터베이스 구조, 대응 테스트 | `desktop-admin/*-bridge.cjs`, `advertising-schedule-*.cjs`, `profile-operation-stop-*.cjs`, `keyword-api/src/autobid-*.mjs`, `supabase/migrations/20261204*.sql` |
| 순위 수집·운영 점검 | Chrome 순위 소스, 관측·실행 워커·등록 상품·보고서와 설치 도구, 대응 테스트 | `browser-extension/chrome-rank-source/`, `desktop-admin/chrome-rank-*.cjs`, `operations-supervisor*.cjs`, 관련 `keyword-api/src/`와 `scripts/` |
| 초보자용 화면 개선 | 상품 선택 → 입찰 조건 → 운영 시간 → 확인 후 시작, 간단한 설명, 목록·달력, 고급 항목 접기 | `desktop-admin/renderer/simple-autobid-settings.tsx`, `saved-advertising-profiles.tsx`, `operations-calendar.tsx`, `registered-products.tsx`, `connected-admin-desktop.tsx`, `connected-product-workspace.tsx`, 관련 CSS·부팅·빌드 연결 |
| 테스트·검증 기록 | 실제 화면과 일치하는 테스트, Windows 테스트 런타임 복사 대안, 설치·로그인·실제 설정 검증 기록 | `desktop-admin/test/connected-component-harness.tsx`, `test-runtime-file.cjs`, 관련 테스트와 `docs/autobid-*.md` |

같은 파일에 기반 기능과 화면 변경이 섞여 있으므로 실제 커밋 시에는 변경 부분별로 분리하고, 각 커밋의 import·패키징·서버·SQL 의존성을 함께 확인해야 한다. 표는 검토 범주이며, 제시한 전체 경로를 일괄 추가하라는 명령이 아니다.

## 기본 제외 대상

- `tmp/`: 점검 시 미추적 19,566개. 임시 테스트 런타임·로그·캐시가 포함돼 있다.
- `output/`: 미추적 4개. 수동 검증 산출물이다.
- `docs/pilots/`: 미추적 153개. 실제 운영 진단·계정 식별 정보가 포함될 수 있어 공유할 요약과 재현 도구만 별도로 검토한다.
- `supabase/.temp/cli-latest`: CLI 임시 버전 기록 변경이다.
- 사용자 인증 정보, 설치본, 실제 운영 설정·원장, 생성된 임시 파일은 커밋하지 않는다. 실제 광고의 18~22시 예약 변경은 운영 데이터이며 소스 커밋으로 저장하는 대상이 아니다.

## 실제 시간 검증의 현재 제한

15시대 점검에서 광고 프로그램 프로세스가 없었다. 검증된 현재 설치 포인터의 실행기를 통해 프로그램을 다시 실행했으며 로그인 화면을 확인했다. 사용자 재로그인이 필요해 요청했다. 로그인 후 예약을 다시 등록해야 18시·22시 전환을 검증할 수 있다. 현재는 두 자연 전환을 관측 완료한 상태가 아니다.

## 18시 실제 점검에서 추가된 수정

18시 그룹 광고 ON은 성공했으나 자동입찰 재개는 보류됐다. 실행 워커의 17:10 `clock_unavailable` 중단 기록을 확인했고, `autobid-server-host.mjs`에서 이른 타이머 호출을 시계 오류로 영구 중단하는 경로를 수정했다. 유효한 단조 증가 시각에서 경계 이전에 호출되면 같은 경계까지 남은 시간만 다시 기다린다. 실제 시계 역행·잘못된 시각에 대한 중단은 유지한다.

이 수정은 `keyword-api/src/autobid-server-host.mjs`와 `keyword-api/src/autobid-server-host.test.mjs`를 독립적인 오류 수정 커밋으로 묶을 수 있다. 재현 검사와 서버 런타임·프로필 실행 검사 총 37건이 통과했다. 신규 배포 SHA는 `1907a5bf0e080c51237f0c58e3c34ee1c57c49f0b8c95ec78ccd34ba7e972226`이며 직전 설치본과 서버 런타임 파일 1개만 다르다. 실제 22시 종료 검증 결과는 후속 기록에 추가한다. 아직 커밋·푸시는 하지 않았다.

## CSV 없이 키워드 실적 조회

사용자 추가 요청으로 ‘실적 불러오기’와 노출수 기준 키워드 순위 표를 구현했다. 신규 `keyword-api/src/autobid-keyword-performance.mjs`, `desktop-admin/keyword-performance-bridge.cjs`, 해당 테스트 및 기존 화면·IPC·서버 경로·패키징 연결 변경을 기능 단위 커밋 후보로 묶을 수 있다. 실제 API 수집 코드로 QP1000C 검색어 215개 조회를 확인했다. 검증·설치 정보는 [키워드 실적 적용 기록](autobid-keyword-performance-20261207.md)에 정리했다. 임시 진단 도구와 로그·실제 데이터는 이 커밋에서 제외한다. 커밋·푸시는 하지 않았다.

## 2026-12-08 추가 검토 대상

광고주 이름 선택과 설정 조회 개선: `renderer/advertiser-names.ts`, `renderer/connected-admin-desktop.tsx`, `product-data-bridge.cjs`, `ui/operations-flow.css` 및 관련 테스트. 상세 검증·설치 기록은 `autobid-advertiser-selection-speed-20261208.md` 참조. 커밋이나 푸시는 실행하지 않았다.

## 2026-12-08 설정 표시 경로 단축

`advertising-profiles-bridge.cjs`, `product-data-bridge.cjs`, `session-preload.cjs`, 관련 설정·실행 제어·등록 상품 화면과 전용 테스트. 저장 설정의 인증된 snapshot 조회, 선택 상품의 직접 초안 조회, 운영 상태 확인 잠금, 고급 조회 지연 로딩을 포함한다. 상세 기록은 `autobid-fast-settings-20261208.md` 참조. 커밋·푸시는 실행하지 않았다.

## 2026-12-08 광고주 전환 오류 수정

연결된 광고주 선택 시 권한 재등록 제거, 실행 중 다른 광고주의 신규 연결을 허용하는 추가 SQL 함수·설치 도구·서버 연결, 로컬 PostgreSQL 및 브라우저 회귀 검사. 상세 기록은 `autobid-account-switch-live-check-20261208.md` 참조. 원래 SQL 함수·설치 영수증은 유지했다. 실제 설정 이름 변경 저장 및 복원 저장도 검증했다. 커밋·푸시는 실행하지 않았다.

상품 이름 검색 입력과 필터 상태 제거: `desktop-admin/renderer/connected-product-workspace.tsx`. 기존 상품 선택 흐름과 빠른 설정 검사 통과. 릴리스 dbecc0b4… 적용.

대표 키워드 선택·입력 시 현재 대표 표시 및 저장 전 구분, 설정 삭제 버튼 직접 노출과 확정·취소 검사 추가. `docs/autobid-keyword-current-delete-20261208.md` 참조. 사용자가 저장하지 않고 업데이트를 선택해 편집을 저장하지 않은 채 수정 릴리스를 설치했다.
