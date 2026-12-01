#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-trial-retention.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || true; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56562 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56562 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/autobid-integration/base.sql"
psqlx -c "create role anon;create role authenticated;create role service_role;create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz;alter table kitsnode_ads_private.connections add column customer_id text;alter table kitsnode_member_private.deletion_access_blocks add unique(subject_id);"
head -26 "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION kitsnode_member_private.assert_ads_operator\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
psqlx -f "$root/supabase/migrations/20261130031339_autobid_admin_timetable_mock.sql"
psqlx -f "$root/supabase/migrations/20261130031733_autobid_timetable_lock_nowait.sql"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-integration/formal-worker.review.sql"
psqlx -f "$root/supabase/migrations/20261130072535_autobid_mock_5000_snapshot.sql"
psqlx -f "$root/tests/autobid-integration/worker-fixture.sql"
if psqlx -f "$root/tests/autobid-direct-withdraw-audit/observed-functions.review.sql" >"$dir/refusal.log" 2>&1; then echo 'missing isolation guard' >&2; exit 1; fi
grep -q isolated_test_only "$dir/refusal.log"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-direct-withdraw-audit/observed-functions.review.sql"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-trial-retention-candidate/retention.review.sql"
psqlx -f "$root/tests/autobid-trial-retention-candidate/retention.test.sql"
AUTOBID_TRIAL_RETENTION_SOCKET="$dir" node --test "$root/tests/autobid-trial-retention-candidate/concurrency.test.mjs"
echo 'Isolated trial retention candidate verified.'
