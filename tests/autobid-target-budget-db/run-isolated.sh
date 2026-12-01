#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-target-budget.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || :; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56579 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
if psql -X -q -h "$dir" -p 56579 -d postgres -v ON_ERROR_STOP=1 -f "$root/tests/autobid-target-budget-db/budget.review.sql" >"$dir/refused.log" 2>&1; then echo 'guard missing' >&2; exit 1; fi
grep -q isolated_test_only "$dir/refused.log"
PGOPTIONS='-c kits.autobid_isolated_fixture=yes' psql -X -q -h "$dir" -p 56579 -d postgres -v ON_ERROR_STOP=1 -f "$root/tests/autobid-target-budget-db/budget.review.sql"
AUTOBID_TARGET_BUDGET_SOCKET="$dir" node --test "$root/tests/autobid-target-budget-db/budget.test.mjs"
