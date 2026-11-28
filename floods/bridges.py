"""Propose bridge incidents where flood water reached a bridge, for authorities to review.

Reads the flood areas on the SAOL server, fetches road bridges from OpenStreetMap
inside them, and files a *proposed* "Bridge closed" incident for each bridge whose
deck or approach the water reached. Proposals wait in the dashboard's review list;
phones only receive them once an authority confirms them.

Every run starts afresh: it removes the bridge incidents earlier runs filed, whether
still proposed, confirmed or resolved, and proposes every affected bridge again, so
each run's bridges come up for review.

This shows where water was, not whether a bridge is damaged: a bridge can stand
in floodwater or fail without water around it, and OpenStreetMap may still list
bridges that no longer exist. Each proposal says so.

Usage, from the repository root (the server must be running):
    python floods/bridges.py                    # server on http://localhost:8787
    python floods/bridges.py --dry-run          # list what would be proposed
    python floods/bridges.py --include-estimates  # also use AI flood estimates
    python floods/bridges.py --include-minor    # also farm tracks and service roads

Adding proposals needs the authority key, read from SAOL_WRITE_KEY or server/.env.
"""

from __future__ import annotations

import argparse
import math
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

import requests
from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parent.parent

# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

APPROACH_METRES = 50     # water this close to either end counts as a flooded approach
GROUP_METRES = 250       # same-named pieces this close are one bridge (carriageways, or spans either side of a gap)
OVERPASS_SERVERS = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
ROAD_TYPES = "motorway|trunk|primary|secondary|tertiary|unclassified|residential"
MINOR_ROAD_TYPES = "service|track"  # farm tracks and service roads: only with --include-minor
MARKER = re.compile(r"osm:way/(\d+)")
AUTOMATIC = "Automatic proposal, not confirmed."  # starts every description; how reruns find them
HEADERS = {"User-Agent": "SAOL-bridge-check/1.0", "ngrok-skip-browser-warning": "1"}


@dataclass
class Bridge:
    way_ids: list[int]
    name: str | None
    road: str
    line: object              # LineString, or several once pieces are merged; local metres
    lonlat_mid: tuple[float, float]
    deck_flooded: bool = False
    approach_flooded: bool = False
    floods: set[str] = field(default_factory=set)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description="Propose bridge incidents where flood water reached a bridge.")
    parser.add_argument("--server", default="http://localhost:8787", help="SAOL server address")
    parser.add_argument("--include-estimates", action="store_true", help="also use AI flood estimates")
    parser.add_argument("--dry-run", action="store_true", help="list proposals without adding them")
    parser.add_argument("--include-minor", action="store_true", help="also check farm tracks and service roads")
    args = parser.parse_args()
    server = args.server.rstrip("/")

    try:
        floods = load_floods(server, args.include_estimates)
        if not floods:
            print("No flood areas on the server. Run floods/fetch.py first.")
            return 0
        bridges = classify(fetch_bridges(floods, args.include_minor), floods)
        affected = [b for b in bridges if b.deck_flooded or b.approach_flooded]
        previous = previous_proposals(server)
        print(f"{len(bridges)} road bridges, {len(affected)} reached by flood water; "
              f"replacing {len(previous)} bridge incidents from earlier runs")
        if not args.dry_run:
            for incident_id in previous:
                delete(server, incident_id)
        for bridge in affected:
            proposal = proposal_for(bridge)
            print(f"  {proposal['severity']:6}  {proposal['title']}")
            if not args.dry_run:
                post(server, proposal)
        if affected and not args.dry_run:
            print("Added to the dashboard's review list. Confirm or dismiss them there.")
        return 0
    except (requests.RequestException, ValueError, KeyError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------

@dataclass
class Flood:
    label: str
    source: str
    observed_at: str
    geometry: object  # shapely geometry, local metres


def load_floods(server: str, include_estimates: bool) -> list[Flood]:
    features = get_json(f"{server}/api/v1/floods")["features"]
    if include_estimates:
        features += [f for f in get_json(f"{server}/api/v1/estimates")["features"] if f["properties"].get("kind") == "flood"]
    floods = []
    for feature in features:
        if not feature.get("geometry"):
            continue
        p = feature["properties"]
        floods.append(Flood(
            label=p.get("label", "Flood area"),
            source=p.get("source", ""),
            observed_at=p.get("observedAt", ""),
            geometry=to_metres(shape(feature["geometry"]).buffer(0)),
        ))
    return floods


def fetch_bridges(floods: list[Flood], include_minor: bool) -> list[dict]:
    """OpenStreetMap road bridges inside the floods' combined extent, with a small margin."""
    west, south, east, north = (math.inf, math.inf, -math.inf, -math.inf)
    for flood in floods:
        x0, y0, x1, y1 = flood.geometry.bounds
        west, south, east, north = min(west, x0), min(south, y0), max(east, x1), max(north, y1)
    (west, south), (east, north) = to_degrees(west - 500, south - 500), to_degrees(east + 500, north + 500)
    roads = f"{ROAD_TYPES}|{MINOR_ROAD_TYPES}" if include_minor else ROAD_TYPES
    query = (f'[out:json][timeout:120];way["bridge"]["highway"~"^({roads})$"]'
             f"({south},{west},{north},{east});out tags geom;")
    last_error: Exception | None = None
    for url in OVERPASS_SERVERS:
        try:
            response = requests.post(url, data={"data": query}, headers=HEADERS, timeout=180)
            if response.ok and response.headers.get("content-type", "").startswith("application/json"):
                return response.json()["elements"]
            last_error = ValueError(f"{url} answered {response.status_code}")
        except requests.RequestException as error:
            last_error = error
    raise ValueError(f"OpenStreetMap could not be reached: {last_error}")


def classify(elements: list[dict], floods: list[Flood]) -> list[Bridge]:
    parts, owners = [], []
    for flood in floods:
        for part in getattr(flood.geometry, "geoms", [flood.geometry]):
            parts.append(part)
            owners.append(flood)
    tree = STRtree(parts)

    def floods_near(geom, metres: float) -> set[int]:
        return {int(i) for i in tree.query(geom.buffer(metres)) if parts[int(i)].distance(geom) <= metres}

    bridges = []
    for element in elements:
        coords = [(p["lon"], p["lat"]) for p in element.get("geometry", [])]
        if len(coords) < 2:
            continue
        tags = element.get("tags", {})
        lonlat = LineString(coords)
        mid = lonlat.interpolate(0.5, normalized=True)
        line = to_metres(lonlat)
        deck = floods_near(line, 0)
        ends = floods_near(Point(line.coords[0]), APPROACH_METRES) | floods_near(Point(line.coords[-1]), APPROACH_METRES)
        bridge = Bridge([element["id"]], tags.get("name:en") or tags.get("name"), tags.get("highway", "road"),
                        line, (mid.x, mid.y), bool(deck), bool(ends) and not deck)
        bridge.floods = {f"{owners[i].label} ({owners[i].observed_at[:10]})" for i in deck | ends}
        bridges.append(bridge)
    return group(bridges)


def group(bridges: list[Bridge]) -> list[Bridge]:
    """Merges same-named bridges close together: OpenStreetMap maps each carriageway separately.

    Pieces are linked when they are within GROUP_METRES of each other, and every chain
    of linked pieces becomes one bridge, whatever order OpenStreetMap returns them in.
    """
    parent = list(range(len(bridges)))

    def root(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, a in enumerate(bridges):
        for j in range(i + 1, len(bridges)):
            b = bridges[j]
            if a.name and a.name == b.name and a.line.distance(b.line) <= GROUP_METRES:
                parent[root(j)] = root(i)

    groups: dict[int, list[Bridge]] = {}
    for i, bridge in enumerate(bridges):
        groups.setdefault(root(i), []).append(bridge)

    merged = []
    for pieces in groups.values():
        first = pieces[0]
        for piece in pieces[1:]:
            first.way_ids += piece.way_ids
            first.deck_flooded |= piece.deck_flooded
            first.approach_flooded |= piece.approach_flooded
            first.floods |= piece.floods
        first.line = unary_union([p.line for p in pieces])
        first.approach_flooded = first.approach_flooded and not first.deck_flooded
        merged.append(first)
    return merged


# ---------------------------------------------------------------------------
# Proposals
# ---------------------------------------------------------------------------

def proposal_for(bridge: Bridge) -> dict:
    name = bridge.name or f"unnamed {bridge.road} road bridge"
    reason = ("Flood water reached the bridge deck" if bridge.deck_flooded
              else f"Flood water within {APPROACH_METRES} m of the bridge approach")
    ways = ", ".join(f"osm:way/{i}" for i in sorted(bridge.way_ids))
    description = (
        f"{AUTOMATIC} {reason}, according to: {'; '.join(sorted(bridge.floods))}. "
        "Before confirming, check: the flood map shows water, not damage; the bridge may still be passable, "
        "or already have been out of use; OpenStreetMap may list bridges that no longer exist. "
        f"Bridge from OpenStreetMap ({ways}), © OpenStreetMap contributors."
    )
    return {
        "type": "bridge_closed",
        "severity": "high" if bridge.deck_flooded else "medium",
        "status": "proposed",
        "title": f"Bridge possibly cut off: {name}"[:160],
        "description": description[:2000],
        "geometry": {"type": "Point", "coordinates": [round(bridge.lonlat_mid[0], 6), round(bridge.lonlat_mid[1], 6)]},
    }


def previous_proposals(server: str) -> list[str]:
    """Incidents earlier runs filed, in any status: automatic, with OpenStreetMap ways recorded."""
    incidents = get_json(f"{server}/api/v1/incidents?status=all")["features"]
    return [f["id"] for f in incidents
            if f["properties"].get("description", "").startswith(AUTOMATIC)
            and MARKER.search(f["properties"].get("description", ""))]


# ---------------------------------------------------------------------------
# HTTP and geometry helpers
# ---------------------------------------------------------------------------

def get_json(url: str) -> dict:
    response = requests.get(url, headers=HEADERS, timeout=60)
    response.raise_for_status()
    return response.json()


def post(server: str, body: dict) -> None:
    headers = {**auth_headers(), "Content-Type": "application/json"}
    response = requests.post(f"{server}/api/v1/incidents", json=body, headers=headers, timeout=60)
    if response.status_code == 401:
        raise ValueError("The server needs the authority key: set SAOL_WRITE_KEY or server/.env")
    if not response.ok:
        raise ValueError(f"The server answered {response.status_code}: {response.text[:200]}")


def delete(server: str, incident_id: str) -> None:
    response = requests.delete(f"{server}/api/v1/incidents/{incident_id}", headers=auth_headers(), timeout=60)
    if response.status_code == 401:
        raise ValueError("The server needs the authority key: set SAOL_WRITE_KEY or server/.env")
    if not response.ok and response.status_code != 404:
        raise ValueError(f"The server answered {response.status_code}: {response.text[:200]}")


def auth_headers() -> dict:
    key = authority_key()
    return {**HEADERS, "Authorization": f"Bearer {key}"} if key else dict(HEADERS)


def authority_key() -> str | None:
    key = os.environ.get("SAOL_WRITE_KEY")
    env_file = ROOT / "server" / ".env"
    if not key and env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if line.startswith("SAOL_WRITE_KEY="):
                key = line.split("=", 1)[1].strip()
    return key or None


# Local metres around the lower Dnipro, accurate enough for distances of tens of metres.
_LAT0 = 46.7
_KX, _KY = 111_320 * math.cos(math.radians(_LAT0)), 110_540


def to_metres(geom):
    from shapely import transform
    return transform(geom, lambda xy: xy * [_KX, _KY])


def to_degrees(x: float, y: float) -> tuple[float, float]:
    return x / _KX, y / _KY


if __name__ == "__main__":
    sys.exit(main())
