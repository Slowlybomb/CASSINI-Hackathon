"""Download and cache the data for the Oleshky Sands fire replay (6 to 8 June 2023).

Everything lands in fires/.cache/ (git ignores it), with a JSON sidecar that
records the source, the request and the observation time. Files already there are
reused, so a rerun is quick and works offline.

- Sentinel-2 L2A, 10 m, Copernicus Data Space (Sentinel Hub Process API): six
  reflectance bands (B02, B03, B04, B08, B11, B12) plus the scene classification,
  for each date in SCENES. Needs CDSE_CLIENT_ID and CDSE_CLIENT_SECRET in the root
  .env, as for the satellite downloader (see satellite/README.md).
- Copernicus DEM GLO-90 (GLO-30 needs extra account access), resampled to the
  same grid, from the same API. The sands are nearly flat, so 90 m is enough.
- EFFIS burnt areas 2023 (European Forest Fire Information System, Copernicus
  EMS), public WFS, no account needed.
- ERA5 hourly weather at the ignition point (temperature, humidity, 10 m wind),
  served without a key by Open-Meteo's historical API. ERA5 is the Copernicus
  Climate Change Service reanalysis.

Usage, from the repository root:
    python fires/fetch.py            # download what is missing
    python fires/fetch.py --refresh  # download everything again
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(__file__).resolve().parent / ".cache"
sys.path.insert(0, str(ROOT))

# ---------------------------------------------------------------------------
# The event: edit here to replay a different fire.
# ---------------------------------------------------------------------------

#: Where the fire started (lon, lat), as reported for 6 June 2023.
IGNITION = (32.792, 46.5359)
#: The first satellite detection near the ignition: EFFIS burnt area 219342, first
#: hotspot 2023-06-06 08:56 UTC. The replay counts hours from here.
DETECTED_AT = datetime(2023, 6, 6, 8, 56, tzinfo=timezone.utc)
#: Other starts in the same fire: EFFIS burnt area 216553, 2 km east, first detected
#: 2023-06-07 08:01 UTC. Its point is the middle of the EFFIS outline (approximate).
OTHER_STARTS = [((32.838, 46.543), datetime(2023, 6, 7, 8, 1, tzinfo=timezone.utc), "EFFIS 216553")]
#: The area modelled: west, south, east, north (about 18 km by 18 km).
BBOX = (32.68, 46.46, 32.92, 46.62)
#: Pixels for 10 m across BBOX.
WIDTH, HEIGHT = 1840, 1780

#: Sentinel-2 dates. Orbit 107 (3, 8, 18, 23 June) covers the ignition; orbit 064
#: (5 June) only the eastern part, used to fill clouds in the "before" image.
SCENES = {
    "before": ["2023-06-03", "2023-06-05"],   # before the fire, first clear pixel wins
    "during": ["2023-06-08"],                 # 48 h after detection: burnt so far, through smoke
    "after": ["2023-06-23", "2023-06-18"],    # the burn scar, for the fire_s2 model
}
#: Weather for the simulation: from the day before detection to two days after.
WEATHER_DAYS = ("2023-06-05", "2023-06-09")

PROCESS_URL = "https://sh.dataspace.copernicus.eu/process/v1"
EFFIS_WFS = "https://maps.effis.emergency.copernicus.eu/effis"
ERA5_URL = "https://archive-api.open-meteo.com/v1/archive"
HEADERS = {"User-Agent": "SAOL-fire-replay/1.0"}

# Six reflectance bands scaled by 10,000, then the scene classification (SCL).
S2_EVALSCRIPT = """//VERSION=3
function setup() {
  return { input: ['B02','B03','B04','B08','B11','B12','SCL','dataMask'], output: { bands: 7, sampleType: 'UINT16' } };
}
function evaluatePixel(s) {
  if (!s.dataMask) return [0, 0, 0, 0, 0, 0, 0];
  return [s.B02 * 10000, s.B03 * 10000, s.B04 * 10000, s.B08 * 10000, s.B11 * 10000, s.B12 * 10000, s.SCL];
}"""

DEM_EVALSCRIPT = """//VERSION=3
function setup() { return { input: ['DEM'], output: { bands: 1, sampleType: 'FLOAT32' } }; }
function evaluatePixel(s) { return [s.DEM]; }"""


def scene_path(date: str) -> Path:
    return CACHE / f"s2_{date}.tif"


DEM_PATH = CACHE / "dem.tif"
EFFIS_PATH = CACHE / "effis_2023.geojson"
WEATHER_PATH = CACHE / "era5.json"


# ---------------------------------------------------------------------------
# Downloads
# ---------------------------------------------------------------------------

def process_body(data: dict, evalscript: str) -> dict:
    return {
        "input": {
            "bounds": {"bbox": list(BBOX), "properties": {"crs": "http://www.opengis.net/def/crs/OGC/1.3/CRS84"}},
            "data": [data],
        },
        "output": {"width": WIDTH, "height": HEIGHT,
                   "responses": [{"identifier": "default", "format": {"type": "image/tiff"}}]},
        "evalscript": evalscript,
    }


def save(path: Path, content: bytes, sidecar: dict) -> None:
    path.write_bytes(content)
    sidecar = {**sidecar, "downloadedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    path.with_suffix(path.suffix + ".json").write_text(json.dumps(sidecar, indent=2))
    print(f"Saved {path.relative_to(ROOT)} ({len(content) / 1e6:.1f} MB)")


def copernicus(session: requests.Session):
    from satellite.auth import CopernicusClient
    return CopernicusClient(ROOT / ".env", session)


def fetch_scene(client, date: str) -> None:
    """One day's Sentinel-2 L2A mosaic over BBOX. The sidecar records the acquisition time."""
    from satellite.catalog import search
    found = search(client, {"bbox": list(BBOX), "start_date": date, "end_date": date, "collection": "sentinel-2-l2a"})
    if not found:
        raise ValueError(f"No Sentinel-2 acquisition over the fire on {date}")
    data = {"type": "sentinel-2-l2a",
            "dataFilter": {"timeRange": {"from": f"{date}T00:00:00Z", "to": f"{date}T23:59:59Z"}}}
    response = client.post(PROCESS_URL, "Sentinel-2 download", process_body(data, S2_EVALSCRIPT), "image/tiff")
    save(scene_path(date), response.content, {
        "source": "Copernicus Sentinel-2 L2A, Copernicus Data Space Ecosystem",
        "bands": ["B02", "B03", "B04", "B08", "B11", "B12", "SCL"],
        "scale": "reflectance x 10000; SCL scene class",
        "bbox": BBOX,
        "observedAt": found[0].timestamp.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "products": [a.product_id for a in found],
        "cloudCover": [a.cloud_cover for a in found],
    })


def fetch_dem(client) -> None:
    data = {"type": "dem", "dataFilter": {"demInstance": "COPERNICUS_90"}}
    response = client.post(PROCESS_URL, "DEM download", process_body(data, DEM_EVALSCRIPT), "image/tiff")
    save(DEM_PATH, response.content, {"source": "Copernicus DEM GLO-90", "units": "metres", "bbox": BBOX})


def fetch_effis() -> None:
    """EFFIS burnt-area polygons of 2023 within 5 km of BBOX."""
    west, south, east, north = BBOX
    params = {
        "service": "WFS", "version": "1.1.0", "request": "GetFeature", "typename": "ms:modis.ba.poly.2023",
        # WFS 1.1.0 with EPSG:4326 takes latitude first.
        "bbox": f"{south - 0.05},{west - 0.07},{north + 0.05},{east + 0.07},EPSG:4326",
        "outputformat": "geojson",
    }
    response = requests.get(EFFIS_WFS, params=params, headers=HEADERS, timeout=120)
    response.raise_for_status()
    collection = response.json()
    if collection.get("type") != "FeatureCollection":
        raise ValueError("EFFIS returned something other than GeoJSON")
    save(EFFIS_PATH, json.dumps(collection).encode(), {
        "source": "EFFIS burnt areas 2023 (European Forest Fire Information System, Copernicus EMS)",
        "service": EFFIS_WFS, "layer": params["typename"], "features": len(collection["features"]),
    })


def fetch_weather() -> None:
    lon, lat = IGNITION
    params = {
        "latitude": lat, "longitude": lon, "start_date": WEATHER_DAYS[0], "end_date": WEATHER_DAYS[1],
        "hourly": "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation",
        "models": "era5", "timezone": "UTC", "wind_speed_unit": "kmh",
    }
    response = requests.get(ERA5_URL, params=params, headers=HEADERS, timeout=60)
    response.raise_for_status()
    hourly = response.json()["hourly"]
    save(WEATHER_PATH, json.dumps(hourly).encode(), {
        "source": "ERA5 hourly reanalysis (Copernicus Climate Change Service), via Open-Meteo",
        "point": IGNITION, "days": WEATHER_DAYS, "units": "°C, %, km/h, degrees (from), mm",
    })


def fetch(refresh: bool = False) -> None:
    CACHE.mkdir(exist_ok=True)
    dates = [d for group in SCENES.values() for d in group]
    missing = [d for d in dates if refresh or not scene_path(d).exists()]
    if missing or refresh or not DEM_PATH.exists():
        with requests.Session() as session:
            client = copernicus(session)
            for date in missing:
                fetch_scene(client, date)
            if refresh or not DEM_PATH.exists():
                fetch_dem(client)
    if refresh or not EFFIS_PATH.exists():
        fetch_effis()
    if refresh or not WEATHER_PATH.exists():
        fetch_weather()


def main() -> int:
    parser = argparse.ArgumentParser(description="Download the data for the Oleshky Sands fire replay.")
    parser.add_argument("--refresh", action="store_true", help="download everything again")
    args = parser.parse_args()
    try:
        fetch(args.refresh)
    except (requests.RequestException, ValueError, RuntimeError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    print("All fire data is in fires/.cache/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
