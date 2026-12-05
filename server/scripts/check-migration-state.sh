#!/usr/bin/env bash
# Read-only inspection of live PostgreSQL migration state and public table row counts.
# Runs ONLY SELECT queries in a read-only transaction. Never prints DATABASE_URL.

set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL environment variable is not set." >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "ERROR: psql is not installed or not in PATH." >&2
  exit 1
fi

export PGOPTIONS="-c default_transaction_read_only=on"

echo "=== (a) Check if _prisma_migrations exists ==="
EXISTS="$(psql "$DATABASE_URL" -X -t -A -v ON_ERROR_STOP=1 -c "SELECT to_regclass('public._prisma_migrations') IS NOT NULL;")"
echo "_prisma_migrations_exists=${EXISTS}"

echo ""
echo "=== (b) Rows in _prisma_migrations ==="
if [ "$EXISTS" = "t" ]; then
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "
    SELECT migration_name, finished_at, rolled_back_at
    FROM public._prisma_migrations
    ORDER BY started_at ASC;
  "
else
  echo "(table public._prisma_migrations does not exist)"
fi

echo ""
echo "=== (c) Public tables and exact row counts ==="
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "
  SELECT
    t.table_name,
    (xpath('/row/cnt/text()',
      query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', t.table_schema, t.table_name), false, true, '')
    ))[1]::text::bigint AS row_count
  FROM information_schema.tables t
  WHERE t.table_schema = 'public'
    AND t.table_type = 'BASE TABLE'
  ORDER BY t.table_name ASC;
"
