#!/usr/bin/env bash
# Rebuild docs/api/openapi.json and docs/hrms-system.html (system design + screen flows) from the current code.
#   1. run the backend tests with contract capture (real zod schemas + response shapes), unless SKIP_CAPTURE=1
#   2. routes.py      static route list (paths, permissions, files)
#   3. build_contract OpenAPI 3.1 + exact bodies/required/status per route (S-06)
#   4. api_flow.py    the HTML design doc
# samples.json (live reply shapes) is reused; refresh it with sample.mjs while the API runs.
set -euo pipefail
cd "$(dirname "$0")"
export CONTRACT_DIR="${CONTRACT_DIR:-${TMPDIR:-/tmp}/hrms-contract}"
if [ "${SKIP_CAPTURE:-0}" != 1 ]; then
  rm -rf "$CONTRACT_DIR"
  (cd ../../hrms-backend && CONTRACT_CAPTURE_DIR="$CONTRACT_DIR" npm test --silent >/dev/null)
fi
python3 activity.py
python3 routes.py >/dev/null
python3 build_contract.py
python3 api_flow.py
echo "Open $(cd .. && pwd)/hrms-system.html"
