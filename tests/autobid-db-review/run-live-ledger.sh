#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-live-ledger.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || true; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56487 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56487 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/fixtures/autobid-live-review/mock-withdraw-disconnect-base.sql"
psqlx -c "create role anon; create role authenticated; create role service_role; alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz; alter table kitsnode_ads_private.connections add column customer_id text; create table kitsnode_member_private.protected_admin_registry_state(singleton boolean primary key,ready boolean);create table kitsnode_member_private.protected_admin_subjects(subject_id uuid primary key);"
psqlx -f "$root/tests/fixtures/autobid-live-review/22-live-ledger-review.sql"
LIVE_REVIEW_SOCKET="$dir" node --test "$root/tests/autobid-db-review/live-ledger-review-isolated.test.mjs"
psqlx -f "$root/tests/fixtures/autobid-live-review/23-live-executor-contract-review.sql"
LIVE_REVIEW_SOCKET="$dir" node --test "$root/tests/autobid-db-review/live-executor-contract-isolated.test.mjs"
psqlx -f "$root/tests/fixtures/autobid-live-review/24-live-observation-store-review.sql"
LIVE_REVIEW_SOCKET="$dir" node --test "$root/tests/autobid-db-review/live-observation-store-isolated.test.mjs"
