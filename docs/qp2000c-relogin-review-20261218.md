# QP2000C 재로그인 후 운영·실제 입찰 대조 — 2026-12-18 KST

08:52 읽기 전용 DB/네이버 GET 대조. 광고·입찰·예약 변경0.

현재 관리자 로그인은 authenticated=true이고 actor 일치다. 그러나 rule은 write_unconfirmed로 중지됐고 재로그인 복원 시 예약이 control_changed로 disarmed됐다. 로그인 정상과 예약/입찰 정상은 별개다.

| KST | 상태 | 변경 |
|---|---|---|
| 02:30:06 | blocked / read_or_plan_unavailable | 300 → None |
| 02:40:02 | blocked / read_or_plan_unavailable | 300 → None |
| 02:50:02 | applied / verified_observation | 300 → 500 |
| 03:00:03 | applied / verified_observation | 500 → 700 |
| 03:10:02 | applied / verified_observation | 700 → 900 |
| 03:20:02 | unconfirmed / write_unconfirmed | 900 → 1100 |

현재 API: 캠페인·그룹·소재 ON/ELIGIBLE. 소재 개별입찰900원, 그룹입찰150원은 미사용이다. 1100원 적용은 확인되지 않았으며 원래03:20 요청은 미확정으로 보존한다. 현재가900원/시간경과를 원격 요청 최종 확정으로 해석하거나 격리를 해제하지 않았다.

오늘 성과는 응답 compTm=202612180839/cycleBaseTm=202612180800 기준 노출0·클릭0·비용0이다. 집행 가능 상태와 실제 노출/광고비 발생은 다르다. 집계 지연 가능성을 보존하고 현재 조회로 오늘 전체 미노출을 최종 확정하지 않는다.

웹 수집은07:58까지 오류0, 확인한 연속 광고 범위2위까지 미발견이었다. 재로그인 이후 입찰 실행 대상이 중지돼 새 웹 수집 정상 완료로 보고하지 않는다. 로그아웃 발생의 최초 원인은 이번 근거만으로 확정하지 못했다.

예약 arm89ed4044-dac1-410b-ae0d-9ac8b3a42510의 controlVersion33에 비해 실제 rule34라08:51:06 control_changed/disarmed. 10시 자동 종료 정상 작동을 전제하지 않는다. 기존10:02 후속 heartbeat0ca967e0-15c7-41c4-82d1-55d2cbda3bf1에 미확정/해제 사실과 정확한 대상의 종료 전용 복구·중복 방지 지침을 추가했다. 실제OFF/본문/PDF 또는 정책상 생략을 확인해 보고하도록 유지한다. 과거 incident-end 스크립트를 이번 날짜로 무검증 재사용하지 않는다.

현재 미확정 입찰의 독립 요청 확정·worker fencing 경로는 미연결이므로 임의 대사 완료/자동 입찰 재개를 하지 않았다. 이 점검은 복구 완료가 아니다.
