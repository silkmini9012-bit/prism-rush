#!/usr/bin/env bash
# Runs supabase/schema.sql + behavioural tests on a throwaway local Postgres (needs initdb/pg_ctl).
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)
[ -x "$BIN/initdb" ] || { echo "no local PostgreSQL — skipping schema tests"; exit 0; }
DIR=$(mktemp -d)
RUNAS=""; [ "$(id -u)" = 0 ] && { chown -R postgres "$DIR"; RUNAS="runuser -u postgres --"; }
$RUNAS "$BIN/initdb" -D "$DIR/db" -A trust -U postgres >/dev/null
$RUNAS "$BIN/pg_ctl" -D "$DIR/db" -o "-p 54329 -k $DIR -c listen_addresses=''" -l "$DIR/log" -w start >/dev/null
trap '$RUNAS "$BIN/pg_ctl" -D "$DIR/db" -m fast stop >/dev/null; rm -rf "$DIR"' EXIT
export PGOPTIONS="-c client_min_messages=warning"
P="psql -h $DIR -p 54329 -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X"
$P -f supabase/test/auth_stub.sql
$P -f supabase/schema.sql
$P -f supabase/schema.sql   # idempotent re-run
$P -t -A -f supabase/test/schema_test.sql | grep -v '^$' | grep -v '^set_config\|^0000\|^{' || true
$P -t -A -c "select 1" >/dev/null
