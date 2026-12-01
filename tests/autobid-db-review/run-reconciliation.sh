#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/autobid-reconciliation.XXXXXXXX")
started=0
cleanup(){ if [ "$started" = 1 ]; then pg_ctl -D "$dir/data" stop -m fast >/dev/null 2>&1 || true; fi; rm -rf "$dir"; }
trap cleanup EXIT INT TERM
initdb -D "$dir/data" -A trust --no-instructions >"$dir/init.log"
pg_ctl -D "$dir/data" -o "-p 56489 -k $dir -c listen_addresses=" -l "$dir/server.log" start >/dev/null
started=1
psqlx(){ psql -X -q -h "$dir" -p 56489 -d postgres -v ON_ERROR_STOP=1 "$@"; }
psqlx -f "$root/tests/fixtures/autobid-live-review/mock-withdraw-disconnect-base.sql"
psqlx -c "create role anon; create role authenticated; create role service_role; create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz); alter table auth.users add column aud text,add column is_anonymous boolean,add column banned_until timestamptz,add column deleted_at timestamptz; alter table kitsnode_ads_private.connections add column customer_id text; create function auth.uid() returns uuid language sql as \$\$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid\$\$;"
psqlx -f "$root/tests/fixtures/autobid-live-review/01-durable-mock-schema.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/03-mock-strategy-overlay.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/04-timed-strategy-candidate.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/autobid-window-minute-claim-fixture.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/autobid-window-intent-fixture.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/autobid-live-consent-guard-fixture.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/autobid-reconciliation-fixture.sql"
psqlx -f "$root/tests/fixtures/autobid-live-review/21-synthetic-send-consume-review.sql"
MOCK_RECON_SOCKET="$dir" node --test "$root/tests/autobid-db-review/autobid-reconciliation.test.mjs"
MOCK_RECON_SOCKET="$dir" node --test "$root/tests/autobid-db-review/autobid-live-end-to-end.test.mjs"
