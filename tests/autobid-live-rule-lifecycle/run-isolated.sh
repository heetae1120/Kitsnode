#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-live-rule-lifecycle.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || :; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56565 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56565 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/autobid-integration/base.sql"
psqlx -c "create role anon;create role authenticated;create role service_role;create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz;"
if psqlx -f "$root/tests/autobid-prod-db/list.review.sql" >"$dir/refusal.log" 2>&1; then echo 'fixture guard failed' >&2;exit 1;fi
grep -q isolated_test_only "$dir/refusal.log"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-prod-db/list.review.sql"
psqlx -c "alter table kitsnode_ads_private.connections add column customer_id text"
if psqlx -f "$root/tests/autobid-live-rule-candidate/live-rule.review.sql" >"$dir/refusal.log" 2>&1; then echo 'rule fixture guard failed' >&2;exit 1;fi
grep -q isolated_test_only "$dir/refusal.log"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-live-rule-candidate/live-rule.review.sql"
awk '/^create function public.kits_ads_disconnect\(/ {on=1} on{print} on && /^end \$\$;/ {exit}' "$root/supabase/migrations/20261117035300_kitsnode_ads_connection_approval_20261117.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION kitsnode_member_private.cleanup_customer_ads_direct\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261123024759_customer_withdraw_no_intranet.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION public.kits_customer_withdraw_direct\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261123024759_customer_withdraw_no_intranet.sql" | psqlx
if psqlx -f "$root/tests/autobid-live-rule-lifecycle/lifecycle.review.sql" >"$dir/refusal.log" 2>&1; then echo 'lifecycle fixture guard failed' >&2;exit 1;fi
grep -q isolated_test_only "$dir/refusal.log"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-live-rule-lifecycle/lifecycle.review.sql"
psqlx -c "alter table auth.sessions add foreign key(user_id) references auth.users(id) on delete cascade"
AUTOBID_LIVE_RULE_LIFECYCLE_SOCKET="$dir" node --test "$root/tests/autobid-live-rule-lifecycle/lifecycle.test.mjs"
