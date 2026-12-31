#!/usr/bin/env bash
# Database + file backup (security checklist: backups with tested restore; NFR-REL-002).
#   scripts/backup/backup.sh            -> $BACKUP_DIR/hrms-<UTC time>.dump (+ .files.tar.gz for local storage) + .sha256
# - pg_dump custom format (compressed, restorable table by table). Runs pg_dump inside the db container in dev,
#   or the host pg_dump when PG_DUMP=host (production: the "backup" service, or a backup host that can reach Postgres).
# - Grants are kept: the application signs in as hrms_app and could not read a restored copy without them.
# - Encrypted at rest when BACKUP_GPG_RECIPIENT (a key in the keyring) or BACKUP_GPG_KEY_FILE (an exported public key)
#   is set. Only the public key belongs on the server; keep the private key offline.
# - Keeps BACKUP_KEEP_DAYS (default 30, NFR-REL-002) of local copies. Copy off-site with BACKUP_UPLOAD_CMD (e.g. aws s3 cp).
# - Any failed step, including encryption or upload, ends with a non-zero exit and leaves no half-written backup.
# Never touches the live database: read-only dump.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
umask 077
KEEP="${BACKUP_KEEP_DAYS:-30}"
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR" 2>/dev/null || true
BACKUP_DIR="$(cd "$BACKUP_DIR" && pwd)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"; NAME="hrms-$STAMP"
WORK="$(mktemp -d "$BACKUP_DIR/.partial-XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

pg pg_dump --format=custom --no-owner "$PGDATABASE" > "$WORK/$NAME.dump"
[ -s "$WORK/$NAME.dump" ] || { echo "backup failed: empty dump" >&2; exit 1; }

FILES=false
if [ "${STORAGE_DRIVER:-local}" = local ] || [ -z "${STORAGE_DRIVER:-}" ]; then
  SRC="${STORAGE_DIR:-./storage}"
  if [ -d "$SRC" ]; then
    SRC="$(cd "$SRC" && pwd)"
    tar -czf "$WORK/$NAME.files.tar.gz" -C "$(dirname "$SRC")" "$(basename "$SRC")"
    FILES=true
  else echo "WARNING: storage folder $SRC not found: uploaded files are NOT in this backup" >&2; fi
fi   # s3 driver: rely on bucket versioning + replication (see docs/OPERATIONS.md)

ENCRYPTED=false
if [ -n "${BACKUP_GPG_KEY_FILE:-}${BACKUP_GPG_RECIPIENT:-}" ]; then
  ENCRYPTED=true
  if [ -n "${BACKUP_GPG_KEY_FILE:-}" ]; then
    export GNUPGHOME="$WORK/.gnupg"; mkdir -m 700 "$GNUPGHOME"
    TO=(--recipient-file "$BACKUP_GPG_KEY_FILE")
  else TO=(--recipient "$BACKUP_GPG_RECIPIENT"); fi
  for f in "$WORK/$NAME".*; do
    gpg --batch --yes --quiet --trust-model always "${TO[@]}" --output "$f.gpg" --encrypt "$f"
    rm -f "$f"
  done
fi

BYTES=0
for f in "$WORK/$NAME".*; do
  b="$(basename "$f")"
  ( cd "$WORK" && sha256sum "$b" > "$b.sha256" )   # name only, so the checksum also works on a copy elsewhere
  case "$b" in *.dump|*.dump.gpg) BYTES="$(stat -c %s "$f")"; MAIN="$b" ;; esac
  mv "$f" "$f.sha256" "$BACKUP_DIR/"
  if [ -n "${BACKUP_UPLOAD_CMD:-}" ]; then
    # Word splitting is intended: the setting is a command with its options.
    $BACKUP_UPLOAD_CMD "$BACKUP_DIR/$b"
    $BACKUP_UPLOAD_CMD "$BACKUP_DIR/$b.sha256"
  fi
  echo "wrote $BACKUP_DIR/$b ($(du -h "$BACKUP_DIR/$b" | cut -f1))"
done
find "$BACKUP_DIR" -maxdepth 1 -name 'hrms-*' -mtime +"$KEEP" -type f -delete
# FR-SET-004: status for the Super Admin health screen (no secrets, sizes only).
printf '{"at":"%s","file":"%s","bytes":%s,"files":%s,"encrypted":%s,"offsite":%s,"keepDays":%s}\n' "$(date -u +%FT%TZ)" "$MAIN" \
  "$BYTES" "$FILES" "$ENCRYPTED" "$([ -n "${BACKUP_UPLOAD_CMD:-}" ] && echo true || echo false)" "$KEEP" > "$BACKUP_DIR/last-backup.json"
