# 지정 관리자 인증과 위임 광고계정 API 구성

2026-12-01. `kitsnode` 프로그램 관리자, 네이버 운영 계정, 광고주 고객 ID를 분리한다. 실제 유니킴 계정은 사용자 지시 전까지 조회하거나 변경하지 않는다.

## 구성과 신뢰 경계

`createAutobidAdminService`는 기본 비활성인 Request→Response 처리기다. 네트워크 리스너를 만들거나 기존 `keyword-api/server.mjs`에 자동 등록하지 않는다.

실제 Supabase 클라이언트를 연결할 때는 `createAutobidAdminSupabaseService`를 사용한다. `autobid-admin-supabase-authority.mjs`가 기존 Auth `getUser`, 서비스 전용 `kits_invite_active_session`, `kits_operator_registry_snapshot`을 연결한다. 준비된 관리자 원장의 구성원·버전과 정확한 활성 세션을 전후 확인하고, 원장 버전·구성원에서 결정적 generation을 생성한다. 원장 준비·활성화나 새 사용자를 자동 등록하지 않으며, 미등록·미준비 상태는 거부한다. 여러 읽기 호출은 단일 DB 트랜잭션이 아니므로 실제 변경 경로의 원자적 권한 검사 대용으로 사용할 수 없다.

- `/api/admin/session`: POST `{}`와 발급된 Bearer 토큰으로 서버가 확인한 관리자·세션 판정만 반환한다. 화면에서 actor/session ID를 선택하지 않는다.
- `/api/admin/catalog`: POST로 작업·내부 연결 ID·필요한 캠페인/그룹 ID를 받는다. 중앙 운영 계정 API 키와 대상 고객 ID는 서버 저장소에서만 읽는다. 입찰 시작·쓰기 API는 이 처리기에 없다.
- 신뢰된 `trustedAdminActorId`는 지정 `kitsnode` 프로그램 계정의 Auth UUID다. 네이버 고객 ID·로그인 이름과 혼용하지 않는다.
- `verifySession`은 토큰의 진위와 현재 세션을 확인하고 검증된 `{id,sessionId,expiresAtMs}`를 반환한다. `administratorState`는 신뢰된 관리자 원장의 활성 상태와 변경 때마다 바뀌는 generation UUID를 읽는다. 비동기 원장 확인이 끝난 시점에도 만료를 재확인하며, 전후 판정이 바뀌거나 대기 중 토큰이 만료되면 카탈로그 데이터를 반환하지 않는다.
- `allowRequest`는 공유 서버 저장소에 기초한 사용자별 호출 제한을 적용해야 한다. 프로세스 메모리만으로 전체 서버 제한을 보장하지 않는다.
- `authorize`, `resolveConnection`은 실제 연결·위임·세션·관리자 상태를 다시 확인한다. API 조회 성공 자체를 키츠노드 위임 근거로 저장하지 않는다.
- `getOperatorCredentials`는 중앙 비밀 저장소에서 운영 계정의 `{apiKey,secretKey,principalCustomerId}`를 가져온다. 클라이언트나 광고주 식별자로 키를 선택하지 않는다.

`desktop-admin/admin-session-client.cjs`는 신뢰된 서버 주소·요청 origin과 명시적 transport로 구성한다. Supabase 제공자의 `verifyAdminSession`에 연결하며, 정확한 관리자·세션에 대한 성공 응답만 허용한다. API 인증정보·비밀번호·토큰은 서버 공개 응답에 포함되지 않는다. 현재 실제 Auth 이메일 로그인에서 지정 관리자 UUID를 확인하는 구조이며, `kitsnode`라는 이름의 별도 사용자명 로그인 해석은 구현하지 않았다.

## 합성 검증

로그인 제공자→main 확인 클라이언트→관리자 HTTP 세션 검증, HTTP 카탈로그→네이버 위임 계정 해석→대상 GET을 인메모리 transport로 함께 검증한다. 관리자 철회·다른 세션·조회 중 권한 세대 변경·키/계정 주입·중복 JSON 이름·과대 응답을 포함한다. 실제 네트워크나 계정 자격증명은 사용하지 않는다.

```powershell
npm.cmd test
npm.cmd run test:autobid:offline
npm.cmd test --prefix desktop-admin
```

`test:autobid:offline`은 루트 기본 시험에 포함되지 않았던 자동입찰 MJS와 데스크톱 CJS 시험을 함께 실행한다. 브라우저/Electron 시험은 별도의 로컬 Playwright 경로와 Windows Chrome 경로가 있어야 실행되며, 없으면 건너뛴다. PostgreSQL 격리 시험은 이 명령에 포함되지 않는다.

### 이번 Windows 검증 결과

- Node.js `24.14.1`, 기본 `npm.cmd test`: **531 통과**.
- `npm.cmd run test:autobid:offline`: **238 통과, 1 건너뜀, 실패 없음**. 로컬 Playwright 경로와 Windows Chrome 경로를 해당 프로세스에만 설정해 Chromium 2건·Electron 2건도 실제 실행했다. 건너뛴 1건은 Windows 개발자 모드가 필요할 수 있는 패키징 심볼릭 링크 시험이다. 서버의 마지막 원장/RPC 확인을 기다리는 동안 토큰이 만료되는 경우도 회귀 시험으로 포함했다.
- `npm.cmd run typecheck`: 통과.
- 기본 테스트에서 제외되는 보고서·관리자 화면 TSX 시험 3개 파일: **8 통과**.
- 관련 기존 네이버 계정 해석·조회 시험과 위임 카탈로그 시험: **29 통과**. 실제 네이버 응답 검증은 포함하지 않는다.
- 운영 DB 쿼리·격리 PostgreSQL 경합 시험·Windows 설치/자동 시작은 수행하지 않았다. 현재 Docker 엔진이 실행되지 않고 사용할 수 있는 WSL 배포 환경도 확인하지 못했다.

## 아직 운영에 연결하지 않은 부분

실제 지정 관리자 UUID와 배포 주소·운영 계정의 API 발급값을 코드나 문서에 임의로 넣지 않았다. 기존 앱의 기본 인증·광고주 요청 IPC도 활성화하지 않았다. 영속 철회 복구, 실제 연결/위임 원장과 비밀 저장소, 설정 저장·예산/전송 의도 단일 원장·실행 중지·보고서·Windows 서비스 검증이 남아 있다. 생성한 처리기나 합성 시험 통과를 운영 가능한 프로그램 완료로 간주하지 않는다.
