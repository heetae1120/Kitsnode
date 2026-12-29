# 인증 갱신 중 오경고·Slack 불확실 영수증 대사 후보 — 2026-12-17

요청에 따른 독립 검토 후 준비한 수정 후보다. **운영 설치·서버 재시작·실제 Slack 발송은 하지 않았다.** 현재 예약·설정·실행 원장·전달 영수증은 그대로 유지한다. 현재 QPD330의 운영과 종료 관측을 방해하지 않으며 다음 승인된 설치 시점에 검토한다.

## 인증 갱신을 공급자 상태 확인 실패로 기록하는 문제

`desktop-admin/advertising-schedule-host.cjs`의 running 상태 정기 provider 조회는 `read()`가 던지는 `readOnlyDefer`를 일반 통신 실패처럼 삼켰다. 이 표시는 동일 관리자·세션 인증 갱신 동안 조회를 잠깐 미뤄야 한다는 뜻이다. 기존 구현은 `journal.provider(record, null)`을 호출하고 마지막 조회 시각까지 갱신해, 회차에 `advertising_state_unverified`를 기록하거나 다음 재확인을 1분 늦출 수 있었다.

수정은 해당 catch에서 `readOnlyDefer`를 바깥 기존 처리기로 전파하는 1줄에 한정한다. 기존 처리기는 읽기 전용 대기에서 예약·등록·제어 버전을 보존하고 `waiting_auth`로 기다린다. 갱신 완료 후 다음 회차가 다시 조회한다. 실제 공급자 조회 장애는 기존처럼 null 관측을 기록하며, 알 수 없는 광고 쓰기의 재전송·세션 교체 복구 조건은 바꾸지 않는다.

검증: 기존 수정 전 사본에서는 새 갱신 대기 회귀가 실패(`ready` 반환), 수정 후 같은 회귀가 통과했다. 예약 원본 불변·null 관측 없음·광고 STOP/OFF/ON/RESUME 추가0·복구 후 조회 재개와 실제 통신 오류의 null 관측 유지 검사를 포함한 host **45검사 통과**.

## Slack이 이모지를 alias로 바꾼 메시지의 영수증 대사 문제

`C:/KitsServer/app/rui_lifecycle.py`의 uncertain 텍스트 복구는 같은 봇 메시지·고정 client message ID와 원문을 raw 문자열로 비교한다. Slack이 `📅`를 `:date:`처럼 정규화하면 실제 같은 메시지가 도착했어도 불확실 상태를 해소하지 못한다. 기존 코드에서 동일 client ID와 Unicode 본문은 delivered, Slack alias 본문은 uncertain인 것을 격리 tick으로 재현했다.

후보는 이 게시기의 8개 고정 이모지만 alias로 정규화한 뒤 비교한다. 다른 문자·줄바꿈·공백은 그대로 비교하고, 기존 봇/client ID 검증도 유지한다. 미확정 텍스트는 새로 보내지 않고 기존 메시지 영수증만 복구한다. 미확정 PDF는 계속 텍스트 대사에서 제외되며 재업로드하지 않는다. 원장 본문 자체를 수정하지 않는다.

검증: 8개 alias, 기존 Unicode, 다른 client ID, 비봇 메시지, 다른 본문·공백, 미확정 파일, 누락 본문을 포함한 신규 **5검사 통과**. 기존 lifecycle **15검사 통과**. 전부 격리 SQLite·모의 Slack이며 실제 발송0이다.

## 후보 위치·해시

후보와 수정 전 사본, patch, 해시 manifest는 `tmp/diagnostic-review-fixes-20261217/`에 있다.

| 파일 | 수정 전 SHA256 | 후보 SHA256 |
|---|---|---|
| advertising-schedule-host.cjs | f0ad017acd641b9b8e20783f789368a9f628a96ba13ca56f97b5b67b30788691 | 45d64ba5eba7922e2691a87b1f1084cd5e0a2e66a79b5d0c898a5dfe0bcef7cb |
| rui_lifecycle.py | 658e7db9439e91b62cad0d4595fcca177b4c2268c71c5212ba59f753c72f9dad | 314d1500291a8f2411774440b866d770bfbd10a3d711be026e798dbf5013faab |

네이티브는 기존 dirty 소스의 해당 catch만 변경하고 기존 테스트 끝에 회귀2건을 추가했다. Slack 후보는 실제 설치본을 복사한 별도 후보이며 운영 파일을 직접 편집하지 않았다.

남은 적용 검증은 실제 설치 시점의 기준 해시 재대조, 관련 manifest/패키지 검증, 설정·예약/영수증 보존, 정상 종료 후 설치, 새 실행과 다음 자연 갱신·불확실 전달 회차의 관측이다. 기존 uncertain 영수증을 초기화하거나 검증 목적으로 재발송하지 않는다.
