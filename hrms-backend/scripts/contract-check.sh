#!/usr/bin/env bash
# S-06 contract drift check. Runs the test suite with request/response capture, rebuilds the OpenAPI document into
# a temp file and compares it with the committed baseline docs/api/openapi.json. Exit 1 on a breaking change.
# Use in CI and before every push that touches routes. Intended breaks: update the baseline with the frontend change.
set -euo pipefail
BE="$(cd "$(dirname "$0")/.." && pwd)"; DOCS="$BE/../docs"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
( cd "$BE" && CONTRACT_CAPTURE_DIR="$TMP/cap" npx vitest run >/dev/null )
( cd "$DOCS/source" && export ROUTES_JSON="$TMP/routes.json" && python3 routes.py >/dev/null && CONTRACT_DIR="$TMP/cap" OPENAPI_OUT="$TMP/openapi.json" python3 build_contract.py >/dev/null )
if [ "${1:-}" = "--update" ]; then
  python3 "$DOCS/source/contract_drift.py" "$DOCS/api/openapi.json" "$TMP/openapi.json" || echo "(--update: drift above accepted as the new baseline)"
else
  python3 "$DOCS/source/contract_drift.py" "$DOCS/api/openapi.json" "$TMP/openapi.json"
fi
# --update: accept the new contract as the baseline (only with the matching frontend change), then regenerate the client.
if [ "${1:-}" = "--update" ]; then
  cp "$TMP/openapi.json" "$DOCS/api/openapi.json"
  cp "$TMP/routes.json" "$DOCS/source/routes.json"
  ( cd "$BE/../hrms-frontend" && npm run gen:api >/dev/null )
  echo "baseline updated: docs/api/openapi.json + hrms-frontend/src/lib/api-schema.ts"
fi
