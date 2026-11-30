#!/bin/sh
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$here"
esbuild=${ESBUILD:-../node_modules/.bin/esbuild}
tmp=$(mktemp -d "${TMPDIR:-/tmp}/kits-origin-verify.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT INT TERM
"$esbuild" deliverables/autobid-cloudflare-origin-candidate/cloudflare-origin-entry.ts --bundle --platform=neutral --format=esm '--external:npm:*' '--external:node:*' --outfile="$tmp/origin.js" >/dev/null
"$esbuild" supabase/functions/kitsnode-autobid-formal-admin-candidate/index.ts --bundle --platform=neutral --format=esm '--external:npm:*' '--external:node:*' --outfile="$tmp/admin.js" >/dev/null
"$esbuild" supabase/functions/kitsnode-autobid-formal-timetable-candidate/index.ts --bundle --platform=neutral --format=esm '--external:npm:*' '--external:node:*' --outfile="$tmp/timetable.js" >/dev/null
printf '%s  %s\n%s  %s\n%s  %s\n' \
 d65adbd7fad0abffdca36b9cd1471c786ee1e89968805d8374373dd854ad77cc "$tmp/origin.js" \
 37cc0f7053d610d05127bbef084cf69a3f014cad92146436adb5c63abbf4bf8c "$tmp/admin.js" \
 adbd544b38d254e72926cb59fa55388af97c13c7a21e2833d87642baeec4e86e "$tmp/timetable.js" | shasum -a 256 -c
