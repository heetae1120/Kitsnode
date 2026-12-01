#!/bin/sh
# Disposable GoTrue + PostgreSQL. Never connects to hosted auth.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
prefix="autobid-auth-e2e-$$"; net="$prefix-net"; db="$prefix-db"; auth="$prefix-auth"
cleanup(){ docker stop "$auth" "$db" >/dev/null 2>&1 || :; docker network rm "$net" >/dev/null 2>&1 || :; }
trap cleanup EXIT HUP INT TERM
for img in public.ecr.aws/supabase/gotrue:v2.198.0 public.ecr.aws/supabase/postgres:17.12.0.000; do docker image inspect "$img" >/dev/null; done
docker network create "$net" >/dev/null
docker run --rm -d --name "$db" --network "$net" --network-alias db --memory 768m -e POSTGRES_PASSWORD=local-only-password -e POSTGRES_DB=postgres public.ecr.aws/supabase/postgres:17.12.0.000 postgres -D /etc/postgresql -c listen_addresses='*' >/dev/null
ready=0
for i in $(seq 1 90); do if docker exec -e PGPASSWORD=local-only-password "$db" psql -h db -U supabase_admin -d postgres -Atqc 'select 1' 2>/dev/null | grep -qx 1; then ready=1; break; fi; sleep 1; done
[ "$ready" = 1 ] || { echo 'Disposable PostgreSQL unavailable' >&2; exit 1; }
docker run --rm -d --name "$auth" --network "$net" --network-alias auth -p 127.0.0.1::9999 \
 -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://auth:9999 \
 -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL='postgres://supabase_admin:local-only-password@db:5432/postgres?sslmode=disable' \
 -e GOTRUE_SITE_URL=http://localhost -e GOTRUE_JWT_SECRET=local-test-only-secret-key-at-least-thirty-two-characters -e GOTRUE_JWT_EXP=3600 -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
 -e GOTRUE_DISABLE_SIGNUP=false -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true public.ecr.aws/supabase/gotrue:v2.198.0 >/dev/null
ready=0
for i in $(seq 1 60); do if docker exec "$db" curl -fsS http://auth:9999/health >/dev/null 2>&1; then ready=1;break;fi;sleep 1;done
[ "$ready" = 1 ] || { echo 'Disposable GoTrue unavailable' >&2; exit 1; }
port=$(docker port "$auth" 9999/tcp | sed -n 's/.*:\([0-9]*\)$/\1/p' | head -1)
[ -n "$port" ] || exit 1
docker exec -i "$db" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create schema kitsnode_ads_private;
create schema kitsnode_member_private;
create table kitsnode_ads_private.connections(id uuid primary key,user_id uuid not null,status text not null,revision bigint not null,customer_id text);
create table kitsnode_member_private.deletion_access_blocks(subject_id uuid,request_id uuid);
SQL
for f in supabase/migrations/20261130031339_autobid_admin_timetable_mock.sql supabase/migrations/20261130031733_autobid_timetable_lock_nowait.sql; do docker exec -i "$db" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < "$root/$f" >/dev/null; done
for f in tests/autobid-integration/formal-worker.review.sql tests/autobid-integration/consent.review.sql tests/autobid-consent-integration/member-consent.review.sql; do docker exec -i -e PGOPTIONS='-c kits.autobid_isolated_fixture=yes' "$db" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < "$root/$f" >/dev/null; done
AUTOBID_AUTH_URL="http://127.0.0.1:$port" AUTOBID_AUTH_DB="$db" node --test "$root/tests/autobid-auth-integration/e2e-consent.test.mjs"
