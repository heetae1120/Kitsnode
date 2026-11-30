#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
DB="kits-naver-profile-test-$$"
trap 'docker rm -f "$DB" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$DB" --network none -e POSTGRES_PASSWORD=test-only -e POSTGRES_DB=postgres public.ecr.aws/supabase/postgres:17.12.0.000 postgres -D /etc/postgresql -c listen_addresses='' >/dev/null
ready=0
for i in $(seq 1 60); do if docker logs "$DB" 2>&1 | grep -q "PostgreSQL init process complete; ready for start up" && docker exec "$DB" psql -U supabase_admin -d postgres -Atqc 'select 1' 2>/dev/null | grep -qx 1; then ready=1; break; fi; sleep 1; done
[ "$ready" = 1 ] || exit 1
docker exec "$DB" createdb -U supabase_admin -T template0 naver_profile_test
docker exec -i "$DB" psql -v ON_ERROR_STOP=1 -U supabase_admin -d naver_profile_test < "$ROOT/tests/sql/naver-profile-fixture.sql"
docker exec -i "$DB" psql -v ON_ERROR_STOP=1 -U supabase_admin -d naver_profile_test < "$ROOT/supabase/migrations/20261130085539_naver_member_profile.sql"
docker exec -i "$DB" psql -v ON_ERROR_STOP=1 -U supabase_admin -d naver_profile_test < "$ROOT/tests/sql/naver-profile-assert.sql"
