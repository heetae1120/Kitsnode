# 키츠노드 관리자 데스크톱

2026-12-01. 지정된 `kitsnode` 관리자 로그인, 위임 광고계정 선택, 요청사항·쇼핑 상품 설정 초안 저장을 연결했다. 실제 네이버·운영 DB에는 활성화하지 않았으며, 유니킴 계정 시험은 사용자 별도 지시 후 마지막에 진행한다.

## 시작 방식

`npm.cmd start --prefix desktop-admin`은 기본 비활성 화면을 연다. 실제 연결을 구성하려면 신뢰된 공개 설정 JSON의 절대 경로를 `KITS_ADMIN_CONFIG`에 명시해야 한다. 설정이 없으면 로그인·광고 조회를 자동으로 시도하지 않는다. 프로그램 시작만으로 자동입찰은 실행되지 않는다.

`admin-config.example.json`에는 서버 origin, 요청 origin, Supabase origin·프로젝트 ref·publishable 키와 지정 관리자 Auth UUID를 넣는다. 사용자명만으로 관리자 권한을 주지 않는다. 로컬 HTTPS에는 선택 필드 `serverCertificatePath`·`serverCertificateSha256` 쌍을 추가할 수 있다. SHA256은 인증서 DER 바이트 기준이며, 신뢰는 해당 localhost/127.0.0.1 서버에만 적용된다. Supabase TLS 신뢰나 OS 인증서 저장소는 변경하지 않는다.

네이버 API 인증정보·DB URL·비밀번호·service_role 키는 이 JSON이나 렌더러에 넣지 않는다. [Windows 설정 안내](../docs/autobid-windows-local-setup.md)의 준비 스크립트는 공개 설정과 Windows 사용자·기기에 암호화된 서버 인증정보를 분리해서 저장한다. 이 준비 작업은 네트워크 호출이나 DB 변경을 하지 않는다.

## 연결된 화면과 경계

- main 프로세스가 실제 인증 제공자와 서버를 호출한다. 렌더러에는 Node·직접 네트워크·임의 URL 호출 기능을 제공하지 않는다.
- 지정 관리자 UUID와 활성 관리자 원장·세션을 확인한다. 프로그램 인증과 네이버 운영 계정의 권한은 별개다.
- 로그인 후 사용 가능한 위임 광고계정만 표시한다. 계정 변경·로그아웃·지연 응답 시 이전 초안과 목록을 버린다.
- 캠페인→그룹→쇼핑 상품의 실제 계층 검증 후 설정 초안을 조회·저장한다. 조회한 상품 증명도 같은 연결·위임 세대로 DB에 저장한다.
- 요청사항·상품 저장의 generation과 토큰은 main에서만 보관하고, 같은 세션·계정·상품·버전에 묶어 저장 1회에만 사용한다.
- 화면의 설정 초안 저장은 입찰 시작·승인·실행이 아니다. 키워드 입찰 변경이나 보고서 전송도 이 IPC에서 제공하지 않는다.

## 비정상 종료 후 세션

명시적 설정 시작은 Electron 단일 인스턴스 잠금을 먼저 확보하고 `app.getPath('userData')/auth-state/session-journal.json`을 연다. 로그인·갱신 발급 전에 작업 ID·종류·확인 가능한 계정/세션 ID를 flush하고, 확인된 로그아웃까지 유지한다. 비밀번호·access token·refresh token은 기록하지 않는다.

강제 종료·기록 손상·저장 실패·미확인 철회가 있으면 재시작 후에도 로그인을 차단한다. 신뢰된 서버의 정확한 세션/발급 시도 확인을 받는 main 전용 복구만 허용한다. 실제 원격 복구 확인자는 아직 연결되지 않았으므로 원장 삭제나 다른 기기 세션 일괄 철회로 우회하지 않는다. Windows 디렉터리 fsync와 정전 시 내구성은 OS·저장 장치 보장에 따른다.

## 검증과 패키징

```powershell
npm.cmd test --prefix desktop-admin
npm.cmd run test:autobid:offline
npm.cmd run test:autobid:postgres
npm.cmd run test:autobid:package
```

브라우저 시험은 로컬 `KITS_PLAYWRIGHT_PATH`와 `KITS_CHROME_PATH`가 필요하다. 실제 Windows Chrome·Electron으로 합성 로그인·계정 전환·요청사항 저장·상품 설정·초안 폐기·로컬 HTTPS를 검증했다. PostgreSQL 시험은 새 로컬 클러스터만 만들고, 임의의 기존 DB URL을 사용하지 않는다.

패키징은 실행 파일의 명시적 목록만 복사한다. 실제 설정·개인키·암호화 비밀 파일·테스트·node_modules는 넣지 않는다. `test:autobid:package`는 `dist/verified/build-*/`에 별도 패키지를 만들어 이전 실행 파일을 덮어쓰지 않고 실행·메뉴 전환·종료를 검증한다. 설치 관리자·코드 서명·Windows 서비스·자동 시작은 아직 포함하지 않는다. 실행 중인 이전 앱도 자동 갱신되지 않는다.
