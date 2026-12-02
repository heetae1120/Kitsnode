# 미확정 입찰 사건 검토

`scripts/review-uncertain-attempts.mjs`와 Windows 실행 도구는 **읽기 전용 사건 보고서**다. 입찰을 재전송하거나 대조 완료로 바꾸지 않고, 원래 결과·규칙·승인·입찰 게이트·프로그램 설정을 변경하지 않는다. 네이버 API·Auth 요청, 워커 RPC나 타이머를 구성하지 않는다. 실제 유니킴 테스트는 별도 지시를 기다린다.

## 확인하는 범위

Windows 도구는 기존 보호된 설정·DPAPI 소유자 DB 연결을 사용한다. 설정 변경과 겹치지 않게 공용 읽기 잠금을 확보한다. 일반 서버·워커 계정으로 대체하지 않으며 네이버 키를 자식 환경에 전달하지 않는다. DB에서 현재 역할과 로그인 역할이 모두 `postgres`이고 해당 역할이 실행 원장을 소유하는지, 지정 관리자 보호 목록과 정상 상태, 기존 standalone 설치 원본 manifest를 확인한다. 관리자 원장을 활성화하거나 Auth 세션을 발급하지 않는다.

보고서의 모든 질의는 하나의 `REPEATABLE READ READ ONLY` 거래에서 수행하고 종료 시 `ROLLBACK`한다. 다섯 상태의 전체 개수와 최대 100개 사건 목록은 같은 DB 스냅샷에 속한다. 각각의 후속 페이지는 새 스냅샷이며 페이지 사이의 변경까지 고정하지 않는다.

| 상태 | 보고서 분류 | 처리 |
| --- | --- | --- |
| `claimed` | 끝나지 않은 claim | 기존 차단 유지 |
| `sending` | 끝나지 않은 전송 준비 | 기존 차단 유지 |
| `consumed` | 전송됐을 가능성이 있는 시도 | 기존 차단 유지 |
| `paused` | 외부 변경 검토 | 기존 차단 유지 |
| `unconfirmed` | 원격 결과 미확정 | 기존 차단 유지 |

모든 사건은 `retry:'disabled'`, `action:'keep_quarantined'`, `originalOutcome:'unknown'`으로 표시한다. 보고서를 읽는 것만으로 진행 중인 워커를 정지시키거나 원격 요청을 취소하지 않는다. 시간 경과·현재 입찰가 일치·프로그램 재시작·워커 종료·수동 `settled:true`는 독립적인 요청 확정 증빙이 아니다.

출력에는 사건을 선택할 불투명 시도 UUID와 버전·상태만 포함한다. 원본 고객·광고·상품 식별자, 자유 서술 사유, 요청 본문, 토큰·DB 주소·키·원본 오류는 출력하지 않는다. `scopeFields`의 boolean은 과거 필드의 존재 및 현재 원장 필드와의 일치 여부만 나타낸다. 위임 권한이나 과거 결속이 **검증됐다**는 뜻이 아니다. 과거 필드가 없거나 현재 규칙·연결 세대가 다르면 별도 증빙 검토 항목을 추가하고 격리를 유지한다.

## 사용

```powershell
scripts\review-uncertain-attempts-windows.cmd
scripts\review-uncertain-attempts-windows.cmd -Limit 100
scripts\review-uncertain-attempts-windows.cmd -Limit 50 -AfterAttemptId '<직전 nextCursor UUID>'
```

`-Limit`은 1~100, 기본 50이다. 다음 페이지가 있으면 `hasMore:true`와 마지막으로 표시한 시도의 `nextCursor`를 반환한다. `-Apply`·`-Resolve`·`-Retry` 옵션은 없다. 설정·기존 원장 준비가 확인되지 않으면 고정된 실패 결과로 끝내며 원본 DB 오류를 노출하지 않는다. Node 모듈을 직접 실행할 때도 명시적인 `KITS_ADMIN_UNCERTAIN_REVIEW=read_only`가 없으면 DB 풀을 만들지 않는다.

## 실제 대조를 위한 남은 증빙

기존 `createAutobidReconciliationService`는 현재 관리자 권한과 정확한 과거 결속, 독립적인 원격 요청 확정성 및 워커 fencing, 권한이 확인된 현재 관측을 함께 요구한다. 이 보고서를 그 서비스의 `verifyAttemptSettled`로 연결하지 않는다. 외부 확정 증빙이 없으면 기존 격리를 유지한다. 증빙을 갖춘 대조라도 원래 PUT 결과는 `unknown`으로 보존하며 규칙 중지·기존 승인 폐기·재승인·명시적 시작을 요구한다.

2026-12-02 [공식 문서 구성](https://naver.github.io/searchad-apidoc/app/config.js)에 나열된 Swagger 9개, 104개 경로를 확인했다. [광고 자원 명세](https://naver.github.io/searchad-apidoc/assets/json/ncc-heroes-ncc.json)는 광고 변경 응답을, [보고서 명세](https://naver.github.io/searchad-apidoc/assets/json/ncc-report.json)는 성과 보고서 작업을 설명한다. 성과 보고서 작업 ID와 [소재 검수 이력](https://naver.github.io/searchad-apidoc/assets/json/ncc-inspect-history.json)은 입찰 PUT의 최종 처리 증빙으로 사용하지 않는다. 이 문서 범위에서 요청별 확정성·지연 실행 취소·멱등성 조회 계약을 확인하지 못했으며, 서비스 전체에 해당 기능이 없다고 단정하지 않는다. 실제 제공자 증빙과 워커 fencing 연결은 별도로 검증해야 한다.

## 검증

```powershell
node --test keyword-api/src/autobid-uncertain-attempt-review.test.mjs desktop-admin/test/uncertain-attempt-review-windows.test.cjs
node scripts/test-autobid-postgres.mjs --standalone keyword-api/src/autobid-uncertain-attempt-review.postgres.test.mjs
```

단위 시험 7개, 실제 Windows 래퍼 시험 2개, 일회용 로컬 PostgreSQL 시험 4개를 통과했다. 원장·규칙·승인·게이트 불변, 사건 5개 상태와 누락·세대 변경, 페이지 제한, 동시 DB 변경 중 스냅샷 일치, 제한 계정 거부, 상속 액션·비밀 환경 제거와 출력 정규화를 확인했다. 실제 DB·Auth·네이버·유니킴은 호출하지 않았다. 배포된 기존 SQL은 변경하지 않았다.
