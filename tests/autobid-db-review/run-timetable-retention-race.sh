#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-timetable-retention.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || true; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56555 -k $dir -c listen_addresses= -c deadlock_timeout=100ms" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56555 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/fixtures/autobid-live-review/mock-withdraw-disconnect-base.sql"
psqlx -c "create role anon;create role authenticated;create role service_role;create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz;alter table kitsnode_ads_private.connections add column customer_id text;"
head -26 "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION kitsnode_member_private.assert_ads_operator\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
psqlx -f "$root/supabase/migrations/20261130031339_autobid_admin_timetable_mock.sql"
psqlx -f "$root/supabase/migrations/20261130031733_autobid_timetable_lock_nowait.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/retention-guard.review.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/autobid-admin-timetable-migration-fixture.sql"
AUTOBID_RETENTION_SOCKET="$dir" node --test "$root/tests/autobid-db-review/autobid-timetable-retention-cross-race.test.mjs"
