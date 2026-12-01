#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/request-rest-fixture.XXXXXXXX")
started=0
rest_pid=''
cleanup(){ if [ -n "$rest_pid" ]; then kill "$rest_pid" 2>/dev/null || :; wait "$rest_pid" 2>/dev/null || :; fi; if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || :; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56598 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56598 -d postgres -v ON_ERROR_STOP=1 "$@"; }
if psqlx -f "$root/tests/advertiser-request-db/requests.review.sql" >"$dir/refusal" 2>&1; then echo 'fixture guard failed' >&2; exit 1; fi
grep -q isolated_test_only "$dir/refusal"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/advertiser-request-db/requests.review.sql"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psqlx -f "$root/tests/advertiser-request-postgrest/fixture.sql"
rest_port=$(node -e "const n=require('node:net').createServer();n.listen(0,'127.0.0.1',()=>{process.stdout.write(String(n.address().port));n.close()})")
PGRST_DB_URI="postgresql:///postgres?host=$dir&port=56598" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=req_test_anon PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT="$rest_port" PGRST_JWT_SECRET='isolated-fixture-only-secret-32-characters' postgrest >"$dir/rest.log" 2>&1 &
rest_pid=$!
ready=0
for n in $(seq 1 100); do if ! kill -0 "$rest_pid" 2>/dev/null; then break;fi; if curl -fsS "http://127.0.0.1:$rest_port/" >/dev/null 2>&1; then ready=1;break;fi;sleep 0.1;done
if [ "$ready" != 1 ]; then cat "$dir/rest.log";exit 1;fi
REQUEST_REST_SOCKET="$dir" REQUEST_REST_URL="http://127.0.0.1:$rest_port" node --test "$root/tests/advertiser-request-postgrest/rest.test.mjs"
