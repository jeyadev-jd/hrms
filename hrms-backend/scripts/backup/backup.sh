#!/usr/bin/env bash
# Database + file backup (security checklist: backups with tested restore; NFR-REL-002).
#   scripts/backup/backup.sh            -> $BACKUP_DIR/hrms-<UTC time>.dump (+ .files.tar.gz for local storage) + .sha256
# - pg_dump custom format (compressed, restorable table by table). Runs pg_dump inside the db container in dev,
#   or the host pg_dump when PG_DUMP=host (production: run from a backup host with network access to Postgres).
# - Encrypted at rest when BACKUP_GPG_RECIPIENT is set (public key only on the server; private key kept offline).
# - Keeps BACKUP_KEEP_DAYS (default 30, NFR-REL-002) of local copies. Copy off-site with BACKUP_UPLOAD_CMD (e.g. aws s3 cp).
# Never touches the live database: read-only dump.
set -euo pipefail
BE="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$BE"
# Read only the variables we need from .env (it is not a shell script: values may contain < > or spaces).
envget() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
for v in DATABASE_URL STORAGE_DRIVER STORAGE_DIR; do [ -n "${!v:-}" ] || export "$v=$(envget $v)"; done
: "${DATABASE_URL:?DATABASE_URL not set}"
BACKUP_DIR="${BACKUP_DIR:-$BE/backups}"; KEEP="${BACKUP_KEEP_DAYS:-30}"
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"; OUT="$BACKUP_DIR/hrms-$STAMP"
DBURL="${DATABASE_URL%%\?*}"   # drop ?schema=... (Prisma-only parameter)

if [ "${PG_DUMP:-container}" = host ]; then
  pg_dump --format=custom --no-owner --no-privileges --dbname="$DBURL" --file="$OUT.dump"
else
  DBNAME="${DBURL##*/}"
  docker compose exec -T db pg_dump --format=custom --no-owner --no-privileges -U hrms "$DBNAME" > "$OUT.dump"
fi
[ -s "$OUT.dump" ] || { echo "backup failed: empty dump" >&2; exit 1; }

FILES=()
if [ "${STORAGE_DRIVER:-local}" = local ] && [ -d "${STORAGE_DIR:-./storage}" ]; then
  tar -czf "$OUT.files.tar.gz" -C "$(dirname "${STORAGE_DIR:-./storage}")" "$(basename "${STORAGE_DIR:-./storage}")"
  FILES+=("$OUT.files.tar.gz")
fi   # s3 driver: rely on bucket versioning + replication (see docs/OPERATIONS.md)

for f in "$OUT.dump" "${FILES[@]}"; do
  if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then gpg --batch --yes --trust-model always -r "$BACKUP_GPG_RECIPIENT" -o "$f.gpg" -e "$f" && rm -f "$f"; f="$f.gpg"; fi
  chmod 600 "$f"; sha256sum "$f" > "$f.sha256"
  [ -n "${BACKUP_UPLOAD_CMD:-}" ] && $BACKUP_UPLOAD_CMD "$f" && $BACKUP_UPLOAD_CMD "$f.sha256"
  echo "wrote $f ($(du -h "$f" | cut -f1))"
done
find "$BACKUP_DIR" -maxdepth 1 -name 'hrms-*' -mtime +"$KEEP" -type f -delete
# FR-SET-004: status for the Super Admin health screen (no secrets, sizes only).
printf '{"at":"%s","file":"%s","bytes":%s,"encrypted":%s,"offsite":%s,"keepDays":%s}\n' "$(date -u +%FT%TZ)" "$(basename "$OUT.dump")" \
  "$(stat -c %s "$OUT.dump"* 2>/dev/null | head -1)" "$([ -n "${BACKUP_GPG_RECIPIENT:-}" ] && echo true || echo false)" \
  "$([ -n "${BACKUP_UPLOAD_CMD:-}" ] && echo true || echo false)" "$KEEP" > "$BACKUP_DIR/last-backup.json"
