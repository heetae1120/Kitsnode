#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-foundation.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || true; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56493 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56493 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/fixtures/autobid-live-review/mock-withdraw-disconnect-base.sql"
psqlx -c "create role anon;create role authenticated;create role service_role;alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz;alter table kitsnode_ads_private.connections add column customer_id text;create table kitsnode_member_private.protected_admin_registry_state(singleton boolean primary key,ready boolean);create table kitsnode_member_private.protected_admin_subjects(subject_id uuid primary key);create schema kits_autobid_schedule_private;create table kits_autobid_schedule_private.mock_control(id boolean primary key,enabled boolean);insert into kits_autobid_schedule_private.mock_control values(true,true);"
psqlx -f "$root/tests/fixtures/autobid-live-review/20261130085510_autobid_live_disabled_foundation.sql"
FOUNDATION_SOCKET="$dir" node --test "$root/tests/autobid-db-review/live-foundation-review-isolated.test.mjs"
psqlx -c "create table kits_autobid_schedule_private.scope(id uuid primary key,owner_id uuid not null,connection_id uuid not null,customer_id text not null,connection_revision bigint not null,campaign_id text not null,group_id text not null,product_id text not null,max_bid integer not null,active boolean not null,windows jsonb not null);create table kits_autobid_schedule_private.assignment(actor_id uuid not null,scope_id uuid not null,active boolean not null);"
psqlx -f "$root/tests/fixtures/autobid-live-review/20261130090201_autobid_live_scope_binding_review.sql"
FOUNDATION_SOCKET="$dir" node --test "$root/tests/autobid-db-review/live-scope-binding-review-isolated.test.mjs"
psqlx -f "$root/tests/fixtures/autobid-live-review/20261130090403_autobid_live_emergency_stop_review.sql"
FOUNDATION_SOCKET="$dir" node --test "$root/tests/autobid-db-review/live-emergency-stop-review-isolated.test.mjs"
