#!/bin/sh
# First start of an empty volume only (postgres image initdb hook).
# Restores the newest plain-SQL pg_dump found in /backup (the Neon dump).
set -eu
dump=$(ls -1t /backup/*.sql 2>/dev/null | head -n 1 || true)
if [ -z "$dump" ]; then
  echo "[restore] no .sql dump in /backup: starting with an empty database" >&2
  echo "[restore] the app needs the tables: run 'npm run db:migrate' against it" >&2
  exit 0
fi
echo "[restore] restoring $dump"
# Neon's dumps grant default privileges to its own roles; create them so the
# restore runs to the end instead of stopping on the last two lines.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cloud_admin') THEN CREATE ROLE cloud_admin NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'neon_superuser') THEN CREATE ROLE neon_superuser NOLOGIN; END IF;
END $$;
SQL
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f "$dump"
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -Atc "SELECT 'restored orders: ' || count(*) FROM orders"
