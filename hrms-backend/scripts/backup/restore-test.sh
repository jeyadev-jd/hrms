#!/usr/bin/env bash
# Restore drill (NFR-REL-002): restores the newest (or given) dump into a THROWAWAY database "hrms_restore_test",
# checks migrations and row counts against the live database, then drops the throwaway copy. The live database is
# only read. Exit 0 = backup is restorable. Run after every backup (cron) and before relying on a backup.
#   scripts/backup/restore-test.sh [path/to/hrms-....dump]
set -euo pipefail
BE="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$BE"
# Read only the variables we need from .env (it is not a shell script: values may contain < > or spaces).
envget() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
for v in DATABASE_URL STORAGE_DRIVER STORAGE_DIR; do [ -n "${!v:-}" ] || export "$v=$(envget $v)"; done
BACKUP_DIR="${BACKUP_DIR:-$BE/backups}"
T0=$(date +%s)
DUMP="${1:-$(ls -1t "$BACKUP_DIR"/hrms-*.dump 2>/dev/null | head -1)}"
[ -n "$DUMP" ] && [ -f "$DUMP" ] || { echo "no dump found in $BACKUP_DIR" >&2; exit 1; }
[ -f "$DUMP.sha256" ] && sha256sum -c --quiet "$DUMP.sha256"
LIVE="${DATABASE_URL%%\?*}"; LIVE="${LIVE##*/}"; T=hrms_restore_test
[ "$LIVE" != "$T" ] || { echo "refusing: live database is named $T" >&2; exit 1; }
psqlc() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -U hrms -qtA "$@"; }
psqlc -d postgres -c "DROP DATABASE IF EXISTS $T" >/dev/null
psqlc -d postgres -c "CREATE DATABASE $T" >/dev/null
trap 'psqlc -d postgres -c "DROP DATABASE IF EXISTS '$T'" >/dev/null' EXIT
docker compose exec -T db pg_restore --no-owner --no-privileges --exit-on-error -U hrms -d "$T" < "$DUMP"
fail=0
for t in _prisma_migrations users employees payroll_runs payslips leave_ledger audit_logs documents; do
  a=$(psqlc -d "$T" -c "SELECT count(*) FROM $t"); b=$(psqlc -d "$LIVE" -c "SELECT count(*) FROM $t")
  # Live rows can only have grown since the dump; fewer restored rows than live is fine, more is not.
  if [ "$a" -gt "$b" ]; then echo "FAIL $t restored=$a live=$b"; fail=1; else echo "ok   $t restored=$a live=$b"; fi
done
m=$(psqlc -d "$T" -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")
[ "$m" = 0 ] || { echo "FAIL unfinished migrations in backup"; fail=1; }
# NFR-DB-004: apply this checkout's pending migrations to the restored copy before they reach the live database.
COPY_URL="$(printf '%s' "$DATABASE_URL" | sed -E "s#/[^/?]+(\?|$)#/$T\1#")"
if DATABASE_URL="$COPY_URL" npx prisma migrate deploy > "$BACKUP_DIR/last-migration-test.log" 2>&1; then
  echo "ok   migrations apply cleanly to the restored copy"
else echo "FAIL migrations on the restored copy (see $BACKUP_DIR/last-migration-test.log)"; fail=1; fi
SECS=$(( $(date +%s) - T0 ))
# NFR-REL-003: the drill time is the measured restore time (RTO target 4 h); FR-SET-004 shows it.
printf '{"at":"%s","dump":"%s","passed":%s,"seconds":%s}\n' "$(date -u +%FT%TZ)" "$(basename "$DUMP")" "$([ $fail = 0 ] && echo true || echo false)" "$SECS" > "$BACKUP_DIR/last-restore-drill.json"
[ $fail = 0 ] && echo "restore drill passed: $(basename "$DUMP") in ${SECS}s" || { echo "restore drill FAILED"; exit 1; }
