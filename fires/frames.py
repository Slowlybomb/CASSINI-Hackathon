"""Build the fire forecast replay frames and load them into the SAOL server.

The Oleshky Sands fire, south of the Dnipro in Kherson Oblast, was first detected
by satellite at 08:56 UTC on 6 June 2023, the day the Kakhovka dam was breached.
This script forecasts its spread from the ignition point, frame by frame, and
sets each forecast against what Sentinel-2 saw:

- **AI forecast** for a frame: the spread model (spread.py) run as an ensemble
  of 12 members from the ignition, with fuel from the Sentinel-2 image before
  the fire, the risk index from ml/risk_models.py, the Copernicus DEM and ERA5
  hourly weather. Members differ in wind direction, wind speed and fuel rate;
  the forecast is where at least half of them have the fire. Confidence: the
  share of the area any member burns that 80% of members agree on. The weather
  is the reanalysis, standing in for the forecast available at the time.
- **Observed burn** for a frame. The last frame, 48 h after detection, is the
  Sentinel-2 image of 8 June 08:57 UTC: land the fire_s2 model (Ady's U-Net)
  maps as burnt in the clear images of 18 and 23 June, where the 8 June image
  already shows the burn (NBR drop). Burns further than 1.5 km from the ignition
  are other fires. Earlier frames are simulated: the part of that burn the fire
  had reached by then, growing outward from the ignition in step with the
  weather's burning hours.
- **EFFIS reference**: the European Forest Fire Information System's mapped
  burnt areas for the same fire, a check independent of SAOL's models. Only the
  dashboard draws it.

For each frame it uploads the same layers as the flood replay (`observed`,
`forecast`, `remainder`, `prediction`), already cut against each other.

Usage, from the repository root (run fires/fetch.py once first; it needs the
CDSE keys in .env):
    python fires/frames.py                       # server on http://localhost:8787
    python fires/frames.py --server https://….ngrok-free.dev
    python fires/frames.py --dry-run out/        # write GeoJSON and a preview, don't upload

The server's authority key is read from SAOL_WRITE_KEY or server/.env.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import rasterio
import requests
import shapely
from rasterio import features as rio_features
from rasterio.enums import Resampling
from rasterio.warp import reproject
from scipy import ndimage
from shapely import ops
from shapely.geometry import MultiPolygon, Point, Polygon, mapping, shape
from shapely.geometry.base import BaseGeometry

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "ml"))

import fetch  # noqa: E402
sys.path.insert(0, str(ROOT / "floods"))
from timeline import STEPS  # noqa: E402
from spread import SpreadModel, Weather, fuel_moisture, moisture_damping, wind_factor  # noqa: E402

# ---------------------------------------------------------------------------
# The replay: edit here to change the frames.
# ---------------------------------------------------------------------------

#: Hours after detection for each shared replay step (floods/timeline.py). Steps
#: before detection have no fire. The last is the Sentinel-2 image of 8 June 08:57 UTC.
FRAME_HOURS = [round((at - fetch.DETECTED_AT) / timedelta(hours=1), 2) for at in STEPS]
#: Burns this far from a start belong to this fire; farther ones are other fires.
SAME_FIRE_M = 1_500
#: Patches this close to one already taken are the same fire too (wind-blown embers, gaps in the map).
LINK_CELLS = 10            # 300 m on the 30 m grid
#: Burnt land must show at least this drop in NBR (before minus after). Grass on sand
#: has a low NBR to begin with, so its burn shows only a small drop.
MIN_NBR_DROP = 0.05
#: Forecast ensemble.
MEMBERS = 12
WIND_DIRECTION_SD = 15.0   # degrees
WIND_SPEED_SD = 0.20       # log scale
FUEL_RATE_SD = 0.35        # log scale
SEED = 2023

#: Rate of spread with no wind, no slope and dry fuel, metres per minute.
#: Typical surface fire values for each fuel (Rothermel / Scott & Burgan ranges).
RATE_GRASS = 1.5           # dry grass and shrub on sand
RATE_FOREST = 0.8          # pine plantation litter and understorey
RATE_GREEN = 0.05          # irrigated crops and wet meadows in June
RATE_UNKNOWN = 0.5         # under cloud in every "before" image

STEP = 3                   # model grid: 3 x 10 m Sentinel-2 pixels = 30 m
SIMPLIFY_METRES = 15
MIN_AREA_M2 = 2_000

SOURCE = ("SAOL fire replay: Copernicus Sentinel-2 (fire_s2 model), Copernicus DEM, ERA5 weather "
          "(fires/frames.py)")
ATTRIBUTION = "Contains modified Copernicus Sentinel data 2023; ERA5 (Copernicus Climate Change Service); EFFIS"
EFFIS_ATTRIBUTION = "EFFIS, European Forest Fire Information System (Copernicus EMS)"

# Local metric projection around the fire (equirectangular, good to <0.5% here).
_LAT0 = fetch.IGNITION[1]
_MX = 111_320 * math.cos(math.radians(_LAT0))
_MY = 110_574


def to_metres(geom: BaseGeometry) -> BaseGeometry:
    return shapely.transform(geom, lambda xy: xy * (_MX, _MY))


def to_degrees(geom: BaseGeometry) -> BaseGeometry:
    return shapely.transform(geom, lambda xy: xy / (_MX, _MY))


# ---------------------------------------------------------------------------
# Inputs
# ---------------------------------------------------------------------------

#: Scene classes that are ground: dark area, vegetation, bare soil, water, unclassified.
GROUND = [2, 4, 5, 6, 7]


def read_scene(date: str) -> tuple[np.ndarray, np.ndarray, rasterio.Affine]:
    """Reflectance (6, H, W) from 0 to 1, and where the pixel is clear ground."""
    path = fetch.scene_path(date)
    if not path.exists():
        raise ValueError(f"{path.relative_to(ROOT)} is missing. Run python fires/fetch.py first.")
    with rasterio.open(path) as source:
        data = source.read().astype(np.float32)
        transform = source.transform
    reflectance = data[:6] / 10_000
    clear = np.isin(data[6], GROUND) & (data[:6].sum(0) > 0)
    return reflectance, clear, transform


def composite(dates: list[str]) -> tuple[np.ndarray, np.ndarray, rasterio.Affine]:
    """The first clear pixel from each date in turn."""
    result, clear, transform = read_scene(dates[0])
    for date in dates[1:]:
        more, more_clear, _ = read_scene(date)
        fill = ~clear & more_clear
        result[:, fill] = more[:, fill]
        clear |= more_clear
    return result, clear, transform


def ratio(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    with np.errstate(all="ignore"):
        return np.nan_to_num((a - b) / (a + b))


def nbr(r: np.ndarray) -> np.ndarray:
    return ratio(r[3], r[5])


def coarse(values: np.ndarray) -> np.ndarray:
    """Average 10 m pixels into 30 m cells."""
    h, w = values.shape[-2] // STEP * STEP, values.shape[-1] // STEP * STEP
    v = values[..., :h, :w]
    return v.reshape(*v.shape[:-2], h // STEP, STEP, w // STEP, STEP).mean(axis=(-3, -1))


def load_weather(start: datetime) -> tuple[Weather, float]:
    """ERA5 hourly weather, and the hour of `start` within it."""
    hourly = json.loads(fetch.WEATHER_PATH.read_text())
    first = datetime.fromisoformat(hourly["time"][0]).replace(tzinfo=timezone.utc)
    weather = Weather(
        np.array(hourly["temperature_2m"], float), np.array(hourly["relative_humidity_2m"], float),
        np.array(hourly["wind_speed_10m"], float), np.array(hourly["wind_direction_10m"], float))
    return weather, (start - first) / timedelta(hours=1)


def fuel_rate(before: np.ndarray, clear: np.ndarray, dem30: np.ndarray) -> np.ndarray:
    """Rate of spread for each 30 m cell from the image before the fire, scaled by the risk index."""
    ndvi, ndmi = ratio(before[3], before[2]), ratio(before[3], before[4])
    mndwi = ratio(before[1], before[4])
    rate = np.zeros(ndvi.shape, np.float32)
    grass = (ndvi >= 0.12) & (ndvi < 0.30) & (ndmi < 0.20)
    woody = (ndvi >= 0.30) & (ndmi < 0.35)
    green = ((ndvi >= 0.12) & ~grass & ~woody)
    rate[grass] = RATE_GRASS
    rate[woody] = RATE_FOREST
    rate[green] = RATE_GREEN
    rate[mndwi > 0.1] = 0
    rate[~clear] = RATE_UNKNOWN
    rate30 = coarse(rate)
    # Ady's wildfire risk index (dry vegetation, dry surroundings, fuel amount, slope,
    # low NBR), ranked within the map: drier than usual here runs faster.
    from risk_models import fire_index
    risk, ok = fire_index(coarse(before), dem30)
    return rate30 * np.where(ok, 0.6 + 0.8 * risk, 1.0)


def read_dem(shape30: tuple[int, int], transform30: rasterio.Affine) -> np.ndarray:
    dem = np.zeros(shape30, np.float32)
    with rasterio.open(fetch.DEM_PATH) as source:
        reproject(source.read(1).astype(np.float32), dem, src_transform=source.transform, src_crs=source.crs,
                  dst_transform=transform30, dst_crs=source.crs, resampling=Resampling.bilinear)
    return dem


def fire_s2_burnt(after: np.ndarray, clear: np.ndarray) -> np.ndarray:
    """Ady's fire_s2 U-Net on the false-colour image after the fire: True where burnt."""
    from predict import load, norm
    session, card = load("fire_s2")
    # The same false colour as ml/make_inputs.py: B12, B08, B04.
    image = (np.clip(np.stack([after[5], after[3], after[2]]) / 0.4, 0, 1) ** (1 / 1.3) * 255).astype(np.uint8)
    image[:, ~clear] = 0
    tile, overlap = 512, 64
    _, height, width = image.shape
    scores = np.zeros((2, height, width), np.float32)
    counts = np.zeros((height, width), np.float32)
    for y in range(0, max(height - overlap, 1), tile - overlap):
        for x in range(0, max(width - overlap, 1), tile - overlap):
            y0, x0 = min(y, max(height - tile, 0)), min(x, max(width - tile, 0))
            patch = image[:, y0:y0 + tile, x0:x0 + tile]
            ph, pw = patch.shape[1:]
            padded = np.zeros((3, -(-ph // 32) * 32, -(-pw // 32) * 32), np.uint8)
            padded[:, :ph, :pw] = patch
            out = session.run(None, {"image": norm(padded, card)})[0][0, :, :ph, :pw]
            e = np.exp(out - out.max(0))
            scores[:, y0:y0 + ph, x0:x0 + pw] += e / e.sum(0)
            counts[y0:y0 + ph, x0:x0 + pw] += 1
    return (scores[1] > scores[0]) & clear


# ---------------------------------------------------------------------------
# Frames
# ---------------------------------------------------------------------------

class Scene:
    """Everything on the 30 m model grid."""

    def __init__(self) -> None:
        before, before_clear, transform = composite(fetch.SCENES["before"])
        during, during_clear, _ = read_scene(fetch.SCENES["during"][0])
        after, after_clear, _ = composite(fetch.SCENES["after"])
        self.transform = transform * transform.scale(STEP, STEP)
        shape30 = coarse(before[0]).shape
        self.dem = read_dem(shape30, self.transform)
        self.rate = fuel_rate(before, before_clear, self.dem)

        # Where and when the fire started: the reported ignition, then other starts in
        # the same fire (fetch.OTHER_STARTS), in hours after the first detection.
        starts = [(fetch.IGNITION, fetch.DETECTED_AT)] + [(p, at) for p, at, _ in fetch.OTHER_STARTS]
        self.starts = []
        for (lon, lat), at in starts:
            col, row = ~self.transform * (lon, lat)
            self.starts.append(((int(row), int(col)), (at - fetch.DETECTED_AT) / timedelta(hours=1)))
        self.ignition = self.starts[0][0]

        # The burn scar. fire_s2 maps burnt land in the clear images of 18 and 23 June,
        # but alone it also takes bare sand for burn scars, so a pixel counts only
        # where NBR also dropped between before and after (it changed).
        model = fire_s2_burnt(after, after_clear)
        burnt = model & before_clear & (nbr(before) - nbr(after) > MIN_NBR_DROP)
        cells = coarse(burnt.astype(np.float32)) >= 0.5
        cells = ndimage.binary_closing(cells, iterations=2) & (coarse(burnt.astype(np.float32)) > 0)
        # Which patches are this fire's: near the ignition, and not a later fire. A
        # patch that the 8 June image (08:57 UTC, 48 h after detection) sees clearly
        # with no burn on it yet burnt later. Under the 8 June smoke it can't be told.
        clear_june_8 = coarse(during_clear.astype(np.float32)) >= 0.5
        darkened = coarse((nbr(before) - nbr(during) > MIN_NBR_DROP / 2).astype(np.float32)) >= 0.3
        self.observed_cells = self._this_fire(cells, clear_june_8, darkened)
        self.model_pixels = int(model.sum())
        self.confirmed_pixels = int(burnt.sum())
        print(f"Observed burn by 8 June: {self.observed_cells.sum() * self.cell_area / 1e4:.0f} ha")

    @property
    def cell_m(self) -> tuple[float, float]:
        return abs(self.transform.a) * _MX, abs(self.transform.e) * _MY

    @property
    def cell_area(self) -> float:
        w, h = self.cell_m
        return w * h

    def _this_fire(self, cells: np.ndarray, clear_june_8: np.ndarray, darkened: np.ndarray) -> np.ndarray:
        """This fire's burnt patches: those within SAME_FIRE_M of a start, then any
        within LINK_M of a patch already taken, leaving out patches that burnt after 8 June."""
        labels, _ = ndimage.label(cells, structure=np.ones((3, 3)))
        rows, cols = np.indices(cells.shape)
        w, h = self.cell_m
        reach = np.zeros(cells.shape, bool)
        for (r0, c0), _ in self.starts:
            reach |= np.hypot((rows - r0) * h, (cols - c0) * w) <= SAME_FIRE_M
        link = np.hypot(*np.mgrid[-LINK_CELLS:LINK_CELLS + 1, -LINK_CELLS:LINK_CELLS + 1]) <= LINK_CELLS
        kept: set[int] = set()
        checked: set[int] = set()
        while True:
            new = set(np.unique(labels[reach & cells]).tolist()) - checked - {0}
            if not new:
                break
            for label in new:
                checked.add(label)
                patch = labels == label
                seen = patch & clear_june_8
                later = seen.sum() >= 0.6 * patch.sum() and (seen & darkened).sum() < 0.05 * seen.sum()
                if not later:
                    kept.add(label)
            reach = ndimage.binary_dilation(np.isin(labels, list(kept)), structure=link)
        return np.isin(labels, list(kept))

    def polygons(self, cells: np.ndarray) -> BaseGeometry:
        cells = cells.astype("uint8")
        shapes = rio_features.shapes(cells, mask=cells.astype(bool), transform=self.transform)
        merged = ops.unary_union([shape(geom) for geom, _ in shapes]) if cells.any() else Polygon()
        return to_metres(merged)


def burning_hours(weather: Weather, start: float, hours: float) -> np.ndarray:
    """Cumulative fire weather (moisture damping x wind) from start, for timing the observed growth."""
    damping = moisture_damping(fuel_moisture(weather.temperature_c, weather.humidity))
    drive = damping * np.array([wind_factor(u) for u in weather.wind_kmh])
    first = int(start)
    return np.cumsum(drive[first:first + int(math.ceil(hours)) + 1])


def observed_timing(scene: Scene, weather: Weather, start: float) -> np.ndarray:
    """Hours after detection when the fire reached each observed cell (simulated growth).

    Each observed cell belongs to the nearest start (distance through burnable
    land, no wind). Each start's part grows outward from it, from its detection to
    8 June, at the pace the weather allowed: by a time, it covers the share of its
    final area that the weather's cumulative burning potential since its start gives.
    """
    flat = Weather(np.full(weather.hours, 25.0), np.full(weather.hours, 30.0),
                   np.zeros(weather.hours), np.zeros(weather.hours))
    rate = np.where(scene.observed_cells, 1.0, np.where(scene.rate > 0, 0.25, 0.0))
    model = SpreadModel(rate, scene.dem * 0, scene.cell_m[0], flat)
    distances = np.stack([model.arrival(cell) for cell, _ in scene.starts])
    nearest = distances.argmin(axis=0)
    final_hours = FRAME_HOURS[-1]
    timing = np.full(scene.rate.shape, np.inf)
    for index, (_, begins) in enumerate(scene.starts):
        cells = scene.observed_cells & (nearest == index) & np.isfinite(distances[index])
        if not cells.any():
            continue
        potential = burning_hours(weather, start + begins, final_hours - begins)
        potential = potential / potential[-1]
        reached = distances[index][cells]
        # Rank by distance -> share of this part -> hour of the weather's potential.
        order = np.argsort(np.argsort(reached)) / max(len(reached) - 1, 1)
        timing[cells] = begins + np.interp(order, potential, np.arange(len(potential)))
    return timing


def forecast_ensemble(scene: Scene, weather: Weather, start: float) -> np.ndarray:
    """Arrival hours after detection for each member: (MEMBERS, H, W)."""
    model = SpreadModel(scene.rate, scene.dem, scene.cell_m[0], weather)
    rng = np.random.default_rng(SEED)
    horizon = start + FRAME_HOURS[-1] + 0.5
    runs = []
    for member in range(MEMBERS):
        # Member 0 is the unperturbed run.
        offset = 0.0 if member == 0 else float(rng.normal(0, WIND_DIRECTION_SD))
        speed = 1.0 if member == 0 else float(np.exp(rng.normal(0, WIND_SPEED_SD)))
        fuel = 1.0 if member == 0 else float(np.exp(rng.normal(0, FUEL_RATE_SD)))
        # Each start is forecast from its detection on; the fire is where any of them reached.
        arrival = np.min([
            model.arrival(cell, wind_from_offset=offset, wind_scale=speed, rate_scale=fuel,
                          start_hour=start + begins, horizon_hours=horizon)
            for cell, begins in scene.starts
        ], axis=0) - start
        runs.append(arrival)
        burnt = np.isfinite(arrival).sum() * scene.cell_area / 1e4
        print(f"  member {member:2d}: wind {offset:+5.1f}°, x{speed:.2f}; fuel x{fuel:.2f} -> {burnt:5.0f} ha in 48 h")
    return np.stack(runs)


def build_frames(scene: Scene, weather: Weather, start: float) -> list[dict]:
    timing = observed_timing(scene, weather, start)
    runs = forecast_ensemble(scene, weather, start)
    built = []
    previous_observed: BaseGeometry = Polygon()
    for index, hours in enumerate(FRAME_HOURS):
        last = index == len(FRAME_HOURS) - 1
        observed = clean(scene.polygons(scene.observed_cells if last else timing <= hours))
        probability = (runs <= hours).mean(axis=0)
        forecast = clean(scene.polygons(probability >= 0.5))
        likely, possible = (probability >= 0.8).sum(), (probability >= 0.2).sum()
        hit = forecast.intersection(observed).area
        built.append({
            "frame": index,
            "hoursAfter": max(hours, 0.0),
            "at": iso(STEPS[index]),
            "simulated": not last,
            "observed": observed,
            "forecast": clean(forecast.difference(previous_observed)),
            "remainder": clean(forecast.difference(observed)),
            "prediction": forecast,
            "confidence": round(likely / possible, 3) if possible else None,
            "coverage": round(hit / observed.area, 3) if observed.area else None,
            "falseAlarm": round(1 - hit / forecast.area, 3) if forecast.area else None,
        })
        previous_observed = observed
        f = built[-1]
        print(f"Frame {index}: {hours:+.1f} h, observed {observed.area / 1e4:.0f} ha, forecast {forecast.area / 1e4:.0f} ha, "
              f"confidence {f['confidence'] or 0:.0%}, covered {f['coverage'] or 0:.0%}, false alarm {f['falseAlarm'] or 0:.0%}")
    return built


def effis_reference(scene: Scene, observed: BaseGeometry) -> dict | None:
    """EFFIS polygons of this fire: first detected 6 or 7 June, within SAME_FIRE_M of a start."""
    collection = json.loads(fetch.EFFIS_PATH.read_text())
    ignition = to_metres(ops.unary_union([Point(fetch.IGNITION)] + [Point(p) for p, _, _ in fetch.OTHER_STARTS]))
    matched = []
    for feature in collection["features"]:
        p = feature["properties"]
        if not ("2023-06-06" <= p["FIREDATE"][:10] <= "2023-06-07"):
            continue
        geom = to_metres(shape(feature["geometry"]))
        if geom.distance(ignition) <= SAME_FIRE_M:
            matched.append((p, geom))
    if not matched:
        return None
    reference = ops.unary_union([g for _, g in matched]).buffer(0)
    first = min(p["FIREDATE"] for p, _ in matched)
    last = max(p["FINALDATE"] for p, _ in matched)
    ids = ", ".join(sorted(p["id"] for p, _ in matched))
    return {"geometry": reference, "ids": ids, "first": first, "last": last,
            "areaHa": sum(float(p["AREA_HA"]) for p, _ in matched)}


def comparison(frames: list[dict], reference: dict | None) -> dict:
    """Final-frame areas and overlaps: forecast, SAOL's observed burn, EFFIS."""
    final = frames[-1]
    forecast, observed = final["prediction"], final["observed"]

    def iou(a: BaseGeometry, b: BaseGeometry) -> float | None:
        union = a.union(b).area
        return round(a.intersection(b).area / union, 3) if union else None

    result = {
        "forecastHa": round(forecast.area / 1e4),
        "observedHa": round(observed.area / 1e4),
        "forecastVsObservedIou": iou(forecast, observed),
    }
    if reference:
        effis = reference["geometry"]
        result.update({
            "effisHa": round(effis.area / 1e4),
            "effisReportedHa": round(reference["areaHa"]),
            "observedVsEffisIou": iou(observed, effis),
            "forecastVsEffisIou": iou(forecast, effis),
            "forecastCoversEffis": round(forecast.intersection(effis).area / effis.area, 3) if effis.area else None,
        })
    return result


def clean(geom: BaseGeometry) -> BaseGeometry:
    """Simplify, drop slivers and return a (Multi)Polygon in metres."""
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
HEADERS = {"Content-Type": "application/json", "User-Agent": "SAOL-fire-frames/1.0", "ngrok-skip-browser-warning": "1"}


def frame_body(frame: dict) -> dict:
    return {
        "hoursAfter": frame["hoursAfter"],
        "at": frame["at"],
        "simulated": frame["simulated"],
        "attribution": ATTRIBUTION,
        "confidence": frame["confidence"],
        "coverage": frame["coverage"],
        "falseAlarm": frame["falseAlarm"],
        **{layer: geojson(frame[layer]) for layer in LAYERS},
    }


def info_body(reference: dict | None, stats: dict) -> dict:
    lon, lat = fetch.IGNITION
    return {
        "title": "Oleshky Sands fire",
        "origin": [lon, lat],
        "startedAt": iso(fetch.DETECTED_AT),
        "starts": [{"position": [lon, lat], "at": iso(fetch.DETECTED_AT), "label": "Reported ignition"}] + [
            {"position": list(p), "at": iso(at), "label": f"Second start ({label}, approximate)"}
            for p, at, label in fetch.OTHER_STARTS
        ],
        "comparison": stats,
        "reference": None if reference is None else {
            "label": f"EFFIS burnt area ({reference['ids']})",
            "source": f"EFFIS burnt areas 2023, MODIS/VIIRS and Sentinel-2 mapping; "
                      f"first detected {reference['first']} UTC, last {reference['last']} UTC",
            "observedAt": iso(datetime.fromisoformat(reference["last"][:19]).replace(tzinfo=timezone.utc)),
            "attribution": EFFIS_ATTRIBUTION,
            "geometry": geojson(reference["geometry"]),
        },
    }


def write_frames(directory: Path, frames: list[dict], info: dict, scene: Scene) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for frame in frames:
        features = [
            {"type": "Feature", "properties": {"layer": layer}, "geometry": geojson(frame[layer])}
            for layer in LAYERS if not frame[layer].is_empty
        ]
        path = directory / f"frame_{frame['frame']}.geojson"
        path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
        print(f"Wrote {path} ({path.stat().st_size / 1e6:.2f} MB)")
    (directory / "info.json").write_text(json.dumps(info, indent=2))
    preview(directory / "preview.png", frames, info, scene)


def preview(path: Path, frames: list[dict], info: dict, scene: Scene) -> None:
    """Final frame on the fuel map: forecast orange, observed red, EFFIS cyan, ignition yellow."""
    from PIL import Image, ImageDraw
    rate = scene.rate / max(float(scene.rate.max()), 1e-6)
    base = (np.stack([rate * 90, rate * 140, rate * 80], -1) + 20).astype(np.uint8)
    image = Image.fromarray(base).resize((base.shape[1] * 2, base.shape[0] * 2), Image.NEAREST)
    draw = ImageDraw.Draw(image, "RGBA")
    inverse = ~scene.transform

    def outline(geom: BaseGeometry, color, width=2, fill=None):
        for polygon in getattr(geom, "geoms", [geom]):
            if polygon.is_empty:
                continue
            points = [tuple(2 * v for v in inverse * xy) for xy in to_degrees(polygon).exterior.coords]
            if fill:
                draw.polygon(points, fill=fill)
            draw.line(points, fill=color, width=width)

    final = frames[-1]
    outline(final["prediction"], (255, 150, 0, 255), 2, (255, 150, 0, 70))
    outline(final["observed"], (220, 30, 30, 255), 2, (220, 30, 30, 90))
    if info["reference"]:
        outline(to_metres(shape(info["reference"]["geometry"])), (0, 210, 255, 255), 2)
    r, c = scene.ignition
    draw.ellipse([2 * c - 6, 2 * r - 6, 2 * c + 6, 2 * r + 6], outline=(255, 255, 0, 255), width=3)
    image.save(path)
    print(f"Wrote {path}")


def authority_key() -> str | None:
    import os
    key = os.environ.get("SAOL_WRITE_KEY")
    if key:
        return key
    env = ROOT / "server" / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("SAOL_WRITE_KEY="):
                return line.split("=", 1)[1].strip() or None
    return None


def check(response: requests.Response) -> None:
    if response.status_code == 401:
        raise ValueError("The server needs the authority key. Set SAOL_WRITE_KEY or add it to server/.env.")
    if not response.ok:
        raise ValueError(f"The server answered {response.status_code}: {response.text[:300]}")


def upload(server: str, frames: list[dict], info: dict) -> None:
    headers = dict(HEADERS)
    key = authority_key()
    if key:
        headers["Authorization"] = f"Bearer {key}"
    api = f"{server}/api/v1/fire-replay"
    # Start afresh: this also ends the fire replay if it is running.
    check(requests.delete(f"{api}/frames", headers=headers, timeout=30))
    for frame in frames:
        check(requests.put(f"{api}/frames/{frame['frame']}", headers=headers, data=json.dumps(frame_body(frame)),
                           timeout=60))
    check(requests.put(f"{api}/info", headers=headers, data=json.dumps(info), timeout=60))
    print(f"Uploaded {len(frames)} fire replay frames to {server}")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description="Build the fire forecast replay frames and load them into SAOL.")
    parser.add_argument("--server", default="http://localhost:8787", help="SAOL server address")
    parser.add_argument("--dry-run", metavar="DIR", type=Path, help="write GeoJSON and a preview here instead of uploading")
    args = parser.parse_args()
    server = args.server.rstrip("/")
    try:
        fetch.fetch()
        weather, start = load_weather(fetch.DETECTED_AT)
        scene = Scene()
        frames = build_frames(scene, weather, start)
        reference = effis_reference(scene, frames[-1]["observed"])
        stats = comparison(frames, reference)
        print("Comparison: " + ", ".join(f"{k} {v}" for k, v in stats.items()))
        info = info_body(reference, stats)
        if args.dry_run:
            write_frames(args.dry_run, frames, info, scene)
        else:
            upload(server, frames, info)
    except (requests.RequestException, ValueError, RuntimeError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
