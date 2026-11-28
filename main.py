import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

import requests

from satellite.auth import CopernicusClient, CopernicusError
from satellite.catalog import search, utc_string
from satellite.download import download


ROOT = Path(__file__).resolve().parent


def load_request(path):
    try:
        config = json.loads(path.read_text(encoding="utf-8"))
    except ValueError as error:
        raise ValueError("Request file must contain valid UTF-8 JSON.") from error
    if not isinstance(config, dict):
        raise ValueError("Request JSON must be an object.")

    region = config.get("region")
    if (
        not isinstance(region, str)
        or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", region)
        or re.fullmatch(r"con|prn|aux|nul|com[0-9]|lpt[0-9]", region)
    ):
        raise ValueError("region must be a safe lowercase folder name.")

    bbox = config.get("bbox")
    if (
        not isinstance(bbox, list)
        or len(bbox) != 4
        or any(type(value) not in (int, float) for value in bbox)
    ):
        raise ValueError("bbox needs four numbers in west, south, east, north order.")
    west, south, east, north = bbox
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        raise ValueError("bbox coordinates are reversed or outside longitude/latitude limits.")

    dates = []
    for field in ("start_date", "end_date"):
        value = config.get(field)
        if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError(f"{field} must use YYYY-MM-DD.")
        try:
            dates.append(date.fromisoformat(value))
        except ValueError as error:
            raise ValueError(f"{field} must be a valid calendar date.") from error
    if dates[0] > dates[1]:
        raise ValueError("start_date must be on or before end_date.")

    imagery = (config.get("collection"), config.get("image_type"))
    if imagery not in (
        ("sentinel-1-grd", "VV"),
        ("sentinel-2-l2a", "true_color"),
        ("sentinel-2-l2a", "reflectance"),
    ) or config.get("format") != "tiff":
        raise ValueError("Use TIFF with Sentinel-1 VV, Sentinel-2 true_color, or Sentinel-2 reflectance.")
    speckle_filter = config.get("speckle_filter", False)
    if type(speckle_filter) is not bool:
        raise ValueError("speckle_filter must be true or false.")
    if speckle_filter and imagery != ("sentinel-1-grd", "VV"):
        raise ValueError("speckle_filter is only available for Sentinel-1 VV.")
    for field in ("width", "height"):
        value = config.get(field)
        if type(value) is not int or not 1 <= value <= 2500:
            raise ValueError(f"{field} must be an integer between 1 and 2500.")
    return config


def select_acquisition(acquisitions):
    for number, acquisition in enumerate(acquisitions, start=1):
        cloud = ""
        if acquisition.cloud_cover is not None:
            cloud = f"  (tile cloud cover: {acquisition.cloud_cover:g}%)"
        print(f"{number}. {utc_string(acquisition.timestamp)}  {acquisition.product_id}{cloud}")
    while True:
        selection = input("Select an acquisition number (or q to quit): ").strip()
        if selection.lower() == "q":
            return None
        if selection in map(str, range(1, len(acquisitions) + 1)):
            return acquisitions[int(selection) - 1]
        print("Enter one of the listed numbers.")


def main():
    parser = argparse.ArgumentParser(description="Download Sentinel-1 or Sentinel-2 imagery from Copernicus.")
    parser.add_argument("request", type=Path, nargs="?", default=ROOT / "request.json")
    args = parser.parse_args()
    try:
        config = load_request(args.request)
        with requests.Session() as session:
            client = CopernicusClient(ROOT / ".env", session)
            acquisitions = search(client, config)
            if not acquisitions:
                print(f"No {config['collection']} {config['image_type']} captures were found for that area and date range.")
                return 0
            acquisition = select_acquisition(acquisitions)
            if acquisition is None:
                return 0
            image, metadata, reused = download(client, config, acquisition, ROOT)
        print(f"{'Reused' if reused else 'Saved'} image: {image}")
        print(f"Metadata: {metadata}")
        return 0
    except requests.RequestException:
        print("Could not complete the Copernicus request. Check your network connection.", file=sys.stderr)
    except (ValueError, OSError, CopernicusError) as error:
        print(f"Error: {error}", file=sys.stderr)
    except (EOFError, KeyboardInterrupt):
        print("\nDownload cancelled.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
