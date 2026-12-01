#!/bin/bash
# Disposable, socket-only PostgreSQL; never accepts a hosted database URL.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-discovery-db.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || :; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56577 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56577 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/autobid-integration/base.sql"
psqlx -c "create role anon;create role authenticated;create role service_role;create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz;alter table kitsnode_ads_private.connections add column customer_id text;"
if psqlx -f "$root/tests/autobid-prod-db/list.review.sql" >"$dir/refused.log" 2>&1;then echo 'guard missing' >&2;exit 1;fi
grep -q isolated_test_only "$dir/refused.log"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-prod-db/list.review.sql"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-live-rule-candidate/live-rule.review.sql"
head -26 "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION kitsnode_member_private.assert_ads_operator\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-core-control-db/control.review.sql"
if psqlx -f "$root/tests/autobid-core-execution-db/execution-unified.review.sql" >"$dir/refused.log" 2>&1;then echo 'guard missing' >&2;exit 1;fi
grep -q isolated_test_only "$dir/refused.log"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-core-execution-db/execution-unified.review.sql"
if psqlx -f "$root/tests/autobid-scheduler-discovery-db/discovery.review.sql" >"$dir/refused.log" 2>&1;then echo 'guard missing' >&2;exit 1;fi
grep -q isolated_test_only "$dir/refused.log"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/autobid-scheduler-discovery-db/discovery.review.sql"
AUTOBID_DISCOVERY_SOCKET="$dir" node --test "$root/tests/autobid-scheduler-discovery-db/discovery.test.mjs"
echo 'Isolated scheduler and execution ledger candidate passed.'
