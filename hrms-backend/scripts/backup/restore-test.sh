#!/usr/bin/env bash
# Restore drill (NFR-REL-002): restores the newest (or given) dump into a THROWAWAY database "hrms_restore_test",
# checks migrations, grants and row counts against the live database, then drops the throwaway copy. The live database
# is only read. Exit 0 = backup is restorable. Run after every backup (cron) and before relying on a backup.
#   scripts/backup/restore-test.sh [path/to/hrms-....dump or .dump.gpg]
# An encrypted dump needs the private key in the keyring (GNUPGHOME). Keep that key off the production server and run
# the drill for encrypted backups where the key is. PG_DUMP=host uses the local Postgres client programs.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
umask 077
T0=$(date +%s)
DUMP="${1:-$(find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'hrms-*.dump' -o -name 'hrms-*.dump.gpg' \) 2>/dev/null | sort | tail -1)}"
[ -n "$DUMP" ] && [ -f "$DUMP" ] || { echo "no dump found in $BACKUP_DIR" >&2; exit 1; }
DUMP="$(cd "$(dirname "$DUMP")" && pwd)/$(basename "$DUMP")"
LIVE="$PGDATABASE"; T=hrms_restore_test
[ "$LIVE" != "$T" ] || { echo "refusing: live database is named $T" >&2; exit 1; }

check_sum() { if [ -f "$1.sha256" ]; then ( cd "$(dirname "$1")" && sha256sum -c --quiet "$(basename "$1").sha256" ); fi; }
read_dump() { case "$1" in *.gpg) gpg --batch --quiet --decrypt "$1" ;; *) cat "$1" ;; esac; }
psqlc() { pg psql -X -v ON_ERROR_STOP=1 -qtA "$@"; }

check_sum "$DUMP"
WORK="$(mktemp -d)"
cleanup() { rm -rf "$WORK"; psqlc -d postgres -c "DROP DATABASE IF EXISTS $T" >/dev/null; }
trap cleanup EXIT
# Decrypt first: a wrong key must fail here, not as a confusing restore error.
read_dump "$DUMP" > "$WORK/db.dump"
psqlc -d postgres -c "DROP DATABASE IF EXISTS $T" >/dev/null
psqlc -d postgres -c "CREATE DATABASE $T" >/dev/null
# The dump grants rights to hrms_app; roles belong to the server, not the dump, so a new server needs the role first.
psqlc -d postgres -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrms_app') THEN CREATE ROLE hrms_app NOLOGIN; END IF; END \$\$" >/dev/null
pg pg_restore --no-owner --exit-on-error -d "$T" < "$WORK/db.dump"
fail=0
for t in _prisma_migrations users employees payroll_runs payslips leave_ledger audit_logs documents; do
  a=$(psqlc -d "$T" -c "SELECT count(*) FROM $t"); b=$(psqlc -d "$LIVE" -c "SELECT count(*) FROM $t")
  # Live rows can only have grown since the dump; fewer restored rows than live is fine, more is not.
  if [ "$a" -gt "$b" ]; then echo "FAIL $t restored=$a live=$b"; fail=1; else echo "ok   $t restored=$a live=$b"; fi
done
m=$(psqlc -d "$T" -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")
[ "$m" = 0 ] || { echo "FAIL unfinished migrations in backup"; fail=1; }
# AS-3: the application must be able to work on the restored copy, with the same limits as on the live one.
grants="SELECT count(*) FROM pg_class c, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') AND has_table_privilege('hrms_app', c.oid, p)"
a=$(psqlc -d "$T" -c "$grants"); b=$(psqlc -d "$LIVE" -c "$grants")
if [ "$a" = 0 ] && [ "$b" != 0 ]; then echo "FAIL hrms_app has no rights on the restored copy (dump made without privileges)"; fail=1; else echo "ok   hrms_app grants restored=$a live=$b"; fi
# The files archive of the same backup, when there is one.
BASE="${DUMP%.gpg}"; BASE="${BASE%.dump}"
for f in "$BASE.files.tar.gz" "$BASE.files.tar.gz.gpg"; do
  [ -f "$f" ] || continue
  if check_sum "$f" && read_dump "$f" | tar -tzf - > "$WORK/files.txt"; then echo "ok   files archive readable ($(grep -vc '/$' "$WORK/files.txt" || true) files)"
  else echo "FAIL files archive $(basename "$f")"; fail=1; fi
done
# NFR-DB-004: apply this checkout's pending migrations to the restored copy before they reach the live database.
COPY_URL="$(node -e 'const u = new URL(process.env.DATABASE_URL); u.pathname = "/" + process.argv[1]; console.log(u.href)' "$T")"
if DATABASE_URL="$COPY_URL" npx prisma migrate deploy > "$BACKUP_DIR/last-migration-test.log" 2>&1; then
  echo "ok   migrations apply cleanly to the restored copy"
else echo "FAIL migrations on the restored copy (see $BACKUP_DIR/last-migration-test.log)"; fail=1; fi
SECS=$(( $(date +%s) - T0 ))
# NFR-REL-003: the drill time is the measured restore time (RTO target 4 h); FR-SET-004 shows it.
printf '{"at":"%s","dump":"%s","passed":%s,"seconds":%s}\n' "$(date -u +%FT%TZ)" "$(basename "$DUMP")" "$([ $fail = 0 ] && echo true || echo false)" "$SECS" > "$BACKUP_DIR/last-restore-drill.json"
if [ $fail = 0 ]; then echo "restore drill passed: $(basename "$DUMP") in ${SECS}s"; else echo "restore drill FAILED"; exit 1; fi
