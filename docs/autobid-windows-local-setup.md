# Windows 관리자 설정 준비

설정 준비는 실제 로그인·DB 변경·네이버 조회·입찰을 실행하지 않는다. 유니킴 계정 시험은 사용자의 별도 마지막 지시를 기다린다.

## 먼저 준비할 값

- 기존 키츠노드 Supabase 프로젝트 ref와 활성 `sb_publishable_` 공개 키
- 프로그램에 사용할 `kitsnode` 관리자 계정의 Auth 사용자 UUID
- 서버 전용 PostgreSQL 연결 URL: API URL이나 service_role 키와 다르다
- 네이버 `kitsnode` 운영 계정의 API 라이선스·비밀키·검색광고 고객 ID: 아직 준비하지 않았다면 이 세 항목은 비워 둘 수 있다

관리자 로그인 비밀번호는 준비 스크립트에 저장하지 않는다. 위임을 받을 운영 계정의 인증정보와 광고주별 계정 ID도 구분한다. 새 저장소의 스키마·DB 역할·관리자 원장 초기화가 운영 프로젝트에서 검토/적용되기 전에는 서버와 실제 로그인을 시작하지 않는다.

## 설정만 저장하기

```powershell
& "$env:USERPROFILE\kitsnode-autobid\scripts\configure-admin-windows.cmd"
```

이 명령은 PowerShell7을 찾아 로컬 입력창을 연다. Codex에 포함된 PowerShell7도 찾는다. 출력 폴더 기본값은 `%LOCALAPPDATA%\KitsnodeAdmin`이다.

| 파일 | 내용 |
|---|---|
| `admin-client.json` | 공개 프로젝트/서버 설정과 지정 관리자 UUID, 로컬 인증서 지문 |
| `admin-server.json` | 공개 서버 설정·경로, 자동 보관 삭제 기본 OFF |
| `server-secrets.clixml` | 현재 Windows 사용자·기기에 암호화된 DB URL·네이버 운영 계정 인증정보 |
| `localhost-certificate.pem` / `localhost-private-key.pem` | 해당 PC loopback 서버용 인증서·개인키 |

설정 폴더는 현재 Windows 사용자와 SYSTEM에만 접근 권한을 준다. 개인키는 이 제한된 폴더에 보관하며 인증서 저장소·전역 신뢰를 변경하지 않는다. 서버 인증정보는 Windows Export-Clixml/DPAPI로 보관하며 같은 사용자·기기에서만 복호화할 수 있다. 파일이나 비밀값을 채팅·GitHub·스크린샷에 올리지 않는다.

## 검토 후 시작하는 별도 단계

서버를 시작하기 전에 `scripts/check-admin-readiness-windows.cmd`로 저장된 DB 접속 정보와 스키마·관리자 원장·역할의 최소 준비 상태를 읽기 전용으로 확인한다. 상세 범위와 역할 설계의 제한은 [운영 연결 전 점검](autobid-operational-readiness.md)을 따른다. 이 명령은 로그인이나 광고 계정 호출을 하지 않으며 스키마·권한을 변경하지 않는다. 통과하더라도 실계정 시험이나 자동입찰을 시작하는 지시가 아니다.

이번 사용자는 자동입찰용 새 Supabase 프로젝트를 선택했다. [새 프로젝트 초기 설치](autobid-standalone-install.md)에 따라 먼저 기본 dry-run으로 확인한다. 기존 웹사이트용 스키마가 없다고 전체 마이그레이션을 일괄 적용하지 않는다. 현재 DB 연결에는 설치용 권한이 있으므로 프로그램 서버 자격증명으로 재사용하지 않는다.

승인된 초기 설치와 제한된 DB 로그인 역할 발급·DPAPI 저장은 완료했다. 서버 시작은 [활성 런타임 금고](autobid-runtime-credentials.md)를 필수로 사용하며, 설치용 DB 비밀번호로 대체 접속하지 않는다. 현재 관리자 원장은 OFF이므로 실제 서버·관리자 로그인·유니킴 시험을 시작하는 단계는 아니다.

설정 생성은 아래 명령을 자동 실행하지 않는다. 운영 스키마·권한·철회 복구를 검토한 후 별도 단계에서 사용한다.

```powershell
# 별도 PowerShell7에서 서버: 설정/조회/초안 저장만 제공, 자동입찰 OFF
pwsh -NoProfile -File "$env:USERPROFILE\kitsnode-autobid\scripts\start-admin-server-windows.ps1"

# 서버 준비 후 관리자 앱: 비밀번호는 앱에서만 입력
pwsh -NoProfile -File "$env:USERPROFILE\kitsnode-autobid\scripts\start-admin-desktop-windows.ps1"
```

서버는 `https://127.0.0.1:8790`을 사용하며 main 프로세스는 설정한 인증서 지문과 정상 TLS 호스트 검증을 모두 확인한다. Supabase의 공개 TLS 신뢰는 그대로 유지한다. Node.js는 우선 사용자 폴더의 준비된24.14.1을 사용한다.

실제 입찰 호스트·서비스 설치·자동 시작을 이 시작 스크립트에 연결하지 않았다. 상품 설정 초안 저장만으로 실행 규칙·광고주 승인이나 입찰이 시작되지 않는다. 실제 지표 수집, 순위 추정의 근거, 미확정 전송의 독립 확정 증빙과 Windows 장애 복구 검증도 별도로 필요하다.

## 격리 DB 검사

`npm.cmd run test:autobid:postgres`는 별도의 임시 클러스터만 사용한다. 이 PC에는 공식 EDB PostgreSQL17.12 바이너리의 SHA256을 검증해 준비했다. 기본 실행 경로는 `C:\Users\Public\kitsnode-autobid-test-tools\pgsql\bin`이며 다른 환경에서는 `KITS_POSTGRES_BIN`으로 명시한다. Windows 네이티브 initdb의 한글 경로 문제 때문에 테스트 바이너리와 데이터는 ASCII 경로를 사용한다. 시스템 서비스·전역 PATH를 등록하지 않는다.

운영 DB의 기존 상태를 보지 않고 전체 마이그레이션을 일괄 적용하지 않는다. 선택한 5개 신규 마이그레이션과 독립 bootstrap은 격리 검증 후 승인된 새 프로젝트에만 적용했다. 기존 웹사이트 DB를 변경한 것은 아니다.
