# Synthetic Supabase Auth OIDC experiment

This disposable test runs the real self-hosted Supabase Auth image `v2.198.0` and Postgres image `17.12.0.000` with a local synthetic OIDC provider. It does not connect to hosted Supabase, Naver, the production database, or real customer data.

With Docker Desktop running, OpenSSL available, and Docker images `public.ecr.aws/supabase/gotrue:v2.198.0`, `public.ecr.aws/supabase/postgres:17.12.0.000`, and `node:24-alpine` already present, run from the repository root:

```sh
sh tests/fixtures/supabase-oidc-isolated/run.sh
```

The script uses an internal-only Docker network on `198.18.231.0/24` (reserved benchmarking range; choose an unused range if it conflicts). This avoids the private-IP rejection in the tested Auth build without opening the fake provider to an external network. It creates fresh synthetic signing keys, a short-lived TLS certificate and local JWT secret, then deletes its containers, network, and temporary files on exit. It does not retain tokens, certificates, DB contents or logs. Image acquisition, if needed, is a separate explicit step; the script never pulls images itself.

The four isolated cases assert:

- `verified`: a synthetic ID token with email and `email_verified=true` produces a session and stores the email in both `auth.users` and `auth.identities`, even though the application consent table does not exist.
- `userinfo_only`: an ID token without email plus a userinfo response with email produces a session with no stored email; the provider's userinfo endpoint was not called. Requested scopes include `openid profile email`.
- `userinfo_no_email_scope`: the same userinfo-only case using `openid profile` succeeds with no userinfo request and no stored email. The fake provider checks the actual authorization request contains those scopes and omits `email`.
- `unverified`: an ID token with email and `email_verified=false` is rejected with `provider_email_needs_verification`, but an unconfirmed user and identity containing the email still exist in this isolated database.

These results are specific to this Auth image, provider settings (`email_optional=true`), and synthetic responses. They do not establish the installed production Auth version, production provider configuration, real Naver ID-token claims, userinfo behavior, or legal consent sufficiency. Naver's actual account, callbacks and production services were not tested. The test does not exercise application-specific consent triggers or the member profile flow.
