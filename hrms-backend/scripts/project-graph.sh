#!/usr/bin/env bash
# Rebuild the project knowledge graph offline (code + SRS + cached doc extraction). See scripts/build-graph.py.
set -euo pipefail
BE="$(cd "$(dirname "$0")/.." && pwd)"
PY="$(cat "$BE/graphify-out/.graphify_python" 2>/dev/null || head -1 "$(which graphify)" | tr -d '#!')"
"$PY" "$BE/scripts/build-graph.py"
echo "Open $BE/docs/project-graph/graphify-out/graph.html"
