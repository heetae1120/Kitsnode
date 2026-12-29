# 22시대 입찰용 순위 표본 중단 재검토

## 확인된 사실과 배제한 가설

22:31 웹 관측기는 QPD330을 대표키워드 PC 광고2위로 발견했다. 그러나22:30·22:40 입찰 회차는 read_or_plan_unavailable로 차단됐다. 읽기 전용 DB 대조에서 rank_collector_observations뿐 아니라 **rank_collector_challenges 발급 자체도22:18:48(650원)에서 멈췄고,750원 challenge는 없었다.** 따라서 발견 자료에 추가된 slotRank/shoppingProductId 때문에 ingest가 거부돼 중단됐다는 가설은 이번 현상과 맞지 않는다. 실제 설치 binder는 이 필드를 포함하며 실제 DB rank_observation_source는 관측 전체 키를 제한하지 않는다.

웹 관측기와 입찰용 foreground 수집기는 별도 회차다. 웹 발견만으로 입찰용 서명 challenge·표본 저장이 성공했다고 보고하지 않는다. 당시 실제 clock/NTP/foreground 예외 기록은 없어 중단의 최초 원인을 확정하지 않는다. 이전 read-only 진단에서 pipe busy는 연결을 유지하고 정확히 busy를 반환함도 확인했다.

## 독립적으로 재현한 타이머 복구 결함

foreground의 세션 changed()는 예약된 타이머를 지운 뒤 nextDelay()를 계산한다. wall clock이 직전 관측보다1ms 역행해도 clock()이 예외를 던져 다시 타이머를 예약하지 못했다. 수집 runNow()의 finally에서도 동일한 계산 예외로 다음 회차가 사라졌다. 운영 중단의 실제 원인이라고 단정하지 않지만 코드에서 재현되는 복구 결함이다.

기존0d772 후보를 직접 import한 격리3검사는 실패했고, 수정 후 통과했다. 수정은 start/changed/finally의 다음 타이머 계산을 안전한 경로로 묶는다. 예외 때 active인 호스트만5초 후 로컬 시계·세션부터 다시 검사하며 최대12회로 제한한다. 시계를 임의로 보정하거나 증거 시각을 바꾸지 않는다. 시계가 여전히 역행한 동안 challenge 발급·브라우저 수집·ingest는0이었다. 정상 시계 회복 후 기존 인증·일정 검사부터 다시 수행한다. stop 후 타이머는0이며 회복 상한 소진 후에는 attention을 유지한다.

현재 운영 적용은 하지 않았다. 새 후보는 `tmp/autobid-repair-followup-20261217/timer-candidate.json`이며 기존0d772 후보를 보존한 채 foreground 파일과 app.asar만 변경했다. 새 릴리스 d26b939901181510553107ef6f158d6ef7639f26052ddf48199081990b5a0cf2, 설치본 의존 파일 기반77검사 통과. 적용/rollback은 같은 폴더의 TIMER-DEPLOY.md와 install-timer.mjs를 사용한다. 자연23시 OFF와 Slack 종료 확인 전에 설치하거나 프로그램을 종료하지 않는다.

## 진단 출력의 별도 개선 제안

현재 감독 원본은 순위 수집 완료가120초를 지나면 unverified/null로 바꾸는데, 입찰용 수집은10분 간격이다. 전역 clock gap(connectionId=null)도 업체별 gap 집계에서 제외된다. 향후 증거 freshness와 독립된 호스트 상태·마지막 회차·타이머 대기·전역 오류를 고정 필드로 내보내면 실제 중단을 더 정확히 찾을 수 있다. 이 진단 출력 확장은 이번 최소 후보에 통합하지 않았다.

근거: tmp/rank-repair-20261217/found-ingest-evidence.json, timer-before-reproduction.log, foreground-timer-recovery.test.cjs. 인증정보·운영 DB 쓰기·광고 변경은 없다.
