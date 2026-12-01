#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/advertiser-request-db.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || :; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56597 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
if psql -X -q -h "$dir" -p 56597 -d postgres -v ON_ERROR_STOP=1 -f "$root/tests/advertiser-request-db/requests.review.sql" >"$dir/refusal" 2>&1; then echo 'fixture guard failed' >&2; exit 1; fi
grep -q isolated_test_only "$dir/refusal"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psql -X -q -h "$dir" -p 56597 -d postgres -v ON_ERROR_STOP=1 -f "$root/tests/advertiser-request-db/requests.review.sql"
ADVERTISER_REQUEST_SOCKET="$dir" node --test "$root/tests/advertiser-request-db/requests.test.mjs"
ADVERTISER_REQUEST_SOCKET="$dir" node --test "$root/tests/advertiser-request-db/requests-http.test.mjs"
