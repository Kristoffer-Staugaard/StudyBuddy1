#!/usr/bin/env bash
# Runs the backend (FastAPI on :8000) and frontend (Vite on :5173) together with live reload.
# Ctrl+C (or stopping it any other way) stops both.
set -euo pipefail
cd "$(dirname "$0")/.."

# A dev backend left over from an earlier run (its parent gone, no longer answering) can still hold
# port 8000, and then this one couldn't start ("Address already in use"). Stop such a leftover; if
# something else has the port, say so instead of starting half the app.
free_port() {
  local port=$1 pids pid
  pids=$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)
  [ -z "$pids" ] && return 0
  for pid in $pids; do
    # The backend is two processes, both holding the port: uvicorn and its worker (whose parent it is).
    local cmds
    cmds="$(ps -o command= -p "$pid" 2>/dev/null || true) $(ps -o command= -p "$(ps -o ppid= -p "$pid" | tr -d ' ')" 2>/dev/null || true)"
    if [[ "$cmds" == *"uvicorn studybuddy.main:app"*"--port $port"* ]]; then
      echo "Stopping a leftover StudyBuddy backend on :$port (process $pid)."
      kill "$pid" 2>/dev/null || true
    else
      echo "Port $port is in use by another program: $(ps -o command= -p "$pid")" >&2
      echo "Quit it, or free the port, then run make dev again." >&2
      exit 1
    fi
  done
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    [ -z "$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)" ] && return 0
    sleep 0.3
  done
  kill -9 $pids 2>/dev/null || true  # it ignored the polite way
  sleep 0.5
}
free_port 8000

backend/.venv/bin/alembic -c backend/alembic.ini upgrade head

backend/.venv/bin/uvicorn studybuddy.main:app --reload --reload-dir backend/studybuddy --port 8000 &
(cd frontend && exec ./node_modules/.bin/vite) &

# Stop both however this script ends: Ctrl+C, closing the terminal, or being told to stop (a
# preview pane). Without the TERM/HUP traps, a stop signal ends only this script and leaves the
# backend running on its own: the leftover the check above has to clear up.
trap 'exit' INT TERM HUP
trap 'kill $(jobs -p) 2>/dev/null; wait 2>/dev/null' EXIT
wait
