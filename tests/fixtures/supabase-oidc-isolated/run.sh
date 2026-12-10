#!/bin/sh
# Self-contained synthetic test. No hosted Supabase, Naver or customer data.
set -eu
HERE=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
TMP=$(mktemp -d "${TMPDIR:-/tmp}/kits-oidc.XXXXXX")
P="kits-oidc-$$"; N="$P-net"; DB="$P-db"; AUTH="$P-auth"; IDP="$P-idp"; RUN="$P-run"
cleanup_containers(){ docker rm -f "$RUN" "$IDP" "$AUTH" "$DB" >/dev/null 2>&1 || :; }
cleanup(){ cleanup_containers; docker network rm "$N" >/dev/null 2>&1 || :; rm -rf "$TMP"; }
trap cleanup EXIT HUP INT TERM
for img in node:24-alpine public.ecr.aws/supabase/gotrue:v2.198.0 public.ecr.aws/supabase/postgres:17.12.0.000; do
 docker image inspect "$img" >/dev/null 2>&1 || { echo "Missing test image: $img" >&2; exit 1; }
done
cp "$HERE/provider.cjs" "$HERE/runner.cjs" "$TMP/"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TMP/key.pem" -out "$TMP/cert.pem" -days 1 -subj '/CN=provider' -addext 'subjectAltName=DNS:provider' >/dev/null 2>&1
LOCAL_JWT_SECRET=$(openssl rand -hex 32)
# RFC 2544 benchmark subnet remains internal to Docker. GoTrue rejects private IPs.
docker network create --internal --subnet 198.18.231.0/24 "$N" >/dev/null
for scenario in verified userinfo_only userinfo_no_email_scope unverified; do
 cleanup_containers
 docker run -d --name "$DB" --network "$N" --network-alias db --memory 768m -e POSTGRES_PASSWORD=synthetic-local-only -e POSTGRES_DB=postgres public.ecr.aws/supabase/postgres:17.12.0.000 postgres -D /etc/postgresql -c listen_addresses='*' >/dev/null
 ready=0
 for i in $(seq 1 90); do if docker exec -e PGPASSWORD=synthetic-local-only "$DB" psql -h db -U supabase_admin -d postgres -Atqc 'select 1' 2>/dev/null | grep -qx 1; then ready=1; break; fi; sleep 1; done
 [ "$ready" = 1 ] || { echo 'Local DB startup failed' >&2; exit 1; }
 docker run -d --name "$IDP" --network "$N" --network-alias provider -e OIDC_SCENARIO="$scenario" -v "$TMP:/app:ro" node:24-alpine node /app/provider.cjs >/dev/null
 docker run -d --name "$AUTH" --network "$N" --network-alias auth -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://auth:9999 -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL='postgres://supabase_admin:synthetic-local-only@db:5432/postgres?sslmode=disable' -e GOTRUE_SITE_URL=http://localhost -e GOTRUE_URI_ALLOW_LIST='http://localhost/**' -e GOTRUE_JWT_SECRET="$LOCAL_JWT_SECRET" -e GOTRUE_JWT_EXP=3600 -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_DISABLE_SIGNUP=false -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=false -e SSL_CERT_FILE=/app/cert.pem -e GOTRUE_CUSTOM_OAUTH_ENABLED=true -v "$TMP:/app:ro" public.ecr.aws/supabase/gotrue:v2.198.0 >/dev/null
 ready=0
 for i in $(seq 1 40); do if docker exec "$DB" curl -fsS http://auth:9999/health >/dev/null 2>&1; then ready=1;break;fi;sleep 1;done
 [ "$ready" = 1 ] || { echo 'Local Auth startup failed' >&2; exit 1; }
 docker run --rm --name "$RUN" --network "$N" -e LOCAL_JWT_SECRET="$LOCAL_JWT_SECRET" -e OIDC_SCENARIO="$scenario" -e NODE_EXTRA_CA_CERTS=/app/cert.pem -v "$TMP:/app:ro" node:24-alpine node /app/runner.cjs
 case "$scenario" in
  verified) sql="select count(*)=1 from auth.users u join auth.identities i on i.user_id=u.id where u.email='synthetic-oidc@example.test' and i.identity_data->>'email'='synthetic-oidc@example.test' and u.email_confirmed_at is not null and to_regclass('public.kitsnode_member_consents') is null";;
  userinfo_only|userinfo_no_email_scope) sql="select count(*)=1 from auth.users u join auth.identities i on i.user_id=u.id where u.email is null and i.identity_data->>'email' is null and u.email_confirmed_at is null";;
  unverified) sql="select count(*)=1 from auth.users u join auth.identities i on i.user_id=u.id where u.email='synthetic-oidc@example.test' and i.identity_data->>'email'='synthetic-oidc@example.test' and u.email_confirmed_at is null";;
 esac
 [ "$(docker exec "$DB" psql -U supabase_admin -d postgres -tAc "$sql")" = t ] || { echo "Storage assertion failed: $scenario" >&2; exit 1; }
 if docker logs "$IDP" 2>&1 | grep -q userinfo-called; then echo "Unexpected userinfo call: $scenario" >&2; exit 1; fi
 echo "$scenario: passed"
done
