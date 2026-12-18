# 광고주 어드민 로컬 백엔드

키츠노드와 광고주 어드민이 **동일한 Supabase Auth 사용자**를 사용하고, 어드민의 회사·직원 가입과 권한은 별도 소속 정보로 관리하는 개발용 구현이다. 같은 Auth 계정으로 로그인했다고 기존 회사의 정보나 광고에 접근할 수 없다. 기존 사용자가 회사 생성이나 초대 수락을 통해 어드민에 명시적으로 참여해야 하며 광고는 해당 회사와 승인된 광고 계정 연결 및 역할이 별도로 필요하다. `local-runtime.mjs`는 loopback에서만 실행되고 운영 배포를 거부한다. 실제 서비스는 아직 연결되지 않았고, 기존 운영 Supabase에는 SQL을 적용하지 않았다.

- 회사 생성 및 목록, 회사 관리자의 직원 초대 URL 발급, 인증된 이메일의 1회 수락, 구성원 조회·역할·상태·세부 권한 변경.
- 관리자가 Customer ID를 등록하면 **승인 대기 요청만 생성**. 고객번호를 안다고 권한을 부여하지 않는다. 실제 소유·위임 검증, 연결 승인 및 광고 데이터 조회는 아직 제공하지 않는다.
- 초대 링크는 토큰을 URL fragment로 전달한다. 링크가 API 응답에 한 번만 나타나므로 관리자가 직원에게 직접 공유해야 한다. 메일은 자동 발송하지 않는다. 사용자가 별도 이메일 인증 페이지로 이동하면 브라우저가 초대 정보를 `sessionStorage`에 보관하거나 원래 링크를 다시 열어야 한다.
- 서버는 키츠노드와 공유하는 Supabase Auth의 `getUser`로 토큰·인증 이메일을 확인한다. 로그인 자체는 소속이나 권한이 아니다. 회사 역할·상태는 DB에서 재조회하며, 회사별 분리와 마지막 활성 관리자 보호를 트랜잭션으로 처리한다. 초대 토큰은 해시만 저장하고 성공한 주요 변경은 감사 이벤트를 기록한다.

## API

모든 API는 `Authorization: Bearer <광고주 Auth 액세스 토큰>`과 허용된 `Origin`이 필요하다. JSON 실패 응답은 `{ok:false,code}`다.

| 메서드 및 경로 | 입력 | 성공 응답 |
|---|---|---|
| GET /companies | 없음 | `{ok:true,companies:[{id,name,role,...}]}` |
| POST /companies | `{name}` | `{ok:true,companyId,status}` |
| GET /companies/:id/members | 없음 | `{ok:true,members:[...]}` |
| POST /companies/:id/invitations | `{email,role}` | `{ok:true,invitationId,inviteUrl,expiresAt}` |
| POST /invitations/accept | `{inviteToken}` | `{ok:true,companyId}` |
| PATCH /companies/:id/members/:userId | `{role,status,canReadAds,canReadInventory,canEditInventory,canEditSharedCalendar}` | `{ok:true}` |
| GET /companies/:id/ad-requests | 없음 | `{ok:true,requests:[...]}` |
| POST /companies/:id/ad-requests | `{customerId}` 숫자 문자열 | `{ok:true,requestId,status:'pending'}` |

역할은 `owner`, `ads`, `inventory`, `viewer`; 소속 상태는 `active`, `suspended`, `removed`다. 초대·직원 조회·권한 변경·광고 연결 신청은 활성 회사의 활성 `owner`만 가능하다. 조회 전용 직원에게 편집 권한은 줄 수 없다.

## 개발 실행

운영 Auth를 모방하는 격리된 로컬 Supabase 스택에서 `docs/advertiser-admin/permissions-schema-review.sql`과 `advertiser-admin-server/account-request-review.sql` 순서로 적용한다. 이 파일들은 개발 검토용이며 운영 마이그레이션이 아니다. 그 로컬 스택의 Auth URL, **공개용** anon/publishable key, 동일 로컬 DB 연결 URL을 환경변수로 전달한다. 운영 구조에서 Auth는 공유하지만 이 런타임은 안전을 위해 실제 운영 프로젝트에 연결할 수 없다. 비밀 키를 브라우저로 내보내거나 Git에 저장하지 않는다.

```sh
ADMIN_RUNTIME_MODE=local \
ADMIN_AUTH_URL=http://127.0.0.1:54321 \
ADMIN_AUTH_PUBLISHABLE_KEY='<local-publishable-or-anon-key>' \
ADMIN_DATABASE_URL='postgresql://postgres:<local-password>@127.0.0.1:54322/postgres' \
ADMIN_ALLOWED_ORIGIN=http://127.0.0.1:4178 \
ADMIN_INVITE_URL=http://127.0.0.1:4178/ \
node advertiser-admin-server/local-runtime.mjs
```

기본 주소는 `http://127.0.0.1:8787`이며 `ADMIN_PORT`로 변경한다. 서버는 로컬 Auth/DB 주소, 로컬 브라우저 origin, 일치하는 초대 URL만 허용하고 service-role/secret key와 production 모드를 거부한다. 공유 저장소에 접속 정보나 `.env` 파일을 커밋하지 않는다. 로컬 프로세스의 요청 제한기는 단일 프로세스 테스트용이므로 운영에서는 공유 저장소 기반 제한·TLS·비밀 관리·보안 검토·감사·모니터링이 필요하다.

## 검증

```sh
node --test advertiser-admin-server/membership.test.mjs advertiser-admin-server/local-runtime.test.mjs
```

실제 PostgreSQL 트랜잭션 통합 테스트는 **폐기 가능한 로컬 DB**에서 실행한다. 다음은 비어 있는 테스트 DB에 실제 Supabase Auth 대신 `auth.users`와 `auth.uid()`의 최소 모형을 구성하는 예시다. 테스트 전용 사용자와 자료가 삽입되므로 기존 DB에서는 실행하지 않는다.

```sh
# DB를 따로 생성한 뒤 아래 URL을 그 로컬 DB로 지정한다.
export ADMIN_TEST_DATABASE_URL='postgresql://<local-user>@127.0.0.1:56437/<disposable-db>'
psql "$ADMIN_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -c "create role anon; create role authenticated; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql stable as 'select null::uuid';"
psql "$ADMIN_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f docs/advertiser-admin/permissions-schema-review.sql
psql "$ADMIN_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f advertiser-admin-server/account-request-review.sql
node advertiser-admin-server/tests/postgres-integration.mjs
```

통합 테스트는 로컬 호스트 이외의 DB 접속과 production 실행을 거부한다. `auth.users` 모형은 JWT 검증 테스트가 아니며, 실제 Supabase Auth 세션·이메일 인증·RLS·권한 회수의 종단 간 검증은 별도로 필요하다.
