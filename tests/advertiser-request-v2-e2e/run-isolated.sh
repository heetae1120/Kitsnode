#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/request-v2-e2e.XXXXXXXX")
started=0; rest_pid=''
cleanup(){ if [ -n "$rest_pid" ]; then kill "$rest_pid" 2>/dev/null || :; wait "$rest_pid" 2>/dev/null || :; fi; if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || :; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56606 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null; started=1
psqlx(){ psql -X -q -h "$dir" -p 56606 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/autobid-integration/base.sql"
psqlx -c "create role anon;create role authenticated;create role service_role;create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz;"
head -26 "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
awk '/^CREATE OR REPLACE FUNCTION kitsnode_member_private.assert_ads_operator\(/ {on=1} on{print} on && /^END \$\$;/ {exit}' "$root/supabase/migrations/20261121180901_prepare_operator_registry_guard.sql" | psqlx
awk '/^create function public.kits_ads_disconnect\(/ {on=1} on{print} on && /^end \$\$;/ {exit}' "$root/supabase/migrations/20261117035300_kitsnode_ads_connection_approval_20261117.sql" | psqlx
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/advertiser-request-real-schema/request.review.sql"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/advertiser-request-retention/retention.review.sql"
# Test-only grants; both v2 RPCs remain revoked in the candidate SQL itself.
psqlx -c "create function public.kits_invite_active_session(p_user uuid,p_session uuid) returns boolean language sql security definer set search_path=pg_catalog as \$\$ select exists(select 1 from auth.sessions where id=p_session and user_id=p_user and (not_after is null or not_after>clock_timestamp())) \$\$; revoke all on function public.kits_invite_active_session(uuid,uuid) from public,anon,authenticated; grant usage on schema public to anon,service_role; grant execute on function public.kits_invite_active_session(uuid,uuid),public.kits_advertiser_request_read_generation_candidate(uuid,uuid,uuid[],uuid),public.kits_advertiser_request_save_generation_candidate(uuid,uuid,uuid[],uuid,uuid,uuid,bigint,jsonb) to service_role;"
rest_port=$(node -e "const n=require('node:net').createServer();n.listen(0,'127.0.0.1',()=>{process.stdout.write(String(n.address().port));n.close()})")
PGRST_DB_URI="postgresql:///postgres?host=$dir&port=56606" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT="$rest_port" PGRST_JWT_SECRET='isolated-v2-only-secret-at-least-32-characters' postgrest >"$dir/rest.log" 2>&1 & rest_pid=$!
ready=0
for n in $(seq 1 100); do if ! kill -0 "$rest_pid" 2>/dev/null; then break;fi; if curl -fsS "http://127.0.0.1:$rest_port/" >/dev/null 2>&1; then ready=1;break;fi;sleep 0.1;done
if [ "$ready" != 1 ]; then cat "$dir/rest.log";exit 1;fi
REQUEST_V2_SOCKET="$dir" REQUEST_V2_URL="http://127.0.0.1:$rest_port" node --test "$root/tests/advertiser-request-v2-e2e/e2e.test.mjs"
