#!/usr/bin/env bash
# The always-on StudyBuddy: what the background service (scripts/service.py) runs, on
# http://localhost:8765. The built frontend (make build) and the API in one process, no live
# reload. macOS starts it at login and starts it again if it stops.
#
# Port 8765, so it never collides with `make dev` (:8000 backend, :5173 frontend); both use the
# same database.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "--- $(date '+%Y-%m-%d %H:%M:%S') starting"
if [ ! -f frontend/dist/index.html ]; then
  echo "No built frontend (frontend/dist). Run: make app-update" >&2
fi
backend/.venv/bin/alembic -c backend/alembic.ini upgrade head
exec backend/.venv/bin/uvicorn studybuddy.main:app --host 127.0.0.1 --port 8765 --no-access-log
