# 광고주 어드민 로컬 백엔드

어드민 전용 Supabase Auth와 회사·직원 가입 및 권한을 위한 개발용 구현이다. 키츠노드와 인증 및 DB를 분리하는 구성으로 변경 예정이며 운영 연결은 구현되지 않았다. 어드민 계정으로 로그인했다고 기존 회사의 정보나 광고에 접근할 수 없다. 기존 사용자가 회사 생성이나 초대 수락을 통해 어드민에 명시적으로 참여해야 하며 광고는 해당 회사와 승인된 광고 계정 연결 및 역할이 별도로 필요하다. `local-runtime.mjs`는 loopback에서만 실행되고 운영 배포를 거부한다. 실제 서비스는 아직 연결되지 않았고, 기존 운영 Supabase에는 SQL을 적용하지 않았다.

- 회사 생성 및 목록, 회사 관리자의 직원 초대 URL 발급, 인증된 이메일의 1회 수락, 구성원 조회·역할·상태·세부 권한 변경.
- 관리자가 Customer ID를 등록하면 **승인 대기 요청만 생성**. 고객번호를 안다고 권한을 부여하지 않는다. 실제 소유·위임 검증, 연결 승인 및 광고 데이터 조회는 아직 제공하지 않는다.
- 초대 링크는 토큰을 URL fragment로 전달한다. 링크가 API 응답에 한 번만 나타나므로 관리자가 직원에게 직접 공유해야 한다. 메일은 자동 발송하지 않는다. 사용자가 별도 이메일 인증 페이지로 이동하면 브라우저가 초대 정보를 `sessionStorage`에 보관하거나 원래 링크를 다시 열어야 한다.
- 서버는 어드민 전용 Supabase Auth의 `getUser`로 토큰·인증 이메일을 확인한다. 로그인 자체는 소속이나 권한이 아니다. 회사 역할·상태는 DB에서 재조회하며, 회사별 분리와 마지막 활성 관리자 보호를 트랜잭션으로 처리한다. 초대 토큰은 해시만 저장하고 성공한 주요 변경은 감사 이벤트를 기록한다.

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

운영 Auth를 모방하는 격리된 로컬 Supabase 스택에서 `docs/advertiser-admin/permissions-schema-review.sql`과 `advertiser-admin-server/account-request-review.sql` 순서로 적용한다. 이 파일들은 개발 검토용이며 운영 마이그레이션이 아니다. 그 로컬 스택의 Auth URL, **공개용** anon/publishable key, 동일 로컬 DB 연결 URL을 환경변수로 전달한다. 어드민 Auth는 키츠노드 Auth와 분리할 예정이며 이 런타임은 안전을 위해 실제 운영 프로젝트에 연결할 수 없다. 비밀 키를 브라우저로 내보내거나 Git에 저장하지 않는다.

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

## 광고 계정 승인 후보

`approval.mjs`는 **아직 어떤 HTTP 서버에도 마운트되지 않은 검토용 후보**다. 운영자의 신원·권한 검증기와 신청 회사의 실제 소유·위임 증거 검증기를 신뢰된 서버 의존성으로 제공해야 한다. 계정 ID나 입력값만을 증거로 사용하는 구현은 허용하지 않는다. 현재 검증기는 제공되어 있지 않아 실사용할 수 없다.

후보는 운영자 인증을 다시 확인하고, 활성 회사·신청자의 활성 관리자 소속과 원본 계정의 활성·읽기 상태·Customer ID·위임 만료, 증거에 바인딩된 요청·회사·계정·revision·generation·만료를 검사한다. 통과한 경우 매핑·증거 참조·신청 상태·감사를 하나의 트랜잭션으로 기록하며 동일 계정을 여러 회사에 동시에 승인하지 않는다. 연결 회수는 어드민 매핑만 철회한다. 향후 재승인 정책은 아직 구현하지 않았다.

운영 연결 전에 광고 조회 쪽에서 **증거의 만료와 실제 원본 revision·generation 및 접근 상태**를 매번 재검증하고, 수집 데이터의 binding fingerprint를 검증해야 한다. 또한 운영자 권한·증거 취소·신청자 소속·시간 경과·동시성·회수 상황의 종단 간 테스트와 운영용 SQL/RLS/보안 검토가 필요하다. 로컬 실행기에도 광고 조회와 승인 기능은 연결되어 있지 않다.

승인 후보를 실제 PostgreSQL 모형으로 검증하려면 위의 폐기 가능한 새 DB 초기화와 두 검토 SQL 적용 뒤, 아래를 실행한다. 테스트가 `kitsnode_autobid_admin` **모의 스키마를 생성하므로 실제 자동입찰 스키마가 있는 DB는 거부**한다.

```sh
psql "$ADMIN_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f advertiser-admin-server/approval-review.sql
node --test advertiser-admin-server/approval.test.mjs
node advertiser-admin-server/tests/postgres-approval-integration.mjs
```

## 운영 서버와 RLS 실험 상태

`production-runtime.mjs`는 운영 배포가 아닌 안전장치 스캐폴드다. HTTPS 출처, 검증된 DB TLS, 비우회 DB 역할, 외부에서 주입한 RLS 정책 검증기와 공유 요청 제한기가 없으면 실행을 거부한다. 광고 조회는 기본적으로 꺼져 있고 원본 바인딩 지문 및 승인 검증 의존성을 별도로 연결해야 한다. 운영자 승인 API는 마운트되지 않았다. 이 요구사항을 통과시키는 실제 운영 설정·검증기는 아직 없다.

`rls-context-candidate.mjs`와 `tests/rls-context-postgres.mjs`는 요청자별 DB 트랜잭션 문맥, 회사 간 차단, 커넥션 풀 재사용과 권한 회수를 검증하기 위한 **로컬 실험**이다. 현재 회원·광고 서비스에 연결되어 있지 않으며, 운영 Supabase의 JWT·쓰기 정책·역할 권한이 검증된 것은 아니다. 실제 서비스에 연결하려면 회사별 정책과 신뢰된 요청자 문맥을 연결하고 실제 Auth 및 DB 역할로 종단 간 검증해야 한다.


## 요청자별 RLS 및 상품별 지문 추가 검증 상태

회원 서비스에 서버가 검증한 사용자 ID를 트랜잭션 RLS 문맥으로 전달하는 주입 경로를 추가했다. 빈 로컬 PostgreSQL의 제한적 시험 정책으로 회사 A/B 목록 분리, 타 회사 연결 신청 및 직접 쓰기 차단, 정상 연결 신청과 소속 해제 후 차단을 확인했다. 이 정책은 회사 행 잠금 시험을 위해 넓은 UPDATE 권한을 포함하며 최소권한 운영 정책이 아니다. 최초 회사 생성, 초대 수락, 타 직원 목록 및 권한 변경도 구현하지 않았다. 운영 서버의 정책 확인 콜백도 실제 정책 검사 구현 전이며 운영 격리를 보장하지 않는다.

원본 자동입찰 성과 지문은 계정 단위가 아니라 상품·캠페인·광고그룹 및 위임·권한 세대에 묶인다. `ads-product-binding.mjs`는 원본 산식의 검토용 후보이며 실제 Supabase 행 및 원본 lifecycle·위임 상태와 종단 간 대조하지 않았다. 기존 계정 단위 지문 조회는 정확하지 않아 `production-runtime.mjs`는 광고 활성화 요청을 무조건 거부한다. 운영자 권한·소유/위임 증거 검증과 상품별 조회 경로의 실제 연결도 남아 있다.

분리 프로젝트 결정에 따라 `approval.mjs`는 두 DB를 같은 트랜잭션으로 잠그는 이전 가정 때문에 사용하면 안 된다. 소유·위임 증거와 원본 권한의 서버 간 검증·회수·재시도 프로토콜을 별도로 구현하고 검증하기 전에는 미마운트로 유지한다.

`tests/write-routines-review.sql`과 `tests/write-routines-postgres.mjs`는 회사 생성·초대·직원 권한 변경을 빈 로컬 PostgreSQL에서만 시험하는 별도 후보이다. 고정 search_path와 서버 전용 함수 호출을 사용하지만, 권한 판단은 SECURITY DEFINER 함수 내부에 있으며 시험 함수 소유자는 superuser다. 운영용 RLS 정책이나 운영 마이그레이션이 아니고 최소 권한 함수 소유자·실제 Auth 검증 및 HTTP 연결은 아직 없다.
