"""Download a before/after Sentinel-2 pair for Kherson and publish the AI flood estimate.

Runs without questions, for start.sh. It searches Copernicus for Sentinel-2
reflectance captures before and after the Kakhovka dam breach (6 June 2023),
takes the least cloudy capture in each window, downloads both with the
satellite downloader, and runs ml/publish.py flood-ensemble on the pair.

Needs CDSE_CLIENT_ID and CDSE_CLIENT_SECRET in the repository's .env (see
satellite/README.md) and SAOL_ESTIMATE_TOKEN in the environment, set to the
server's value.

    python ml/auto_flood.py [--server http://127.0.0.1:8787]
"""

import argparse
import json
import subprocess
import tempfile
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from main import load_request  # noqa: E402  (the downloader's request validation)
from satellite.auth import CopernicusClient, CopernicusError  # noqa: E402
from satellite.catalog import search, utc_string  # noqa: E402
from satellite.download import download  # noqa: E402

REGION = "kherson"
# 24 km square around Kherson city and the flooded left bank (satellite/bbox.py 46.64 32.62 24).
BBOX = [32.463271116, 46.532051206, 32.776728884, 46.747948794]
SIZE = 2400  # pixels across: about 10 m, the scale the models expect
BEFORE = ("2023-05-15", "2023-06-05")  # the dam broke early on 6 June 2023
AFTER = ("2023-06-06", "2023-06-20")


def request(start, end):
    return load_request_from({
        "region": REGION,
        "bbox": BBOX,
        "start_date": start,
        "end_date": end,
        "collection": "sentinel-2-l2a",
        "image_type": "reflectance",
        "width": SIZE,
        "height": SIZE,
        "format": "tiff",
    })


def load_request_from(config):
    # Reuse the downloader's checks on a temporary request file.
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as file:
        json.dump(config, file)
    path = Path(file.name)
    try:
        return load_request(path)
    finally:
        path.unlink(missing_ok=True)


def least_cloudy(client, config, label):
    captures = search(client, config)
    if not captures:
        raise CopernicusError(f"No Sentinel-2 capture of {REGION} {label} ({config['start_date']} to {config['end_date']}).")
    best = min(captures, key=lambda c: (c.cloud_cover if c.cloud_cover is not None else 101, c.timestamp))
    cloud = f", tile cloud cover {best.cloud_cover:g}%" if best.cloud_cover is not None else ""
    print(f"  {label}: {utc_string(best.timestamp)}{cloud}")
    return best


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--server", default="http://127.0.0.1:8787")
    args = parser.parse_args()
    try:
        images = {}
        with requests.Session() as session:
            client = CopernicusClient(ROOT / ".env", session)
            print("Choosing Sentinel-2 captures of Kherson:")
            for label, (start, end) in (("before", BEFORE), ("after", AFTER)):
                config = request(start, end)
                capture = least_cloudy(client, config, label)
                image, _, reused = download(client, config, capture, ROOT)
                print(f"  {'Reused' if reused else 'Downloaded'} {image.relative_to(ROOT)}")
                images[label] = image
    except requests.RequestException:
        print("Could not reach Copernicus. Check the network connection.", file=sys.stderr)
        return 1
    except (ValueError, OSError, CopernicusError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1

    publish = [sys.executable, str(ROOT / "ml" / "publish.py"), "flood-ensemble", REGION,
               str(images["after"]), "--before", str(images["before"]), "--server", args.server]
    return subprocess.run(publish, cwd=ROOT).returncode


if __name__ == "__main__":
    sys.exit(main())
