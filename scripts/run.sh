#!/usr/bin/env bash
# Backend on 127.0.0.1:8000 and dashboard on :5173. Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")/.."
(cd backend && ../.venv/bin/python -m uvicorn causaltwin.api.main:app --host 127.0.0.1 --port 8000) &
API=$!
trap 'kill $API 2>/dev/null' EXIT
cd frontend && npm run dev
