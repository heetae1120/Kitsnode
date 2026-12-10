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
create table auth.sessions(id uuid primary key,user_id uuid references auth.users(id) on delete cascade,not_after timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;
create schema kitsnode_member_private;
create table kitsnode_member_private.deletion_access_blocks(subject_id uuid primary key,request_id uuid not null);
create function kitsnode_member_private.deletion_access_allowed() returns boolean language sql stable security definer set search_path='' as $$ select auth.uid() is not null and exists(select 1 from auth.users where id=auth.uid()) and not exists(select 1 from kitsnode_member_private.deletion_access_blocks where subject_id=auth.uid()) $$;
grant usage on schema kitsnode_member_private to authenticated;
grant execute on function kitsnode_member_private.deletion_access_allowed() to authenticated;
grant usage on schema auth to authenticated;
grant execute on function auth.uid(),auth.jwt() to authenticated;
SQL
"$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f "$repo_dir/supabase/migrations/20261210032411_member_advertiser_profile_with_session_fence.sql"
"$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f "$repo_dir/tests/sql/member-advertiser-profile-rls.sql"
"$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 <<'SQL'
insert into auth.users(id) values ('33333333-3333-4333-8333-333333333333');
insert into auth.sessions(id,user_id) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','33333333-3333-4333-8333-333333333333');
SQL
cat > "$test_dir/reserve.sql" <<SQL
begin;
select pg_advisory_xact_lock(hashtextextended('33333333-3333-4333-8333-333333333333',0));
insert into kitsnode_member_private.deletion_access_blocks values ('33333333-3333-4333-8333-333333333333','33333333-3333-4333-8333-333333333333');
\\! touch '$test_dir/reserved'
select pg_sleep(2);
commit;
SQL
"$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f "$test_dir/reserve.sql" > "$test_dir/reserve.log" 2>&1 &
reserve_pid=$!
tries=0
while [ ! -f "$test_dir/reserved" ]; do
  tries=$((tries+1)); [ "$tries" -le 100 ] || { echo 'withdrawal reservation did not start' >&2; exit 1; }
  sleep .05
done
if "$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 > "$test_dir/race.log" 2>&1 <<'SQL'
set role authenticated;
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false);
select set_config('request.jwt.claim.session_id','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
insert into public.kitsnode_advertiser_profiles(user_id,advertiser_name,ad_account_id,desired_permission) values ('33333333-3333-4333-8333-333333333333','blocked','123','view');
SQL
then echo 'concurrent write was not fenced' >&2; exit 1; fi
wait "$reserve_pid"
if ! grep -q 'member_deletion_in_progress' "$test_dir/race.log"; then cat "$test_dir/race.log" >&2; exit 1; fi
echo 'Member advertiser profile RLS passed.'
