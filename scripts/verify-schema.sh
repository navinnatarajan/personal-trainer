#!/usr/bin/env bash
#
# Applies the migrations to a throwaway local Postgres and runs behavioural checks
# against them. Catches schema bugs before they reach the real Supabase project.
#
# Production uses hosted Supabase; this local database exists only for verification.
#
# Requires: brew install postgresql@17
# Usage:    ./scripts/verify-schema.sh

set -euo pipefail

PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
PG_DATA="${PG_DATA:-/opt/homebrew/var/postgresql@17}"
DB="${DB:-pt_verify}"

if [[ ! -x "$PG_BIN/psql" ]]; then
  echo "psql not found at $PG_BIN. Install with: brew install postgresql@17" >&2
  exit 1
fi
export PATH="$PG_BIN:$PATH"

cd "$(dirname "$0")/.."

if ! pg_isready -q; then
  echo "Starting local Postgres..."
  pg_ctl -D "$PG_DATA" -l /tmp/pg17.log start >/dev/null
  for _ in $(seq 1 20); do pg_isready -q && break; sleep 0.5; done
fi

echo "Recreating $DB..."
dropdb --if-exists "$DB"
createdb "$DB"

echo "Applying auth stub..."
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/test/auth_stub.sql

# Each file is applied inside a single transaction, because that is what
# `supabase db push` does. psql otherwise autocommits per statement, which silently
# permits things the real deploy rejects — notably using a newly-added enum value in the
# same file that added it (SQLSTATE 55P04). Verifying under weaker rules than production
# is not verifying.
for migration in supabase/migrations/*.sql; do
  echo "Applying $(basename "$migration")..."
  psql -q -v ON_ERROR_STOP=1 --single-transaction -d "$DB" -f "$migration"
done

echo "Running verification..."
# The output is captured rather than piped, because piping to grep discards psql's exit
# code — the pipeline reports grep's, which succeeds whenever it matched a line. That made
# this script print "Schema verified" after a failed run, which is worse than no check.
set +e
output=$(psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/test/verify_schema.sql 2>&1)
status=$?
set -e

echo "$output" | grep -E 'PASS|FAIL|ERROR' || true

if [ "$status" -ne 0 ]; then
  echo
  echo "✗ Verification FAILED (psql exit $status)." >&2
  exit "$status"
fi

echo
echo "Schema verified."
