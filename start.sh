#!/usr/bin/env bash
set -euo pipefail

NODE_PID=""

cleanup() {
  if [[ -n "$NODE_PID" ]]; then kill "$NODE_PID" 2>/dev/null || true; fi
  wait 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if ! command -v pdftotext >/dev/null 2>&1; then
  echo "Required dependency pdftotext is missing. Rebuild the image with poppler-utils installed." >&2
  exit 1
fi

# Native Postgres RAG only — no LightRAG sidecar.
npm start &
NODE_PID=$!

set +e
wait "$NODE_PID"
STATUS=$?
set -e

exit "$STATUS"
