#!/usr/bin/env bash
# Runs the backend (FastAPI on :8000) and frontend (Vite on :5173) together with live reload.
# Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")/.."

backend/.venv/bin/alembic -c backend/alembic.ini upgrade head

backend/.venv/bin/uvicorn studybuddy.main:app --reload --reload-dir backend/studybuddy --port 8000 &
(cd frontend && exec ./node_modules/.bin/vite) &

trap 'kill $(jobs -p) 2>/dev/null' EXIT
wait
