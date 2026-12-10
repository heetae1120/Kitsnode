#!/bin/sh
set -eu
repo_dir=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
pg_bin=$(pg_config --bindir)
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/kits-ad-profile.XXXXXX")
cleanup() { "$pg_bin/pg_ctl" -D "$test_dir/db" -m immediate stop >/dev/null 2>&1 || :; rm -rf "$test_dir"; }
trap cleanup EXIT HUP INT TERM
"$pg_bin/initdb" -D "$test_dir/db" -A trust -U postgres >/dev/null
"$pg_bin/pg_ctl" -D "$test_dir/db" -o "-k $test_dir -p 56129 -h ''" -w start >/dev/null
export PGHOST="$test_dir" PGPORT=56129 PGUSER=postgres PGDATABASE=postgres
"$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
SQL
"$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f "$repo_dir/supabase/migrations/20261210022831_member_advertiser_profile.sql"
"$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f "$repo_dir/tests/sql/member-advertiser-profile-rls.sql"
echo 'Member advertiser profile RLS passed.'
