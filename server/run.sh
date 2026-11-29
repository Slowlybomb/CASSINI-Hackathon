#!/usr/bin/env bash
# Runs the SAOL server for a demo, from any folder:
#
#   server/run.sh
#
# 1. Checks Node.js and server/.env.
# 2. Stops a SAOL server already running on the port, so this start is a restart:
#    every start puts the bridge suggestions back up for review.
# 3. Starts the server and waits until it answers.
# 4. The first time (empty database), loads the observed flood and the bridge
#    suggestions with the Python scripts in floods/. On every start, rebuilds
#    the flood forecast replay frames (floods/frames.py), which also resets the
#    replay to its start. Then builds the fire forecast replay (fires/frames.py).
# 5. Keeps running until Ctrl-C, which stops the server.
#
# See RUNNING.md for what each step does by hand.

set -euo pipefail

SERVER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$SERVER_DIR")"
cd "$SERVER_DIR"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

# The port: PORT from the environment, then server/.env, then 8787.
env_value() { [[ -f .env ]] && sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '[:space:]' || true; }
PORT="${PORT:-$(env_value PORT)}"
PORT="${PORT:-8787}"
API="http://localhost:${PORT}/api/v1"

# --- 1. Checks -----------------------------------------------------------------

command -v node >/dev/null || fail "Node.js isn't installed. Install Node.js 24 or later (brew install node)."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
(( NODE_MAJOR >= 24 )) || fail "Node.js $NODE_MAJOR is too old. Install Node.js 24 or later."

if [[ ! -f .env ]]; then
  cp .env.example .env
  say "Created server/.env from .env.example."
fi
if [[ -z "$(env_value SAOL_WRITE_KEY)" ]]; then
  say "Warning: no SAOL_WRITE_KEY in server/.env, so anyone who can reach the server can change data,"
  say "and the data scripts below can't be used safely. Make a key with: openssl rand -hex 16"
fi

# --- 2. Stop a running server --------------------------------------------------

PIDS="$(lsof -ti "tcp:${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
if [[ -n "$PIDS" ]]; then
  if curl -sf -m 3 "$API/health" | grep -q '"ok":true'; then
    say "Stopping the SAOL server already running on port ${PORT}…"
    kill $PIDS
    for _ in $(seq 50); do
      lsof -ti "tcp:${PORT}" -sTCP:LISTEN >/dev/null 2>&1 || break
      sleep 0.2
    done
    lsof -ti "tcp:${PORT}" -sTCP:LISTEN >/dev/null 2>&1 && fail "The old server on port ${PORT} didn't stop."
  else
    fail "Port ${PORT} is used by another program (not a SAOL server). Stop it, or run with PORT=<other port>."
  fi
fi

# --- 3. Start ------------------------------------------------------------------

node --env-file-if-exists=.env src/main.ts &
SERVER_PID=$!

stop() {
  trap - INT TERM
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
  exit 0
}
trap stop INT TERM

for _ in $(seq 50); do
  curl -sf -m 2 "$API/health" >/dev/null && break
  kill -0 "$SERVER_PID" 2>/dev/null || fail "The server stopped while starting; see its message above."
  sleep 0.2
done
curl -sf -m 2 "$API/health" >/dev/null || fail "The server didn't answer on port ${PORT}."

# --- 4. Load the data the first time ------------------------------------------

count() {  # number of features in a GeoJSON collection from the API
  curl -sf -m 10 "$API/$1" | node -e '
    let text = ""; process.stdin.on("data", (c) => (text += c)).on("end", () => {
      const features = JSON.parse(text).features;
      const prefix = process.argv[1];
      console.log(prefix ? features.filter((f) => (f.properties.description ?? "").startsWith(prefix)).length : features.length);
    });' "${2:-}"
}

PYTHON="$REPO_DIR/.venv/bin/python"
[[ -x "$PYTHON" ]] || PYTHON="$(command -v python3 || true)"

FLOODS="$(count floods)"
BRIDGES="$(count 'incidents?status=all' 'Automatic proposal')"
if [[ "$FLOODS" == 0 || "$BRIDGES" == 0 ]]; then
  if [[ -z "$PYTHON" ]] || ! "$PYTHON" -c 'import requests, shapefile, shapely' 2>/dev/null; then
    say "The database has no flood or no bridge suggestions, but the Python packages to load them are missing."
    say "Set them up once from the repository root, then run this again:"
    say "  python3 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt"
  else
    if [[ "$FLOODS" == 0 ]]; then
      say "Loading the observed flood (first time only)…"
      "$PYTHON" "$REPO_DIR/floods/fetch.py" --server "http://localhost:${PORT}" || say "Loading the flood failed; see above."
    fi
    if [[ "$(count floods)" != 0 ]]; then
      say "Finding the bridges the flood reached (first time only, 1–2 minutes)…"
      "$PYTHON" "$REPO_DIR/floods/bridges.py" --server "http://localhost:${PORT}" || say "Loading the bridges failed; see above."
    fi
  fi
fi

# The flood forecast replay frames, rebuilt from the observed flood on every start.
# This also ends any replay left running, so each demo starts from the first frame.
if [[ "$(count floods)" == 0 ]]; then
  say "No observed flood on the server, so no flood forecast frames to build."
elif [[ -z "$PYTHON" ]] || ! "$PYTHON" -c 'import requests, numpy, rasterio, shapely' 2>/dev/null; then
  say "Can't build the flood forecast frames: the Python packages are missing."
  say "Set them up once from the repository root, then run this again:"
  say "  python3 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt"
else
  say "Building the flood forecast replay frames…"
  "$PYTHON" "$REPO_DIR/floods/frames.py" --server "http://localhost:${PORT}" || say "Loading the frames failed; see above."
fi

# The fire forecast replay frames (fires/frames.py), rebuilt on every start from the
# data cached in fires/.cache/ (downloaded the first time; see fires/README.md).
if [[ -z "$PYTHON" ]] || ! "$PYTHON" -c 'import requests, numpy, rasterio, shapely, scipy, onnxruntime, geopandas, sklearn' 2>/dev/null; then
  say "Can't build the fire forecast frames: the ML Python packages are missing (pip install -r ml/requirements.txt)."
else
  say "Building the fire forecast replay frames…"
  "$PYTHON" "$REPO_DIR/fires/frames.py" --server "http://localhost:${PORT}" || say "Loading the fire frames failed; see above."
fi

# --- 5. Run until Ctrl-C ----------------------------------------------------

say "SAOL server running on port ${PORT}. Press Ctrl-C to stop it."
wait "$SERVER_PID"
