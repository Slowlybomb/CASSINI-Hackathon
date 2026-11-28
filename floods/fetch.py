"""Fetch the observed Kakhovka flood extent and load it into the SAOL server.

Downloads UNOSAT's public flood analysis for the Kakhovka dam breach (event
FL20230606UKR), takes the ICEYE radar flood extent of 7 June 2023, cuts it to
the Dnipro from the Zaporizhzhia nuclear power plant to the Black Sea,
simplifies it to a size phones can sync, and creates or replaces one flood
area on the server. The dashboard and the phone app then receive it like any
other server data.

Usage, from the repository root:
    python floods/fetch.py                       # server on http://localhost:8787
    python floods/fetch.py --server https://….ngrok-free.dev
    python floods/fetch.py --dry-run out.geojson # write the result, don't upload

The server's authority key is read from SAOL_WRITE_KEY or server/.env.
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import sys
import zipfile
from pathlib import Path

import requests
import shapefile  # pyshp

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(__file__).resolve().parent / ".cache"

# ---------------------------------------------------------------------------
# What to fetch: edit here to change the source, layer or area.
# ---------------------------------------------------------------------------

ARCHIVE_URL = "https://unosat.org/static/unosat_filesystem/3631/FL20230606UKR_SHP.zip"
LAYER = "FL20230606UKR_SHP/ICEYE_20230607_FloodExtent_KhersonskaOblast_UKR"

NAME = "Kakhovka dam breach: observed flood water"
SOURCE = (
    "UNOSAT FL20230606UKR, ICEYE_20230607_FloodExtent_KhersonskaOblast_UKR: ICEYE radar "
    "acquisitions at 12:18, 12:48 and 13:01 UTC on 7 June 2023. Not field validated. "
    "Clipped and simplified by SAOL."
)
ATTRIBUTION = "Flood extent: UNOSAT / ICEYE, CC BY-SA"
OBSERVED_AT = "2023-06-07T13:01:00Z"

# The Dnipro from the Zaporizhzhia nuclear power plant (Enerhodar) to the
# Black Sea: [west, south, east, north].
REGION = (31.45, 46.25, 34.80, 47.65)

SIMPLIFY_METRES = 20     # largest allowed shift of the outline
MIN_AREA_M2 = 5_000      # drop pieces of water smaller than this
MAX_UPLOAD_BYTES = 7_500_000  # the server accepts up to 8 MB


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch the observed Kakhovka flood and load it into SAOL.")
    parser.add_argument("--server", default="http://localhost:8787", help="SAOL server address")
    parser.add_argument("--dry-run", metavar="FILE", type=Path, help="write the GeoJSON here instead of uploading")
    args = parser.parse_args()

    try:
        reader = open_layer(download_archive())
        geometry = build_geometry(reader)
        feature_body = {
            "name": NAME,
            "geometry": geometry,
            "source": SOURCE,
            "attribution": ATTRIBUTION,
            "observedAt": OBSERVED_AT,
        }
        payload = json.dumps(feature_body, separators=(",", ":"))
        polygons = len(geometry["coordinates"])
        points = sum(len(ring) for polygon in geometry["coordinates"] for ring in polygon)
        print(f"Flood extent: {polygons} areas, {points} points, {len(payload) / 1e6:.1f} MB, "
              f"about {area_km2(geometry):.0f} km² of water")

        if args.dry_run:
            args.dry_run.write_text(json.dumps({"type": "Feature", "geometry": geometry,
                                                "properties": {k: v for k, v in feature_body.items() if k != "geometry"}}))
            print(f"Wrote {args.dry_run}")
            return 0
        if len(payload) > MAX_UPLOAD_BYTES:
            raise ValueError("The simplified outline is too large to upload; raise SIMPLIFY_METRES")
        upload(args.server.rstrip("/"), feature_body)
        return 0
    except (requests.RequestException, ValueError, OSError, zipfile.BadZipFile) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1


# ---------------------------------------------------------------------------
# Download and read
# ---------------------------------------------------------------------------

def download_archive() -> Path:
    """The UNOSAT archive, downloaded once (about 45 MB) and kept in floods/.cache."""
    CACHE.mkdir(exist_ok=True)
    path = CACHE / Path(ARCHIVE_URL).name
    if path.exists() and zipfile.is_zipfile(path):
        return path
    print(f"Downloading {ARCHIVE_URL} …")
    with requests.get(ARCHIVE_URL, headers={"User-Agent": "SAOL-flood-fetch/1.0"}, stream=True, timeout=60) as response:
        response.raise_for_status()
        partial = path.with_suffix(".part")
        with partial.open("wb") as out:
            for chunk in response.iter_content(1 << 20):
                out.write(chunk)
    if not zipfile.is_zipfile(partial):
        partial.unlink()
        raise ValueError("The download is not a valid ZIP archive")
    partial.rename(path)
    return path


def open_layer(archive: Path) -> shapefile.Reader:
    with zipfile.ZipFile(archive) as zf:
        def part(extension: str) -> io.BytesIO:
            return io.BytesIO(zf.read(f"{LAYER}.{extension}"))
        prj = zf.read(f"{LAYER}.prj").decode("utf-8", "replace")
        if "WGS_1984" not in prj and "WGS 84" not in prj:
            raise ValueError("Expected the flood layer in WGS 84 longitude/latitude")
        return shapefile.Reader(shp=part("shp"), shx=part("shx"), dbf=part("dbf"))


# ---------------------------------------------------------------------------
# Geometry: clip to the region, simplify, assemble a MultiPolygon
# ---------------------------------------------------------------------------

Ring = list[tuple[float, float]]


def build_geometry(reader: shapefile.Reader) -> dict:
    west, south, east, north = REGION
    outers: list[Ring] = []
    holes: list[Ring] = []
    for shape in reader.iterShapes():
        if shape.bbox[2] < west or shape.bbox[0] > east or shape.bbox[3] < south or shape.bbox[1] > north:
            continue
        bounds = list(shape.parts) + [len(shape.points)]
        for i in range(len(bounds) - 1):
            ring = [tuple(p) for p in shape.points[bounds[i]:bounds[i + 1]]]
            clipped = clip_ring(ring, REGION)
            if not clipped:
                continue
            area = signed_area_m2(clipped)
            if abs(area) < MIN_AREA_M2:
                continue
            simplified = simplify(clipped, SIMPLIFY_METRES)
            if len(simplified) < 4:
                continue
            # Shapefile outer rings run clockwise (negative area here), holes anticlockwise.
            (outers if area < 0 else holes).append(simplified)

    if not outers:
        raise ValueError("No flood water inside the region")

    polygons: list[list[Ring]] = [[outer] for outer in outers]
    boxes = [ring_bbox(outer) for outer in outers]
    for hole in holes:
        x, y = hole[0]
        for polygon, (minx, miny, maxx, maxy) in zip(polygons, boxes):
            if minx <= x <= maxx and miny <= y <= maxy and inside(hole[0], polygon[0]):
                polygon.append(hole)
                break

    # GeoJSON wants outer rings anticlockwise and holes clockwise: the reverse of shapefiles.
    return {
        "type": "MultiPolygon",
        "coordinates": [[[[round(x, 6), round(y, 6)] for x, y in reversed(ring)] for ring in polygon]
                        for polygon in polygons],
    }


def clip_ring(ring: Ring, region: tuple[float, float, float, float]) -> Ring | None:
    """Sutherland–Hodgman clipping of a closed ring to a rectangle."""
    west, south, east, north = region
    points = ring[:-1] if ring[0] == ring[-1] else ring
    edges = [
        (lambda p: p[0] >= west, lambda a, b: (west, a[1] + (west - a[0]) * (b[1] - a[1]) / (b[0] - a[0]))),
        (lambda p: p[0] <= east, lambda a, b: (east, a[1] + (east - a[0]) * (b[1] - a[1]) / (b[0] - a[0]))),
        (lambda p: p[1] >= south, lambda a, b: (a[0] + (south - a[1]) * (b[0] - a[0]) / (b[1] - a[1]), south)),
        (lambda p: p[1] <= north, lambda a, b: (a[0] + (north - a[1]) * (b[0] - a[0]) / (b[1] - a[1]), north)),
    ]
    for keep, cross in edges:
        if not points:
            return None
        output = []
        for i, current in enumerate(points):
            previous = points[i - 1]
            if keep(current):
                if not keep(previous):
                    output.append(cross(previous, current))
                output.append(current)
            elif keep(previous):
                output.append(cross(previous, current))
        points = output
    if len(points) < 3:
        return None
    return points + [points[0]]


def simplify(ring: Ring, tolerance_m: float) -> Ring:
    """Douglas–Peucker simplification, iterative so long outlines don't overflow the stack."""
    if len(ring) <= 4:
        return ring
    kx, ky = metres_per_degree(ring[0][1])
    keep = [False] * len(ring)
    keep[0] = keep[-1] = True
    stack = [(0, len(ring) - 1)]
    while stack:
        start, end = stack.pop()
        ax, ay = ring[start][0] * kx, ring[start][1] * ky
        bx, by = ring[end][0] * kx, ring[end][1] * ky
        length = math.hypot(bx - ax, by - ay)
        farthest, index = 0.0, -1
        for i in range(start + 1, end):
            px, py = ring[i][0] * kx, ring[i][1] * ky
            d = (math.hypot(px - ax, py - ay) if length == 0
                 else abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length)
            if d > farthest:
                farthest, index = d, i
        if farthest > tolerance_m:
            keep[index] = True
            stack.extend([(start, index), (index, end)])
    return [point for point, kept in zip(ring, keep) if kept]


def metres_per_degree(latitude: float) -> tuple[float, float]:
    return 111_320 * math.cos(math.radians(latitude)), 110_540


def signed_area_m2(ring: Ring) -> float:
    kx, ky = metres_per_degree(ring[0][1])
    total = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        total += x1 * kx * y2 * ky - x2 * kx * y1 * ky
    return total / 2


def area_km2(geometry: dict) -> float:
    total = 0.0
    for polygon in geometry["coordinates"]:
        rings = [[tuple(p) for p in ring] for ring in polygon]
        total += abs(signed_area_m2(rings[0])) - sum(abs(signed_area_m2(h)) for h in rings[1:])
    return total / 1e6


def ring_bbox(ring: Ring) -> tuple[float, float, float, float]:
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    return min(xs), min(ys), max(xs), max(ys)


def inside(point: tuple[float, float], ring: Ring) -> bool:
    x, y = point
    result = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            result = not result
    return result


# ---------------------------------------------------------------------------
# Upload
# ---------------------------------------------------------------------------

def authority_key() -> str | None:
    key = os.environ.get("SAOL_WRITE_KEY")
    env_file = ROOT / "server" / ".env"
    if not key and env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if line.startswith("SAOL_WRITE_KEY="):
                key = line.split("=", 1)[1].strip()
    return key or None


def upload(server: str, body: dict) -> None:
    """Replaces the flood area with the same name, or creates it."""
    headers = {"Content-Type": "application/json", "User-Agent": "SAOL-flood-fetch/1.0",
               "ngrok-skip-browser-warning": "1"}
    key = authority_key()
    if key:
        headers["Authorization"] = f"Bearer {key}"

    existing = requests.get(f"{server}/api/v1/floods", headers=headers, timeout=30)
    existing.raise_for_status()
    match = next((f for f in existing.json()["features"] if f["properties"].get("label") == NAME), None)

    data = json.dumps(body, separators=(",", ":"))
    if match:
        response = requests.patch(f"{server}/api/v1/floods/{match['id']}", data=data, headers=headers, timeout=120)
        action = "Replaced"
    else:
        response = requests.post(f"{server}/api/v1/floods", data=data, headers=headers, timeout=120)
        action = "Created"
    if response.status_code == 401:
        raise ValueError("The server needs the authority key: set SAOL_WRITE_KEY or server/.env")
    if not response.ok:
        raise ValueError(f"The server answered {response.status_code}: {response.text[:200]}")
    print(f"{action} flood area {response.json()['id']} on {server}")


if __name__ == "__main__":
    sys.exit(main())
