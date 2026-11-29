"""Build the flood forecast replay frames and load them into the SAOL server.

Only the end of the Kakhovka flood is observed: the ICEYE extent of 7 June 2023
that fetch.py loads. This script works backwards from it to a sequence of
frames, each a time after the dam breach:

- **Observed flood** for a frame: the part of the final extent the water had
  reached by then. The water travels from the breached dam on a 150 m grid,
  fast through the river channel and the flooded land, slowly over dry land,
  and each frame covers a set share of the final area. A simulation, except
  the frames from the survey on (7 June 13:01 UTC), which show the survey.
  Frame times are the shared replay steps in floods/timeline.py.
- **AI forecast** for a frame: what the model would have predicted for that
  frame before it was observed. It is deliberately imperfect: the travel
  distances are distorted by a smooth field, so it runs ahead in some reaches
  and lags in others, and it spills past the real water's edge in patches.
  Simulated.

For each frame it uploads three layers, already cut against each other so
the map never draws water twice:

- `observed`  the observed flood at this frame
- `forecast`  the forecast minus the previous frame's observed flood: shown
              before this frame is revealed, the water still to come
- `remainder` the forecast minus this frame's observed flood: shown after the
              reveal, where the forecast was wider than what happened
- `prediction` the whole forecast, uncut: the dashboard shows it when the real
              flood is turned off, for comparison

Where the real water went past the forecast, only the real water shows.

Usage, from the repository root (the server must have the observed flood):
    python floods/frames.py                       # server on http://localhost:8787
    python floods/frames.py --server https://….ngrok-free.dev
    python floods/frames.py --dry-run out/        # write GeoJSON per frame, don't upload

The server's authority key is read from SAOL_WRITE_KEY or server/.env.
"""

from __future__ import annotations

import argparse
import json
import heapq
import math
import sys
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests
import numpy as np
import shapely
from rasterio import features as rio_features
from rasterio.transform import from_origin
from shapely import ops
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, mapping, shape
from shapely.geometry.base import BaseGeometry

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch import NAME as OBSERVED_NAME, OBSERVED_AT, authority_key  # noqa: E402
from timeline import STEPS  # noqa: E402

# ---------------------------------------------------------------------------
# The replay: edit here to change the frames.
# ---------------------------------------------------------------------------

# The Kakhovka dam was destroyed at about 02:50 local time (UTC+3) on 6 June 2023.
BREACH_AT = datetime(2023, 6, 5, 23, 50, tzinfo=timezone.utc)


@dataclass(frozen=True)
class Frame:
    hours: float        # after the breach
    flooded: float      # share of the final flood area under water by then


_FINAL_HOURS = (datetime.fromisoformat(OBSERVED_AT.replace("Z", "+00:00")) - BREACH_AT) / timedelta(hours=1)

# Share of the final flood area under water by a time after the breach; the frames
# take the shared replay times (floods/timeline.py) and read their share from here.
_SPREAD = [(0, 0.0), (3, 0.05), (6, 0.14), (12, 0.35), (18, 0.58), (24, 0.80), (_FINAL_HOURS, 1.0)]


def _flooded_by(hours: float) -> float:
    return float(np.interp(hours, [h for h, _ in _SPREAD], [f for _, f in _SPREAD]))


FRAMES = [Frame(round((at - BREACH_AT) / timedelta(hours=1), 2), _flooded_by((at - BREACH_AT) / timedelta(hours=1)))
          for at in STEPS]

# Where the water starts: the breached Kakhovka dam (lon, lat).
DAM = (33.370, 46.778)
# The Dnipro's main channel below the dam, which carries water fast although
# the survey leaves the normal river out of the flood extent.
DNIPRO = [
    (33.370, 46.778), (33.300, 46.765), (33.220, 46.755), (33.130, 46.735),
    (33.040, 46.715), (32.950, 46.700), (32.860, 46.685), (32.760, 46.665),
    (32.660, 46.640), (32.600, 46.620), (32.540, 46.590), (32.470, 46.560),
    (32.400, 46.530), (32.300, 46.500), (32.150, 46.490), (31.950, 46.520),
]
CHANNEL_M = 700          # half-width of the fast channel
CELL_M = 150             # grid for the water's travel
DRY_LAND_COST = 8        # water crosses dry land this many times slower

# How the forecast differs from what happened.
FORECAST_AHEAD = 1.0     # on average neither ahead nor behind
FORECAST_WARP = 0.30     # travel distance distorted by up to this fraction
FORECAST_SPILL_M = 160   # spills up to this far past the real water's edge, in patches

SIMPLIFY_METRES = 25
MIN_AREA_M2 = 5_000

# Local metric projection around the lower Dnipro (equirectangular, good to <1% here).
_LAT0 = 46.65
_MX = 111_320 * math.cos(math.radians(_LAT0))
_MY = 110_540


def to_metres(geom: BaseGeometry) -> BaseGeometry:
    return shapely.transform(geom, lambda xy: xy * (_MX, _MY))


def to_degrees(geom: BaseGeometry) -> BaseGeometry:
    return shapely.transform(geom, lambda xy: xy / (_MX, _MY))


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description="Build the flood forecast replay frames and load them into SAOL.")
    parser.add_argument("--server", default="http://localhost:8787", help="SAOL server address")
    parser.add_argument("--dry-run", metavar="DIR", type=Path, help="write GeoJSON per frame here instead of uploading")
    args = parser.parse_args()
    server = args.server.rstrip("/")

    try:
        final, attribution = observed_flood(server)
        frames = build_frames(final)
        if args.dry_run:
            write_frames(args.dry_run, frames)
        else:
            upload(server, frames, attribution)
    except (requests.RequestException, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    return 0


def observed_flood(server: str) -> tuple[BaseGeometry, str | None]:
    response = requests.get(f"{server}/api/v1/floods", headers=HEADERS, timeout=60)
    response.raise_for_status()
    match = next((f for f in response.json()["features"] if f["properties"].get("label") == OBSERVED_NAME), None)
    if not match:
        raise ValueError(f'The server has no "{OBSERVED_NAME}" flood area. Run floods/fetch.py first.')
    return shape(match["geometry"]), match["properties"].get("attribution")


# ---------------------------------------------------------------------------
# Frames
# ---------------------------------------------------------------------------

def build_frames(final_degrees: BaseGeometry) -> list[dict]:
    final = to_metres(final_degrees).buffer(0)
    grid = Grid(final)
    travel = grid.travel_from(to_metres(Point(DAM)), to_metres(LineString(DNIPRO)).buffer(CHANNEL_M))
    flooded = travel[grid.flooded & np.isfinite(travel)]
    warped = travel * (1 + FORECAST_WARP * grid.noise(0.0))

    built = []
    previous_observed: BaseGeometry = Polygon()
    for index, frame in enumerate(FRAMES):
        # From the survey on, the observed water is the survey itself (held after it).
        last = frame.flooded >= 1.0
        reach = float(np.quantile(flooded, frame.flooded))
        observed = final if last else final.intersection(grid.polygons(travel <= reach, grow=CELL_M))
        # The forecast for this frame, made before it was observed.
        forecast_travel = warped * (1 + 0.08 * grid.noise(index + 1.0))
        cells = forecast_travel <= reach * FORECAST_AHEAD
        guess = grid.polygons(cells, grow=CELL_M / 2)
        spill = final.union(final.buffer(FORECAST_SPILL_M).intersection(grid.polygons(grid.noise(index + 7.0) > 0.35)))
        forecast = clean(spill.intersection(guess).buffer(60).buffer(-60))
        observed = clean(observed)
        hit = forecast.intersection(observed).area
        built.append({
            "frame": index,
            "hoursAfter": round(frame.hours, 2),
            "at": iso(BREACH_AT + timedelta(hours=frame.hours)),
            "simulated": not last,
            "observedAt": OBSERVED_AT if last else None,
            "observed": observed,
            "forecast": clean(forecast.difference(previous_observed)),
            "remainder": clean(forecast.difference(observed)),
            "prediction": forecast,
            # The model's own confidence, known before the reveal: 1 minus how far its
            # travel distances stray from the travel model, on average, where it predicts water.
            "confidence": confidence(forecast_travel, travel, cells & grid.flooded),
            # Measured after the reveal.
            "coverage": round(hit / observed.area, 3) if observed.area else None,
            "falseAlarm": round(1 - hit / forecast.area, 3) if forecast.area else None,
        })
        previous_observed = observed
        latest = built[-1]
        print(f"Frame {index}: +{frame.hours:g} h, observed {observed.area / 1e6:.0f} km², "
              f"forecast {forecast.area / 1e6:.0f} km², confidence {latest['confidence']:.0%}, "
              f"covered {latest['coverage'] or 0:.0%} of the water, false alarm {latest['falseAlarm'] or 0:.0%}")
    return built


def confidence(forecast_travel: np.ndarray, travel: np.ndarray, cells: np.ndarray) -> float:
    """The forecast's confidence: 1 minus its mean relative distortion of travel distance."""
    usable = cells & np.isfinite(travel) & (travel > 0)
    if not usable.any():
        return 0.5
    distortion = np.abs(forecast_travel[usable] / travel[usable] - 1)
    return round(float(np.clip(1 - distortion.mean(), 0, 1)), 3)


class Grid:
    """A raster over the flood, for the water's travel from the dam."""

    def __init__(self, final: BaseGeometry):
        west, south, east, north = final.buffer(3 * CELL_M).bounds
        self.width = math.ceil((east - west) / CELL_M)
        self.height = math.ceil((north - south) / CELL_M)
        self.transform = from_origin(west, north, CELL_M, CELL_M)
        self.west, self.north = west, north
        self.flooded = self.mask(final)

    def mask(self, geom: BaseGeometry) -> np.ndarray:
        return rio_features.rasterize([geom], out_shape=(self.height, self.width), transform=self.transform,
                                      all_touched=True, dtype="uint8").astype(bool)

    def travel_from(self, start: Point, channel: BaseGeometry) -> np.ndarray:
        """Cost-weighted travel distance in metres from `start` (Dijkstra, 8 neighbours)."""
        fast = self.flooded | self.mask(channel)
        cost = np.where(fast, 1.0, float(DRY_LAND_COST))
        cost[~self.mask(self._near(fast))] = np.inf
        distance = np.full(cost.shape, np.inf)
        row, col = int((self.north - start.y) // CELL_M), int((start.x - self.west) // CELL_M)
        distance[row, col] = 0.0
        queue = [(0.0, row, col)]
        steps = [(dr, dc, CELL_M * math.hypot(dr, dc)) for dr in (-1, 0, 1) for dc in (-1, 0, 1) if dr or dc]
        while queue:
            d, r, c = heapq.heappop(queue)
            if d > distance[r, c]:
                continue
            for dr, dc, length in steps:
                nr, nc = r + dr, c + dc
                if 0 <= nr < self.height and 0 <= nc < self.width:
                    nd = d + length * (cost[r, c] + cost[nr, nc]) / 2
                    if nd < distance[nr, nc]:
                        distance[nr, nc] = nd
                        heapq.heappush(queue, (nd, nr, nc))
        return distance

    def _near(self, fast: np.ndarray) -> BaseGeometry:
        """Dry land the water may cross: within 1.5 km of water."""
        shapes = rio_features.shapes(fast.astype("uint8"), mask=fast, transform=self.transform)
        return ops.unary_union([shape(geom) for geom, _ in shapes]).buffer(1_500)

    def noise(self, seed: float) -> np.ndarray:
        """A smooth field in [-1, 1], different for every seed."""
        rows, cols = np.mgrid[0:self.height, 0:self.width] * (CELL_M / 1000)
        field = np.zeros(rows.shape)
        for wave, (kx, ky) in enumerate([(0.31, 0.19), (0.17, -0.37), (0.45, 0.29)]):
            field += np.sin(kx * cols + ky * rows + seed * 2.3 + wave * 1.1)
        return field / 3

    def polygons(self, cells: np.ndarray, grow: float = 0.0) -> BaseGeometry:
        cells = cells.astype("uint8")
        shapes = rio_features.shapes(cells, mask=cells.astype(bool), transform=self.transform)
        merged = ops.unary_union([shape(geom) for geom, _ in shapes])
        return merged.buffer(grow) if grow else merged


def clean(geom: BaseGeometry) -> BaseGeometry:
    """Simplify, drop slivers and return metres-projected (Multi)Polygon."""
    geom = geom.simplify(SIMPLIFY_METRES).buffer(0)
    polygons = [p for p in getattr(geom, "geoms", [geom]) if isinstance(p, Polygon) and p.area >= MIN_AREA_M2]
    return MultiPolygon(polygons) if polygons else Polygon()


def geojson(geom: BaseGeometry) -> dict | None:
    if geom.is_empty:
        return None
    data = mapping(to_degrees(geom))
    return json.loads(json.dumps(data), parse_float=lambda value: round(float(value), 5))


def iso(time: datetime) -> str:
    return time.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------

LAYERS = ("observed", "forecast", "remainder", "prediction")
HEADERS = {"Content-Type": "application/json", "User-Agent": "SAOL-flood-frames/1.0", "ngrok-skip-browser-warning": "1"}


def body_for(frame: dict, attribution: str | None) -> dict:
    return {
        "hoursAfter": frame["hoursAfter"],
        "at": frame["at"],
        "simulated": frame["simulated"],
        "observedAt": frame["observedAt"],
        "attribution": attribution,
        "confidence": frame["confidence"],
        "coverage": frame["coverage"],
        "falseAlarm": frame["falseAlarm"],
        **{layer: geojson(frame[layer]) for layer in LAYERS},
    }


def write_frames(directory: Path, frames: list[dict]) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for frame in frames:
        features = [
            {"type": "Feature", "properties": {"layer": layer}, "geometry": geojson(frame[layer])}
            for layer in LAYERS if not frame[layer].is_empty
        ]
        path = directory / f"frame_{frame['frame']}.geojson"
        path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
        print(f"Wrote {path} ({path.stat().st_size / 1e6:.2f} MB)")


def upload(server: str, frames: list[dict], attribution: str | None) -> None:
    headers = dict(HEADERS)
    key = authority_key()
    if key:
        headers["Authorization"] = f"Bearer {key}"
    # Start afresh: this also ends any replay that is running.
    response = requests.delete(f"{server}/api/v1/flood-replay/frames", headers=headers, timeout=30)
    check(response)
    for frame in frames:
        data = json.dumps(body_for(frame, attribution), separators=(",", ":"))
        response = requests.put(f"{server}/api/v1/flood-replay/frames/{frame['frame']}", data=data,
                                headers=headers, timeout=120)
        check(response)
        print(f"Uploaded frame {frame['frame']} (+{frame['hoursAfter']:g} h, {len(data) / 1e6:.2f} MB)")
    print(f"Loaded {len(frames)} frames on {server}. Step through them in the dashboard.")


def check(response: requests.Response) -> None:
    if response.status_code == 401:
        raise ValueError("The server needs the authority key: set SAOL_WRITE_KEY or server/.env")
    if response.status_code == 404:
        raise ValueError("The server has no flood replay. Update and restart it.")
    if not response.ok:
        raise ValueError(f"The server answered {response.status_code}: {response.text[:200]}")


if __name__ == "__main__":
    sys.exit(main())
