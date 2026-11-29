#!/usr/bin/env bash
# Start SAOL for a demo and open the dashboard:
#
#   ./start.sh
#
# 1. Checks Node.js 24, server/.env (creates it, adds an estimate token) and the
#    Python environment in .venv (creates it the first time, a few minutes).
# 2. (Re)starts the SAOL server, so it picks up server/.env, and starts the dashboard.
# 3. Opens the dashboard in the browser.
# 4. Brings the data up to date while the dashboard is open; it appears there live:
#    - the observed Kakhovka flood, Dnipro-wide (floods/fetch.py), replacing older
#      Kherson-only copies of the same survey;
#    - the bridges the flood reached, for review (floods/bridges.py);
#    - the flood forecast replay frames, rebuilt every start (floods/frames.py);
#    - the fire forecast replay frames, rebuilt every start (fires/frames.py);
#    - the AI flood estimate from Sentinel-2 (ml/auto_flood.py), when Copernicus
#      credentials are in .env (CDSE_CLIENT_ID, CDSE_CLIENT_SECRET).
#    Each step is skipped when its data is already there, so later starts are quick.
# 5. Keeps running until Ctrl-C, which stops the server and dashboard.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_PORT=8787
WEB_PORT=5173
API="http://localhost:$API_PORT/api/v1"
DASHBOARD_URL="http://localhost:$WEB_PORT/"
FLOOD_NAME="Kakhovka dam breach: observed flood water"   # NAME in floods/fetch.py
SURVEY="ICEYE_20230607_FloodExtent_KhersonskaOblast_UKR"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
listening() { lsof -iTCP:"$1" -sTCP:LISTEN -P >/dev/null 2>&1; }
env_value() { [ -f "$1" ] && sed -n "s/^$2=//p" "$1" | tail -n 1 | tr -d '[:space:]' || true; }

# --- 1. Checks -----------------------------------------------------------------

# The server runs TypeScript directly and needs Node 24 or later.
node_major() { "$1" --version 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/'; }
if [ "$(node_major node || echo 0)" -lt 24 ]; then
  if [ -x /opt/homebrew/bin/node ] && [ "$(node_major /opt/homebrew/bin/node)" -ge 24 ]; then
    export PATH="/opt/homebrew/bin:$PATH"
  else
    fail "Node 24 or later is required (found $(node --version 2>/dev/null || echo none)). Try: nvm install 24"
  fi
fi

SERVER_ENV="$ROOT/server/.env"
if [ ! -f "$SERVER_ENV" ]; then
  cp "$ROOT/server/.env.example" "$SERVER_ENV"
  say "Created server/.env from .env.example."
fi
# The estimate token lets ml/publish.py put AI estimates on the map. Private to this Mac.
if [ -z "$(env_value "$SERVER_ENV" SAOL_ESTIMATE_TOKEN)" ]; then
  TOKEN="$(openssl rand -hex 16)"
  if grep -q '^SAOL_ESTIMATE_TOKEN=' "$SERVER_ENV"; then
    sed -i '' "s/^SAOL_ESTIMATE_TOKEN=.*/SAOL_ESTIMATE_TOKEN=$TOKEN/" "$SERVER_ENV"
  else
    printf '\nSAOL_ESTIMATE_TOKEN=%s\n' "$TOKEN" >> "$SERVER_ENV"
  fi
  say "Added an AI estimate token to server/.env."
fi
export SAOL_ESTIMATE_TOKEN="$(env_value "$SERVER_ENV" SAOL_ESTIMATE_TOKEN)"
WRITE_KEY="$(env_value "$SERVER_ENV" SAOL_WRITE_KEY)"

# Python for the data scripts. The ML packages need Python 3.13 or earlier.
PYTHON="$ROOT/.venv/bin/python"
if [ ! -x "$PYTHON" ]; then
  BASE=""
  for candidate in python3.13 python3.12 python3.11 python3; do
    command -v "$candidate" >/dev/null && { BASE="$candidate"; break; }
  done
  [ -n "$BASE" ] || fail "Python 3 isn't installed (brew install python@3.13)."
  say "Setting up the Python environment in .venv with $BASE (first time only, a few minutes)..."
  "$BASE" -m venv "$ROOT/.venv"
fi
if ! "$PYTHON" -c 'import requests, shapefile, shapely, rasterio, onnxruntime, dotenv' 2>/dev/null; then
  say "Installing the Python packages for the data scripts..."
  "$PYTHON" -m pip install -q --upgrade pip
  "$PYTHON" -m pip install -q -r "$ROOT/requirements.txt" -r "$ROOT/ml/requirements.txt" \
    || say "Some Python packages failed to install; the data steps below may be skipped."
fi

# --- 2. Start ------------------------------------------------------------------

PIDS=()
cleanup() {
  local code=$?
  trap - EXIT INT TERM
  if [ ${#PIDS[@]} -gt 0 ]; then
    echo
    say "Stopping..."
    for pid in "${PIDS[@]}"; do pkill -TERM -P "$pid" 2>/dev/null || true; done
    kill "${PIDS[@]}" 2>/dev/null || true
    wait 2>/dev/null || true
  fi
  exit "$code"
}
trap cleanup EXIT INT TERM

# Restart a running SAOL server so it reads server/.env (the estimate token).
if listening "$API_PORT"; then
  curl -sf -m 3 "$API/health" | grep -q '"ok":true' \
    || fail "Port $API_PORT is used by another program, not a SAOL server."
  say "Restarting the SAOL server..."
  kill $(lsof -tiTCP:"$API_PORT" -sTCP:LISTEN)
  for _ in $(seq 50); do listening "$API_PORT" || break; sleep 0.2; done
  listening "$API_PORT" && fail "The old server on port $API_PORT didn't stop."
fi
say "Starting the SAOL server on port $API_PORT..."
(cd "$ROOT/server" && exec node --env-file-if-exists=.env src/main.ts) &
PIDS+=($!)

if listening "$WEB_PORT"; then
  say "Dashboard already running on port $WEB_PORT, reusing it."
else
  if [ ! -d "$ROOT/web/node_modules" ]; then
    say "Installing dashboard dependencies..."
    (cd "$ROOT/web" && npm install)
  fi
  say "Starting the dashboard on port $WEB_PORT..."
  (cd "$ROOT/web" && exec node node_modules/vite/bin/vite.js --host --port "$WEB_PORT" --strictPort) &
  PIDS+=($!)
fi

for _ in $(seq 60); do
  curl -sf -m 2 "$API/health" >/dev/null && listening "$WEB_PORT" && break
  sleep 0.5
done
curl -sf -m 2 "$API/health" >/dev/null || fail "The server didn't start; see its message above."
listening "$WEB_PORT" || fail "The dashboard didn't start; see its message above."

# --- 3. Open the dashboard -------------------------------------------------------

say "Opening $DASHBOARD_URL"
open "$DASHBOARD_URL"

# --- 4. Data ----------------------------------------------------------------------

AUTH=()
[ -n "$WRITE_KEY" ] && AUTH=(-H "Authorization: Bearer $WRITE_KEY")

# Prints "<id>\t<label>\t<source>" per feature, or the number of features with "count".
features() {
  curl -sf -m 30 "$API/$1" | node -e '
    let text = ""; process.stdin.on("data", (c) => (text += c)).on("end", () => {
      const features = JSON.parse(text).features;
      const [mode, prefix] = process.argv.slice(1);
      const picked = prefix ? features.filter((f) => (f.properties.description ?? "").startsWith(prefix)) : features;
      if (mode === "count") console.log(picked.length);
      else for (const f of picked) console.log([f.id, f.properties.label ?? "", f.properties.source ?? ""].join("\t"));
    });' "${2:-}" "${3:-}"
}

if ! "$PYTHON" -c 'import requests, shapefile, shapely' 2>/dev/null; then
  say "Skipping the flood and bridge data: the Python packages aren't installed (see above)."
else
  FLOOD_CHANGED=0
  if ! features floods | cut -f2 | grep -qxF "$FLOOD_NAME"; then
    say "Loading the observed Kakhovka flood, Dnipro-wide (first time only)..."
    if "$PYTHON" "$ROOT/floods/fetch.py" --server "http://localhost:$API_PORT"; then
      FLOOD_CHANGED=1
    else
      say "Loading the flood failed; see above."
    fi
  fi
  # Older imports of the same survey (Kherson only) would draw over the Dnipro-wide one.
  if features floods | cut -f2 | grep -qxF "$FLOOD_NAME"; then
    while IFS=$'\t' read -r id label source; do
      if [ "$label" != "$FLOOD_NAME" ] && [[ "$source" == *"$SURVEY"* ]]; then
        say "Removing an older copy of the flood: $label"
        curl -sf -m 30 -X DELETE ${AUTH[@]+"${AUTH[@]}"} "$API/floods/$id" >/dev/null || say "  Couldn't remove it."
        FLOOD_CHANGED=1
      fi
    done < <(features floods)
  fi
  if [ "$FLOOD_CHANGED" = 1 ] || [ "$(features 'incidents?status=all' count 'Automatic proposal')" = 0 ]; then
    say "Finding the bridges the flood reached (1-2 minutes)..."
    "$PYTHON" "$ROOT/floods/bridges.py" --server "http://localhost:$API_PORT" || say "Finding bridges failed; see above."
  fi
fi

# The flood forecast replay frames: rebuilt on every start, which also puts the
# dashboard's flood timeline back to its start.
if [ "$(features floods count)" = 0 ]; then
  say "Skipping the flood forecast frames: no observed flood on the server."
elif ! "$PYTHON" -c 'import requests, numpy, rasterio, shapely' 2>/dev/null; then
  say "Skipping the flood forecast frames: the Python packages aren't installed (see above)."
else
  say "Building the flood forecast replay frames..."
  "$PYTHON" "$ROOT/floods/frames.py" --server "http://localhost:$API_PORT" || say "Building the frames failed; see above."
fi

# The fire forecast replay frames (fires/frames.py), rebuilt on every start. The
# first time it downloads the Sentinel-2 images (Copernicus credentials in .env),
# EFFIS outlines and ERA5 weather into fires/.cache/; later starts reuse them.
if ! "$PYTHON" -c 'import requests, numpy, rasterio, shapely, scipy, onnxruntime, geopandas, sklearn' 2>/dev/null; then
  say "Skipping the fire forecast frames: the ML Python packages aren't installed (see above)."
elif [ ! -d "$ROOT/fires/.cache" ] && { [ -z "$(env_value "$ROOT/.env" CDSE_CLIENT_ID)" ] || [ -z "$(env_value "$ROOT/.env" CDSE_CLIENT_SECRET)" ]; }; then
  say "Skipping the fire forecast frames: no Copernicus credentials in .env to download the images."
else
  say "Building the fire forecast replay frames..."
  "$PYTHON" "$ROOT/fires/frames.py" --server "http://localhost:$API_PORT" || say "Building the fire frames failed; see above."
fi

if [ "$(features estimates count)" != 0 ]; then
  say "AI flood estimate already on the map."
elif [ -z "$(env_value "$ROOT/.env" CDSE_CLIENT_ID)" ] || [ -z "$(env_value "$ROOT/.env" CDSE_CLIENT_SECRET)" ]; then
  say "Skipping the AI flood estimate: no Copernicus credentials."
  say "  Create an OAuth client at https://shapps.dataspace.copernicus.eu/dashboard/ (User Settings),"
  say "  then put CDSE_CLIENT_ID=... and CDSE_CLIENT_SECRET=... in $ROOT/.env and run ./start.sh again."
elif ! "$PYTHON" -c 'import rasterio, onnxruntime, dotenv' 2>/dev/null; then
  say "Skipping the AI flood estimate: the ML Python packages aren't installed (see above)."
else
  say "Running the AI flood model on Sentinel-2 images of Kherson (a few minutes)..."
  "$PYTHON" "$ROOT/ml/auto_flood.py" --server "http://127.0.0.1:$API_PORT" || say "The AI flood estimate failed; see above."
fi

# --- 5. Run until Ctrl-C ----------------------------------------------------------

say "SAOL is running: dashboard $DASHBOARD_URL, API http://localhost:$API_PORT. Press Ctrl-C to stop."
wait
