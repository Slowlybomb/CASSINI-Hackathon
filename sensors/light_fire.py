"""Turn the demo light sensor into fire starts on the SAOL map.

An Arduino with a light sensor is plugged into this Mac by USB. When the sensor
sees light, the Arduino prints a line containing FIRE. This script reads those
lines and files a "Fire start" incident on the SAOL server at a fixed spot in the
fire area. The dashboard draws it with the flame marker, and phones receive it
like any other incident.

This is for the demonstration: the fire is staged, and every incident says so.

Usage, from the repository root (the server must be running):
    python sensors/light_fire.py                 # finds the Arduino by itself
    python sensors/light_fire.py --port /dev/cu.usbmodem101
    python sensors/light_fire.py --test          # no Arduino: press Enter to report a fire
    python sensors/light_fire.py --at 32.80,46.552 --server https://….ngrok-free.dev

On start it removes the fire starts earlier runs filed, so each demo begins with
none (use --keep to leave them). Filing needs the authority key, read from
SAOL_WRITE_KEY or server/.env.
"""

from __future__ import annotations

import argparse
import glob
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent

# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

# Where the sensor's fire starts go: in the fire area east of Kherson, about 1 km
# north-east of the fire replay's reported ignition. Change with --at.
DEFAULT_POSITION = (32.80, 46.545)
BAUD = 9600              # must match Serial.begin(...) in the Arduino sketch
COOLDOWN_SECONDS = 60    # ignore further FIRE lines this long after a report
TRIGGER = "FIRE"         # a line containing this (any case) reports a fire
MARKER = "Reported by the demo light sensor"  # starts every description; how reruns find them
PORT_PATTERNS = ["/dev/cu.usbmodem*", "/dev/cu.usbserial*", "/dev/cu.wchusbserial*"]
HEADERS = {"User-Agent": "SAOL-light-sensor/1.0", "ngrok-skip-browser-warning": "1"}


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description="File fire starts on the SAOL map when the light sensor sees light.")
    parser.add_argument("--server", default="http://localhost:8787", help="SAOL server address")
    parser.add_argument("--port", help="the Arduino's serial port (found by itself if left out)")
    parser.add_argument("--baud", type=int, default=BAUD, help=f"serial speed (default {BAUD})")
    parser.add_argument("--at", type=position, default=DEFAULT_POSITION, metavar="LON,LAT",
                        help="where the fire start goes (default %(default)s)")
    parser.add_argument("--cooldown", type=float, default=COOLDOWN_SECONDS,
                        help=f"seconds to ignore the sensor after a report (default {COOLDOWN_SECONDS})")
    parser.add_argument("--test", action="store_true", help="no Arduino: press Enter to report a fire")
    parser.add_argument("--keep", action="store_true", help="keep the fire starts earlier runs filed")
    args = parser.parse_args()
    server = args.server.rstrip("/")

    try:
        check_server(server)
        if not args.keep:
            removed = clear_previous(server)
            if removed:
                print(f"Removed {removed} fire starts from earlier runs.")
        lines = keyboard() if args.test else arduino(args.port, args.baud)
        last_report = -float("inf")
        for line in lines:
            if TRIGGER not in line.upper():
                if line:
                    print(f"Arduino: {line}")
                continue
            if time.monotonic() - last_report < args.cooldown:
                continue
            report(server, args.at)
            last_report = time.monotonic()
        return 0
    except KeyboardInterrupt:
        print()
        return 0
    except (requests.RequestException, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1


# ---------------------------------------------------------------------------
# Input: the Arduino, or the keyboard for rehearsing
# ---------------------------------------------------------------------------

def arduino(port: str | None, baud: int):
    """Lines the Arduino prints, reconnecting if it's unplugged."""
    import serial  # pyserial

    while True:
        name = port or find_port()
        if name is None:
            print("Waiting for the Arduino: plug it in by USB…")
            time.sleep(3)
            continue
        try:
            with serial.Serial(name, baud, timeout=1) as connection:
                print(f"Listening to the Arduino on {name}. When the sensor sees light, a fire start "
                      f"appears on the map. Stop with Ctrl-C.")
                while True:
                    raw = connection.readline()
                    if raw:
                        yield raw.decode("utf-8", errors="replace").strip()
        except serial.SerialException as error:
            print(f"Lost the Arduino ({error}). Trying again…")
            time.sleep(3)


def find_port() -> str | None:
    ports = sorted(p for pattern in PORT_PATTERNS for p in glob.glob(pattern))
    return ports[0] if ports else None


def keyboard():
    print("Test mode: press Enter to report a fire. Stop with Ctrl-C.")
    while True:
        try:
            input()
        except EOFError:  # input closed (Ctrl-D or end of a pipe)
            return
        yield TRIGGER


# ---------------------------------------------------------------------------
# The server
# ---------------------------------------------------------------------------

def report(server: str, at: tuple[float, float]) -> None:
    now = datetime.now(timezone.utc)
    body = {
        "type": "fire_start",
        "severity": "high",
        "status": "active",
        "title": "Fire start: light sensor",
        "description": f"{MARKER} on the field station at {now:%H:%M} UTC. "
                       "Staged for the SAOL demonstration, not a real fire.",
        "geometry": {"type": "Point", "coordinates": [at[0], at[1]]},
    }
    response = requests.post(f"{server}/api/v1/incidents", json=body, headers=auth_headers(), timeout=30)
    if response.status_code == 401:
        raise ValueError("The server needs the authority key: set SAOL_WRITE_KEY or server/.env")
    response.raise_for_status()
    print(f"{now:%H:%M:%S} Light detected: fire start filed at {at[0]}, {at[1]}.")


def clear_previous(server: str) -> int:
    response = requests.get(f"{server}/api/v1/incidents?status=all", headers=HEADERS, timeout=30)
    response.raise_for_status()
    previous = [f["id"] for f in response.json()["features"]
                if f["properties"].get("incidentType") == "fire_start"
                and f["properties"].get("description", "").startswith(MARKER)]
    for incident_id in previous:
        requests.delete(f"{server}/api/v1/incidents/{incident_id}", headers=auth_headers(), timeout=30).raise_for_status()
    return len(previous)


def check_server(server: str) -> None:
    try:
        requests.get(f"{server}/api/v1/health", headers=HEADERS, timeout=10).raise_for_status()
    except requests.RequestException:
        raise ValueError(f"No SAOL server at {server}. Start it first (server/run.sh).") from None


def auth_headers() -> dict:
    key = os.environ.get("SAOL_WRITE_KEY")
    env_file = ROOT / "server" / ".env"
    if not key and env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if line.startswith("SAOL_WRITE_KEY="):
                key = line.split("=", 1)[1].strip()
    headers = {**HEADERS, "Content-Type": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    return headers


def position(text: str) -> tuple[float, float]:
    try:
        lon, lat = (float(part) for part in text.split(","))
    except ValueError:
        raise argparse.ArgumentTypeError("use LON,LAT, for example 32.80,46.545") from None
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        raise argparse.ArgumentTypeError("longitude must be -180 to 180 and latitude -90 to 90")
    return lon, lat


if __name__ == "__main__":
    sys.exit(main())
