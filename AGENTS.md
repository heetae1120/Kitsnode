<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 관리자 로그인 세션 오류

`이전 세션의 종료 확인`, `이전 로그인 발급 결과`, `session_confirmation_required` 오류를 다룰 때는 먼저 [세션 오류 원인·복구 안내](docs/session-auto-recovery-20261217.md)를 읽고 해당 절차와 자동 처리 범위를 따른다.

로그인 복구 뒤 예약이 `session_changed`로 보류되거나 재시작 후 운영·보고가 이어지지 않으면 [예약 제어 복구·종료·Slack 검증 기록](docs/reservation-recovery-20261217.md)을 먼저 확인한다. 검증된 기존 예약 복원과 새 광고 시작을 구분하고 수동 중지·설정 변경·미확정 쓰기를 자동 재생하지 않는다.

## 예약 엔진 유지 방침 — 2026-12-18

사용자는 미적용 새 예약 엔진을 삭제하고 현재 엔진을 계속 사용하기로 결정했다. [현재 엔진 유지·삭제 범위](docs/current-engine-only-20261218.md)를 따르며, 별도 새 요청 없이 삭제된 DB 예약 엔진·전용 서비스 구조를 복원하거나 개발하지 않는다. 현재 예약·설정·원장과 적용된 성능·복구 개선을 유지한다.

## 저장 설정 삭제 장애

`group_unresolved`, `write_unconfirmed` 또는 저장 설정 삭제 응답 유실 시 [입찰 저장 설정 삭제 장애 기록](docs/profile-delete-recovery-20261221.md)과 `kits-rui-operations`의 저장 설정 삭제 복구 규칙을 확인한다.

## Windows 프로그램 버전 교체

사용자 확정(2026-12-21 KST): 프로그램 변경 사항을 운영에 적용할 때 검증된 최신 설치본으로 교체하고 직전 운영 버전의 프로그램 파일을 삭제한다.

1. 실행 중인 광고·예약과 프로그램 종료 상태를 확인하고, 최신 설치본의 manifest와 변경 범위를 검증한다. 공식 Windows 설치 절차로 교체하고 현재 자동 시작 설정을 새 버전 경로에 반영한다.
2. 새 버전의 실행 경로·서버 상태·자동 시작과 공용 설정 보존을 확인한다. Chrome 순위 수집기를 사용하는 PC에서는 직전 버전 정리 전에 새 설치본의 공식 `install-chrome-rank-source-windows.ps1`로 읽기 전용 미리보기를 하고, 기존 Chrome 확장과 현재 프로그램 엔드포인트를 유지한 채 미리보기의 해시로 네이티브 연결기를 갱신한다. 등록 경로와 연결기 스크립트가 참조하는 실행 파일 모두 새 버전에 존재하는지 대조한다.
3. 이전에 활성화된 Chrome 수집기가 새 버전에 연결되는지 확인한 뒤 직전 버전의 정확한 설치 경로를 검증하고 제거한다. 수집이 진행 중이면 동일 소재·프로필·입찰가의 신선한 표본 2건이 서버에 저장되고 다음 입찰 결과가 네이버 조회와 일치하는지 확인한다. 운영 회차가 없거나 수집을 수동 중지한 경우에는 연결 경로 확인과 실측 대기를 기록한다. 기존 버전 제거 여부와 신형 연결 경로를 다시 확인한다.
4. 저장 설정·예약·실행 이력·자격증명·보고 자료는 각 데이터의 별도 처리 요청이 있을 때만 변경한다. 새 버전 적용이나 검증이 실패하면 기존 운영 복원을 먼저 수행하고 비정상 교체를 완료로 기록하지 않는다.
5. 바탕화면의 `키츠노드 광고 운영.lnk`는 Windows PowerShell(바로가기 실행에만 `-ExecutionPolicy RemoteSigned` 적용)로 설치 루트의 `open-admin.ps1`을 열고, 이 스크립트가 `current.json`으로 현재 설치본을 선택한다. 바로가기와 설치 루트의 `KitsnodeAdmin.ico`를 유지한다. 버전 교체와 이전 버전 정리 후 바로가기 대상·작업 폴더·아이콘 및 새 설치본의 공식 실행 미리보기를 확인한다.
