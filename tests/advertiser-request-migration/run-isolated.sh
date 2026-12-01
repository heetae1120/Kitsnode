#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/request-migration-db.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || :; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56604 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56604 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/autobid-integration/base.sql"
psqlx -c "create role anon;create role authenticated;create role service_role;create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz;alter table kitsnode_ads_private.connections add column ad_account_id text;"
head -26 "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION kitsnode_member_private.assert_ads_operator\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION kitsnode_member_private.cleanup_customer_ads_direct\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261123024759_customer_withdraw_no_intranet.sql" | psqlx
migration=$(find "$root/tests/advertiser-request-migration/supabase/migrations" -maxdepth 1 -name '*_advertiser_request_foundation.sql' -print)
[ "$(printf '%s\n' "$migration" | wc -l | tr -d ' ')" = 1 ]
if psqlx -f "$migration" >"$dir/refusal" 2>&1; then echo 'fixture guard failed' >&2;exit 1;fi
grep -q isolated_test_only "$dir/refusal"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$migration"
REQUEST_MIGRATION_SOCKET="$dir" node --test "$root/tests/advertiser-request-migration/migration.test.mjs"
