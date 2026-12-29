# 설치본·소스 대조 및 적용 변경 정리 — 2026-12-18

후속 결정(2026-12-18): 이 문서에서 보존한 새 예약 엔진은 이후 사용자 요청으로 삭제했다. 현재 엔진을 계속 사용하며 [삭제·유지 범위](current-engine-only-20261218.md)를 따른다. 아래 내용은 삭제 전 대조 기록이다.

## 대조 기준

현재 설치 포인터가 가리키는 릴리스의 aggregate SHA-256:
`bf137a1ca5e0c3d751378ab3aba56a0d79d9a7c9bf86e40ff05defa964b3f0cf`

릴리스 manifest 1,094개 파일의 무결성을 검증했다. 수정 대상 native/UI 파일 16개는 릴리스 app 복사본과 실제 Electron `app.asar`의 바이트가 일치했다. 현재 소스로 재빌드한 renderer 번들도 설치본과 바이트가 일치하며, 커밋 후보 스냅샷의 활성 renderer 입력 파일도 모두 같은 내용이다. 일반 소스 대조에서는 UTF-8 BOM과 CRLF/LF 차이를 정규화했다.

이번 작업은 설치된 변경을 Git에 정리하는 작업이다. 설치본 교체, 프로그램 실행, 광고 상태 변경, 운영 DB migration 실행은 수행하지 않았다.

## 작업별 커밋 범위

| 작업 | 적용된 변경 | 주요 소스 |
| --- | --- | --- |
| 기존 일정 복구 | 검증된 일정의 세션 변경 후 복구, journal 식별·저장 및 회차 보존 | `advertising-schedule-{host,journal,runtime}.cjs`, `schedule-occurrence-journal.cjs` |
| Chrome 순위·입찰 | 광고 판독·하단 수집, 누락 관측 복구, 미노출 입찰 판정, 저장 조회 제한, 확장 갱신 검증 | 확장 source-controller/ad-rank-page, foreground collector, keyword operations/rank store |
| 이력·노출 모니터링 | 큰 이력의 안전한 분할·읽기, 웹 노출 순환 관측과 기존 보고 연결 | operations-supervisor, runtime, web-exposure-monitor, rui-web-observations |
| 시작 준비 속도 | 독립 읽기 동시 처리, 시작/예약 준비 읽기 재사용, native/전송 timeout 일치 | preparation-reads, group/operation-start-flow, profile-preflight, configured-transport |
| 간편 조작 | 캠페인·그룹·소재 한 번 조작, 최근 확인증 재사용, 저장하고 다음 흐름 | advertising panels, saved-advertising-profiles, simple settings, UI/native bridges |

이미 커밋된 당일 광고비 검사 시점 분리(`67c2eeb`)와 준비 조회·계측 개선(`b8efbd2`)을 기반으로 남은 설치 변경을 분리했다. 확장 manifest의 소스 버전은 실제 설치된 `1.0.6`과 맞췄다.

## 공유 파일과 예외 처리

- `autobid-observed-rank-assembly.mjs`, `autobid-rank-observation-store.mjs`는 설치된 부분만 커밋했다. 로컬의 새 예약 엔진 관련 추가 변경은 작업 파일에 그대로 남는다.
- `advertising-schedule-runtime.cjs`에는 설치된 자동 복구 연결과 함께, 받는 함수에서 사용하지 않는 `checkStartBudget` 인자 전달 제거가 포함된다. 실행 동작에는 영향을 주지 않는 기존 로컬 정리다.
- `session-recovery.cjs`는 HEAD에 이미 있는 `terminatePrevious` 지원이 설치본보다 앞서 있다. 설치본의 이전 코드로 되돌리지 않았다.
- root/desktop `package.json`의 배포용 이름·개발 의존성·scripts 변환은 빌드 산출물 차이이므로 소스 manifest에 덮어쓰지 않았다.
- 이력 크기 테스트에 섞여 있던 미적용 standalone repair 테스트는 커밋에서 분리했다. 해당 로컬 테스트 부분과 `operations-history-repair.cjs`는 남겨둔다.
- Chrome updater의 고정된 지원 스크립트 해시는 원본 파일 바이트를 검사한다. 격리 검증에서는 해당 지원 파일의 원본 줄바꿈을 보존했다. hash 검증을 완화하거나 우회하지 않았다.
- 브라우저 테스트는 접힌 상세 영역을 열고 현재 버튼·안내 문구를 확인하도록 갱신했다. 느린 이전 광고주 응답을 보류하는 기존 검증도 유지한다.

## 별도로 보존한 미적용 작업

새 예약 엔진의 backend/native/renderer 모듈, 8개 SQL migration, 공유 실행기·readiness·서비스 연결·CSS 변경은 커밋하지 않았다. 이 범주의 128개 파일을 작업 전 SHA-256과 대조해 바이트 보존을 확인한다. 독립 recovery-loop/standalone history repair 실험, 나머지 미연결 테스트·fixture도 로컬에 남긴다.

기존 미커밋 AGENTS·README·OVERVIEW·과거 운영 기록은 일괄 포함하지 않는다. README/OVERVIEW에는 이 대조 기록의 링크만 분리해 커밋한다. `tmp/`, `output/`, 생성 번들·ASAR·설치 패키지, 로컬 CLI marker와 과거 임시 산출물은 보존하고 제외한다.

## 검증

- 격리된 커밋 후보 스냅샷에서 native/backend/준비 흐름 회귀 255개 통과.
- Windows Chrome 확장 updater의 합성 설치 테스트 7개 통과(정상 적용, 잘못된 승인 해시, 실패 복구 journal, 외부 등록·파일 변조, 읽기/권한 계약 변경 거부 포함). 실 설치에는 실행하지 않았다.
- headless Chrome 화면 회귀 20개 통과. 한 번 조작, 저장하고 다음, 실패 시 보존, 그룹별 시작·예약, 사전 점검 재사용, 광고주 전환과 늦은 응답 차단을 확인했다.
- 총 282개 통과, 실패·skip 없음. 겹치는 재실행은 합계에서 제외했다.
- 설치 manifest/ASAR 대조와 화면 번들 일치 확인. 커밋 후보 diff 공백 검사 통과.
- 미적용 예약 엔진 128개 파일의 SHA-256이 작업 전과 전부 일치했다.
- 운영에서의 실제 광고 시작 속도와 노출은 이번 대조 작업에서 재측정하지 않았다.
