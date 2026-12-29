# 자동입찰 사용 흐름 개편 및 검증 — 2026-12-07 KST

후속 작업에서 남은 테스트 오류를 정리하고 새 버전을 운영 설치본에 적용·재실행했다. 최신 상태는 [오류 수정·설치 업데이트 기록](autobid-ux-update-20261207.md)을 따른다. 아래 내용은 최초 개편 당시의 검증 기록이다.

## 화면 수정

- 상품 선택 → 입찰 조건 → 운영 시간 → 확인 후 시작 순서로 정리했다.
- 캠페인·그룹을 선택한 뒤 그룹 안에서 상품 이름을 검색할 수 있다. 선택한 상품과 캠페인·그룹은 접힌 요약으로 유지한다.
- 입찰 조건과 시간표를 한 단계씩 보여 준다. 이전 단계로 돌아가도 입력값과 다음 날 새벽까지 이어지는 일정이 유지된다.
- 첫 설정에는 현재 실행 가능한 PC 쇼핑검색만 표시한다. 기존 미지원 설정은 그대로 보존하고 실행을 막는다.
- 저장 설정을 고르거나 단계 사이를 이동하는 행동은 적용·시작 요청을 보내지 않는다. 저장·시작 시 기존 버전 확인과 권한 검증을 거친다.
- 마지막 단계에서 키워드, 목표 순위, 입찰 범위, 입찰 조정 중지 기준, 기간, 시간, 종료 동작을 확인한다. 임시 저장과 운영 시작을 구분한다.
- 운영 중지는 예약·입찰·그룹 광고에 미치는 영향을 확인한 후 실행한다. 처리 결과가 불확실하거나 대상이 다른 응답은 성공으로 표시하지 않는다.
- 운영 현황은 상품별 관리 진입을 제공하고 목록·달력으로 전환한다. 신규 사용자는 첫 설정 버튼으로 시작한다.
- 광고 상태 조회, 캠페인 제어, 시스템 점검과 세부 설명은 접어서 제공한다.
- 화면 표시·숨김에 따른 시간 선택 휠의 스크롤 초기화를 사용자 편집으로 처리하지 않도록 수정했다.

## 자동입찰 기능 검증

| 검사 | 결과 | 확인 범위 |
|---|---|---|
| TypeScript | 통과 | `npm run typecheck` |
| 최종 브라우저 검사 | 34건 중 25건 통과, 9건 실패 | 단계 입력 검증·날짜·심야 일정·입력 유지·저장과 시작 분리·대상 전환·로그아웃·중지 확인·레이아웃 등 |
| 격리 PostgreSQL | 19건 모두 통과 | 워커 16건, 실제 런타임 프로필 시작 1건, 저장 설정 시작 1건, 설정 저장소 1건. 각 파일을 새 로컬 클러스터에서 실행 |
| 예약·중지·브리지·패키징 회귀 검사 | 18건 통과, 1건 건너뜀 | 광고 일정 경계, 실제 브리지 연결, 중지와 미확정 응답, 패키지 허용 파일 등 |
| 넓은 오프라인 검사 | 1,470건 중 1,289건 통과, 17건 실패, 164건 건너뜀 | DB와 브라우저 환경이 필요한 검사는 별도 실행. 최초 실행의 Windows 설치 테스트에서 보호된 시스템 Node 실행 파일의 하드링크 생성 실패 확인 |
| Windows 설치·복구 재검사 | 21건 중 10건 통과, 11건 실패 | 사용자 폴더의 Node 24로 재실행. 일부는 운영 호스트가 실행 중인 동일 사용자 Job 제한에서 차단되어 후속 시작 단계에 도달하지 못함 |
| Windows 배포 후보 | 생성 및 무결성 확인 완료 | 패키지 UI 파일이 최종 빌드와 일치하며 설정·자격증명 파일이 포함되지 않음을 추가 확인 |

핵심 기능 검증에는 합성 계정·로컬 임시 DB·가상 공급자를 사용했다. 실제 네이버 계정의 입찰 변경과 광고 스위치 변경을 검증한 결과는 아니다. 전체 테스트가 모두 통과한 상태도 아니다.

### 기존 UI 테스트 실패 9건

수정 전 파일을 별도 사본에 복원해 같은 테스트들의 실패를 재현했다. 현재 화면에서 없어진 요청 편집 경로, 이전 계정 선택 방식, 이전 안내 문구 등을 기대하는 테스트가 포함되어 있다. 이를 이번 변경으로 생긴 회귀와 구분했으며, 기존 실패 테스트를 삭제하거나 통과 처리하지 않았다.

- `connected-daily-budget-browser.test.cjs`
- `connected-desktop-browser.test.cjs`
- `connected-execution-control-browser.test.cjs`
- `connected-execution-host-browser.test.cjs`
- `connected-performance-browser.test.cjs`
- `connected-rule-preparation-browser.test.cjs`
- `managed-connections-layout-browser.test.cjs`
- `profile-start-gate-browser.test.cjs`
- `request-browser.test.cjs`

상품 선택 화면과 상품 현황에 관한 이번 변경의 테스트는 새 접근 순서에 맞춰 조정한 뒤 통과했다. 기존 설정의 최신 버전 적용, 중복 시작 방지, 다른 대상의 응답 무시 같은 검증은 유지했다.

## 배포 후보와 적용 상태

- 배포 후보: `C:/Users/윤준호/kitsnode-autobid/dist/releases/windows-x64-j3ifra`
- 무결성 명세: 해당 폴더의 `release-manifest.json`
- SHA-256: `176d1dfed86b401ccdcecf71d162c770387f3ab5229b82305d158d4c7788d68d`
- 실행 파일, 서버 코드, Node 24와 PowerShell 런타임이 포함된 후보이며 기존 설정·인증정보는 별도로 유지된다.
- 현재 실행 중인 설치본은 유지했다. 이 후보는 아직 운영 설치본에 적용하지 않았다.

운영 적용은 실행 중인 프로그램을 정리한 뒤 기존 설치 도구의 검토·적용 절차로 진행해야 한다. 재로그인 후 설정과 광고 상태를 확인하고 운영을 명시적으로 시작한다. Windows 설치·복구의 남은 검증도 운영 호스트와 충돌하지 않는 환경에서 수행해야 한다.

## 검증 자료

- 최종 UI 검사: `tmp/ux-all-browser-final.log`
- 수정 전 비교: `tmp/ux-baseline-browser.log`, `tmp/ux-baseline-extra.log`
- 격리 DB: `tmp/ux-worker-postgres.log`, `tmp/ux-profile-postgres.log`, `tmp/ux-saved-postgres.log`, `tmp/ux-profiles-store-postgres.log`
- 예약·중지: `tmp/ux-critical-final.log`
- 전체 오프라인: `tmp/ux-offline.log`
- Windows 재검사: `tmp/ux-windows-portable.log`
- 최종 타입 검사: `tmp/ux-typecheck-final.log`
- 패키지 확인: `tmp/ux-release-build.log`, `tmp/ux-packaged-assets.log`
- 화면: `desktop-admin/dist/verified/beginner-conditions.png`, `beginner-review-1166.png`, `beginner-review-620.png`
