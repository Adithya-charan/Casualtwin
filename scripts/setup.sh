#!/usr/bin/env bash
# One-time setup on Linux/macOS (Python 3.11+, Node 20+). Required parts only; no model download.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -e ".[dev,api,discovery]"
(cd frontend && npm install)
echo "Setup complete. Run: scripts/run.sh"
