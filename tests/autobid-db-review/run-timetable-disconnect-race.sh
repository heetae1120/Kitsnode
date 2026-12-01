#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-timetable-race.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || true; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56549 -k $dir -c listen_addresses= -c deadlock_timeout=100ms" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56549 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/fixtures/autobid-live-review/mock-withdraw-disconnect-base.sql"
psqlx -c "create role anon;create role authenticated;create role service_role;create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz;alter table kitsnode_ads_private.connections add column customer_id text;"
head -26 "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION kitsnode_member_private.assert_ads_operator\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
sed -n '35,51p' "$root/supabase/migrations/20261120024906_member_self_withdrawal.sql" | psqlx
sed -n '177,184p' "$root/supabase/migrations/20261117035300_kitsnode_ads_connection_approval_20261117.sql" | psqlx
psqlx -f "$root/supabase/migrations/20261130031339_autobid_admin_timetable_mock.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/autobid-admin-timetable-migration-fixture.sql"
psqlx -c "insert into auth.sessions values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',null)"
AUTOBID_RACE_SOCKET="$dir" node --test "$root/tests/autobid-db-review/autobid-timetable-disconnect-race.test.mjs"
psqlx -c "update kitsnode_ads_private.connections set status='read_connected' where id='44444444-4444-4444-8444-444444444444';update kits_autobid_schedule_private.scope set connection_revision=(select revision from kitsnode_ads_private.connections where id='44444444-4444-4444-8444-444444444444')"
psqlx -f "$root/supabase/migrations/20261130031733_autobid_timetable_lock_nowait.sql"
psqlx -c "do \$\$ declare r jsonb; begin r:=public.kits_autobid_mock_timetable('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333',array['11111111-1111-4111-8111-111111111111'::uuid],'55555555-5555-4555-8555-555555555555','load'); if r->>'ok'<>'true' then raise exception 'normal load failed'; end if; end \$\$"
AUTOBID_RACE_SOCKET="$dir" AUTOBID_RACE_FIXED=yes node --test "$root/tests/autobid-db-review/autobid-timetable-disconnect-race.test.mjs"
