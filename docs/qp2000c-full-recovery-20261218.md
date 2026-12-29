# QP2000C 미확정 입찰·종료 복구 — 2026-12-18

## 최종 적용 상태 — 10:19 KST

최종 설치/실행 release는 `d38877b6feee2c4d7bb2fac8a6eab0f8fa453e5aa3d8517b0b5e05e09fc06610`이다. 실제 main PID24192가10:18:51 시작했고 실행 호스트를 포함한 loopback health가 healthy다. 새 자동시작 계획 `30fbc474b8c718ecdde530afa4ee48e1b546c2264cab3729dd715af20cf4d2d1`의 활성화를 확인했다. 공개 client/server 설정과 DPAPI 금고는 재실행 전후 해시 동일이며, 기존 광고·규칙·시도·게이트를 임의 초기화하지 않았다. 정상 종료/업데이트로 현재 프로그램은 로그인 화면이며 authenticated=false다. 비밀번호 자동 로그인·새 광고 시작은 수행하지 않았다.

첫 후보54520ff…의 재시작은 server_readiness에서 차단됐다. 전용 worker 계정의 검사에서 read_only/worker_role/no_direct_access/credential_binding은true, helpers만false였다. additive RPC 변경 뒤 시작 검사가 구형 본문만 기대한 배포 결함을 보완했다. 새 시작은 검토한 전체 RPC 본문과 정확히 일치해야 하며 noDispatchReceiptRequired=true로 구형 계약을 거절한다. 소유권·ACL·search_path·직접 접근 금지와 자격증명 원본 SQL 지문은 유지한다. 소스33개·격리 PostgreSQL19개(정확한 새 본문 허용/구형 계약 거절/변조 거절 포함) 통과, 운영 전용 계정의 다섯 검사 모두true, 실제 재시작healthy를 확인했다.

기존 worker 설치 카탈로그 영수증은 저장된 이전 함수 본문으로 재구성한 이전 전체 지문이 기존 영수증과 정확히 같음을 확인한 뒤 새 지문으로 CAS 갱신했다. 함수/자격증명 권한을 완화하지 않았고 규칙·시도·게이트 전후 해시가 같았다. 해당 증빙은 worker-catalog-receipt-repair.json, 시작 검사와 실행 증빙은 worker-readiness.json/final-runtime-status.json에 있다. 54520ff…는 중간 설치 이력이며 정상 시작된 최종 버전으로 표시하지 않는다.

이번10시 OFF·원래 회차의 Slack 종료 보고·명시 요청 PDF 첨부는 아래처럼 실제 확인됐다. 이 확인용 Codex heartbeat만PAUSED로 종료했고 기존 Windows 시간당 복구 작업은 유지했다. 재사용 복구 스킬에 시작 검사/카탈로그 영수증과 실제 종료·PDF 권한 재검증 절차를 반영했다. **과거03:20 요청은 독립적인 최종 처리 증거가 없어 미확정으로 유지되며 자동입찰 재개는 미완료다.** 실제1100원 PUT의 재전송·미확정 해제·새 광고 시작을 하지 않았다.

10:08 KST 후속: 캠페인·그룹·소재 모두 10:00:03.582에 OFF 확인, 별도 GET도 전부 PAUSED다. 내부 종료 확인은 10:01:12.624, 같은 occurrence의 Slack 종료 보고는 10:01:28.501에 도착했다. 성과 구간 자료가 없어 자동 PDF는 policy_skip이었고, 사용자 명시 요청 운영 PDF를 별도로 생성해 4페이지 시각 검사 후 같은 종료 스레드에 한 번 첨부했다. 파일 ID F0CULG4MQLQ·54,180바이트를 실제 Slack에서 확인했다. 원격 파일 바이트 재다운로드 비교는 하지 않았다.

- [Slack 종료 보고 및 PDF 스레드](https://kits-gqu8305.slack.com/archives/C0CPYPEGFU5/p1797555688501529)
- [요청 운영 PDF](../output/pdf/QP2000C_20261218_종료운영보고서.pdf), SHA256 `8fc88abf09072ed7994fe94aab482128212940965f3e770262e7c485ae924e0a`.
- 정식 release 54520ff… 설치 완료. 자동시작 계획을 새 버전으로 전환하는 중이며 실제 새 프로그램 시작 상태는 별도 확인한다. 종료 후 UI의 File → Exit → 완전 종료로 정상 종료했고 강제 종료하지 않았다.
- 자동입찰은 아직 재개되지 않았다. 10:08 독립 GET도 개별 입찰900원·전체OFF이고, 기존 03:20 미확정·rule8/control34/running=false는 그대로다. 과거 요청의 최종 처리 증거를 확보하지 못했으므로 정상 재개 완료라고 보고하지 않는다.
- 종료 전후 30개 예약 기록 중28개는 바이트 동일했다. 이번 arm의 off_confirmed 저장과 별도 만료된 다른 상품 arm의 기존 profile_unavailable 보류 갱신이 관측됐다. 전체30개 해시 동일이라고 주장하지 않는다. 제한 helper의 save 대상은 이번 arm 하나다.
- 최초 PDF 렌더 후 신선한 현재 세션/회차 재검증이 실패해 그 산출물을 격리했다. 이후 현재 권한·회차 재검증을 통과한 최종본만 첨부했다. 확인 시각은 프로그램의 늦은 종료 기록 대신 독립 API allOff 증빙의10:00:03을 사용한다. 성과 누락을0으로 채우지 않았다.

아래는09:35의 사전 준비 기록이며, 이후 적용 상태는 위 후속 기록을 우선한다.

## 확인한 원인과 범위

동일 소재의 02:50 300→500원, 03:00 500→700원, 03:10 700→900원은 applied다. 03:20 900→1100원은 consumed 뒤 write_unconfirmed로 남았다. 현재 독립 네이버 GET은 900원·개별입찰이며 캠페인/그룹/소재는 ON이다. 네이버 변경 이력 UI에서도 마지막 변경은 03:10 700→900원이고 03:20 변경은 없었다. 변경 이력 부재는 당시 PUT 미전송·요청종결 증명이 아니다.

로그아웃/08:50 재로그인보다 먼저 입찰이 중지됐다. 재로그인 복구가 원래 arm의 controlVersion33과 미확정 중지 후 rule controlVersion34를 설정 변경으로 처리하여 08:51 disarmed/control_changed로 바꾼 것은 별도 결함이다. 그래서 기존 예약이 자연스럽게 10시 종료할 것이라고 가정하지 않는다.

consume RPC 시작 전부터 계산한 1초 만료로, PUT을 호출하지 않아도 write_unconfirmed가 되는 경로를 재현했다. 과거 03:20의 상세 transport 증거가 없어 그 사건의 원인으로 확정하지 않는다. 과거 미확정을 임의 해제하거나 1100원 PUT을 재전송하지 않았다.

## 변경과 적용 상태

- worker는 PUT 미호출을 영속 attest_no_dispatch 영수증으로 증명한 경우만 blocked/write_not_dispatched로 완료한다. 실제 PUT 호출 뒤 오류·timeout은 미확정으로 보존한다. 제한된 HTTP 상태·고정 transport 분류를 관측한다.
- native host는 정확한 시스템 미확정 중지 조건을 수동 변경과 구분해 hold로 보존한다. confirmRecoveredEnd는 종료 시각 이후 같은 대상 OFF 2회 확인과 현재 인증·이전 세션 CAS로 원래 arm/occurrence의 종료 확인만 연결한다.
- SQL 20261218090600_autobid_no_dispatch_receipt.sql은 09:16:58 운영 적용했다. 함수 원본 SHA guard와 원자 거래를 사용했고 대상 rule/attempt 행 해시는 전후 동일했다. 과거 미확정은 그대로다.
- 후보 release SHA256: 54520ff48d1c8609acc73110ece332c8ca56f3998404686107c329edfe16a182. 기존 설치 bf137a1ca5e0c3d751378ab3aba56a0d79d9a7c9bf86e40ff05defa964b3f0cf 기반 15파일 변경이다. 인증된 종료 보고를 보존하려고 아직 정식 설치/재시작하지 않았다.
- 실행 중 native main PID25892에는 쓰기 비활성 내부 종료 확인 helper만 격리 적용했다. 10:00:35부터 최대10회 확인하며 native-end-confirmation.json을 남긴다. 임시 127.0.0.1 inspector는 09:28 닫았다.
- 승인된 이번 종료만 수행하는 watch-end.ps1(PID20044/session51430)가 10:00에 end-guard.ps1 -Execute를 실행한다. 현재 권한/원래 설정/더 최신 예약 부재를 확인하고 캠페인→그룹→소재 userLock=true만 수행한다. 전송 전 receipt와 GET 대사로 중복 불확실 전송을 막는다. 새로운 DB 예약 엔진은 만들지 않았다.

## 검증과 남은 일

native host/journal/campaign 69개, worker PostgreSQL 18개, 묶음 source 43개, 후보 frozen source 57개 검사가 통과했다. 각각 범위가 중복되므로 합산 성공 수로 쓰지 않는다. 실제 광고 PUT을 시험 목적으로 실행하지 않았다.

10시 이후 end-guard-receipt.json의 실제 OFF, native-end-confirmation.json의 원래 회차 종료 연결, rui_lifecycle 종료 본문과 Slack C0CPYPEGFU5 도착을 확인해야 한다. 무성과 시 기본 자동 PDF 생략과 별개로 사용자가 명시 요청한 실제 운영 기록 PDF를 render-explicit-end-pdf.py로 생성하고 전체 페이지를 시각 검사한 뒤 원래 종료 메시지에 첨부한다. 파일 ID/전달 영수증을 확인하기 전 완료로 표시하지 않는다.

과거 03:20 요청은 현재값/시간 경과/재시작만으로 종결 증명하지 않는다. 독립 원격 종결 증빙이 없어 자동입찰 재개는 아직 막혀 있다. 요청종결 증빙을 확보하면 기존 trusted reconciliation 경로에서 원래 outcome unknown을 보존하고 최신값·새 승인 검토로 처리한다.

재현·테스트·운영 증빙은 tmp/qp2000c-full-recovery-20261218, 이전 실제 입찰 이력은 tmp/qp2000c-relogin-20261218/evidence.json에 있다. 해당 로컬 자료는 비밀정보 없이 필요한 결과만 남기고 커밋하지 않는다. 복구 스킬은 canonical kits-rui-operations/references/uncertain-bid-end-recovery.md와 kits-chrome-rank-recovery에 반영하고 두 스킬 검증기를 통과했다.
