# 요청사항 서버·PostgREST 격리 시험

`bash tests/advertiser-request-postgrest/run-isolated.sh`는 임시 PostgreSQL, 로컬 전용 PostgREST와 합성 역할·광고주 데이터를 사용한다. `initdb`, `pg_ctl`, `psql`, `postgrest`, `curl`이 필요하며 기존 격리 DB 시험과 마찬가지로 Unix 소켓에 의존한다. 아직 Windows/WSL에서 실행해 검증하지 않았다. PostgreSQL은 임시 디렉터리의 Unix 소켓을 사용하고 PostgREST는 127.0.0.1의 임시 포트를 사용하며 실행 후 임시 인스턴스를 정리한다.

서버 assembly는 기존 활성 세션 검증기·운영자 allowlist와 PostgREST RPC 호출을 조합한다. 시험의 Auth `getUser` 응답과 세션·관리자·광고주·위임은 합성이다. PostgREST를 통하는 DB 트랜잭션과 역할별 RPC 권한, 모든 활성 관리자의 위임된 광고주 접근, 동시 재시도, 커밋 후 응답 유실, 위임 철회 경합을 검증한다. **실제 Supabase Auth나 실제 광고주 위임·연결과 결합한 시험은 아니다.**

`fixture.sql`의 RPC는 이 임시 DB에만 존재하며 애플리케이션의 요청사항 RPC 운영 마이그레이션이 아니다. 합성 함수는 진짜 운영 관리자 registry·광고주 연결·위임·세션 원장 및 서비스 역할 권한을 구현하거나 증명하지 않는다. 실제 운영 RPC에는 이 원천들의 트랜잭션 재검사와 별도의 보안 검토가 필요하다. Electron 앱의 실제 origin·세션 전달과 운영 프로세스 연결도 아직 없다. 서버 assembly는 기본 OFF이고 경로나 네이버 광고 전송에 마운트되지 않는다.
