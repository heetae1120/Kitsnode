# 요청사항 generation v2 격리 종단 시험

`bash tests/advertiser-request-v2-e2e/run-isolated.sh`는 임시 PostgreSQL과 127.0.0.1의 실제 PostgREST를 시작한다. `initdb`, `pg_ctl`, `psql`, `postgrest`, `curl`이 필요하다. Unix 소켓을 사용하며 Windows/WSL은 아직 검증하지 않았다.

데스크톱 IPC handler → 주입된 HTTP 요청 경계 → 기존 활성 세션 검사기·운영자 allowlist → Supabase/PostgREST 클라이언트 → **실제 격리 v2 SQL과 연결 해제 trigger**를 연결해 시험한다. Electron 창 자체와 실제 네트워크 서버는 시작하지 않는다. Auth의 `getUser`는 합성 응답이고 서버·클라이언트 인증 및 광고주 위임 행도 일회용 테스트 데이터다. 테스트 실행 중에만 격리 v2 RPC에 service-role grant와 합성 위임을 설정한다.

최초 읽기 generation은 메인 프로세스에만 머물며 렌더러로 반환되지 않는다. 같은 operation ID·revision·payload를 연결 해제 후 revision을 되돌려 재연결하거나 동일 UUID를 삭제·재생성한 뒤 다시 보내도 거부되는지 확인한다. 다시 읽고 새 generation으로 저장하면 성공한다. 필수 세션 변경 구독 콜백이 발생하면 기존 proof가 무효화되어 HTTP 전송 전 차단되는 것도 확인한다. 위임 철회, 세션 만료 및 anon/v1 RPC 직접 접근 차단도 확인한다.

`advertiser-request-http.mjs`의 읽기 응답은 `{ok:true,revision,generation,preferences}`이며 저장 JSON은 `{action:'save',scopeId,operationId,expectedRevision,generation,preferences}`다. 데스크톱은 검증된 읽기 결과의 generation을 같은 scope·사용자·세션·토큰 및 revision에 묶어 메인 프로세스에 보관하고, 저장할 때만 서버에 넣는다. 렌더러가 actor/session/generation을 권한으로 지정하지 않는다.

이는 운영 RPC 배포나 실제 Supabase Auth·네이버 계정 연결 검증이 아니다. candidate SQL은 실제 운영 위임 원천이 미확정이라 기본 거부이며 서비스 권한도 없다. 테스트 전용 grant나 합성 위임을 운영에 적용하지 않는다.
