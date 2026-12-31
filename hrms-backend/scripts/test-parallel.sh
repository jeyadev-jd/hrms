#!/usr/bin/env bash
# Runs the whole test suite in N shards at the same time, each with its own throwaway database and storage folder.
#   scripts/test-parallel.sh [shards, default 4]
# Needs the dev Postgres on 127.0.0.1:5544. Creates hrms_test_<n> when missing. Exit 1 when any shard fails.
set -uo pipefail
cd "$(dirname "$0")/.."
N="${1:-4}"; BASE="postgresql://hrms:hrms_dev_password@127.0.0.1:5544"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
pids=()
for i in $(seq 1 "$N"); do
  psql -qtA -d "$BASE/postgres" -c "SELECT 1 FROM pg_database WHERE datname = 'hrms_test_$i'" | grep -q 1 \
    || psql -q -d "$BASE/postgres" -c "CREATE DATABASE hrms_test_$i" || exit 1
  TEST_DATABASE_URL="$BASE/hrms_test_$i" TEST_STORAGE_DIR="./storage-test/$i" npx vitest run --shard="$i/$N" >"$OUT/$i" 2>&1 &
  pids+=($!)
done
rc=0
for i in $(seq 1 "$N"); do
  if ! wait "${pids[$((i - 1))]}"; then rc=1; cat "$OUT/$i"; fi
  echo "shard $i: $(grep -E '^ +Tests ' "$OUT/$i" || echo 'did not finish')"
done
exit $rc
