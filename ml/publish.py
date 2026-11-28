"""Run the shipped ONNX models and publish one estimate layer to SAOL."""

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def acquisition(image, timestamp, region):
    metadata_path = image.with_name(f"{image.stem}_metadata.json")
    metadata = json.loads(metadata_path.read_text(encoding="utf-8")) if metadata_path.exists() else {}
    if not isinstance(metadata, dict):
        raise ValueError(f"{metadata_path}: expected a metadata object")
    downloaded_at = metadata.get("selected_acquisition_timestamp")
    if metadata and (metadata.get("image_type") != "reflectance" or metadata.get("region") != region):
        raise ValueError(f"{image}: downloader metadata must identify reflectance imagery for {region}")
    if downloaded_at:
        digest = hashlib.sha256()
        with image.open("rb") as raster:
            for chunk in iter(lambda: raster.read(1024 * 1024), b""):
                digest.update(chunk)
        if metadata.get("image_sha256") != digest.hexdigest():
            raise ValueError(f"{image}: image checksum differs from the downloader metadata")
    if not (timestamp or downloaded_at):
        raise ValueError(f"{image}: supply the actual UTC acquisition timestamp or its downloader metadata")

    def parse(value):
        if not isinstance(value, str) or not value.endswith("Z") or "T" not in value:
            raise ValueError("Acquisition timestamps must use ISO 8601 UTC with a Z suffix")
        return datetime.fromisoformat(value.replace("Z", "+00:00"))

    when = parse(timestamp or downloaded_at)
    if timestamp and downloaded_at and when != parse(downloaded_at):
        raise ValueError(f"{image}: supplied timestamp differs from downloader metadata")
    return when, metadata.get("selected_catalog_product_id")


def run_model(model, after, before, directory):
    from flood_ensemble import falsecolor, read6, run

    if model == "flood-ensemble":
        prefix = directory / "estimate"
        run(before, after, prefix)
        result = directory / "estimate_flood.geojson"
    else:
        from make_inputs import write
        from predict import segment

        reflectance, (_, _, _, _, profile) = read6(after)
        if not reflectance.any():
            raise ValueError(f"{after}: the image has no usable pixels")
        image = directory / "falsecolor.tif"
        write(image, falsecolor(reflectance), profile)
        segment("fire_s2", image)
        result = directory / "falsecolor_fire_s2.geojson"

    features = json.loads(result.read_text(encoding="utf-8"))["features"]
    polygons = []
    for feature in features:
        geometry = feature["geometry"]
        if geometry["type"] == "Polygon":
            polygons.append(geometry["coordinates"])
        elif geometry["type"] == "MultiPolygon":
            polygons.extend(geometry["coordinates"])
        else:
            raise ValueError("The model returned a non-area geometry")
    return {"type": "MultiPolygon", "coordinates": polygons} if polygons else None


def utc_string(value):
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=["flood-ensemble", "fire-s2"])
    parser.add_argument("region", help="SAOL region ID, such as kherson")
    parser.add_argument("after", type=Path, help="Six-band Sentinel-2 reflectance GeoTIFF")
    parser.add_argument("--before", type=Path, help="Baseline six-band GeoTIFF for flood detection")
    parser.add_argument("--observed-at", help="After-image acquisition timestamp when there is no metadata sidecar")
    parser.add_argument("--before-observed-at", help="Baseline acquisition timestamp when there is no metadata sidecar")
    parser.add_argument("--server", default="http://127.0.0.1:8787", help="Base URL of the SAOL server")
    parser.add_argument("--simulated", action="store_true", help="Mark synthetic imagery and the result as simulated")
    parser.add_argument("--clear-on-empty", action="store_true", help="Replace the previous layer if a reviewed scene yields zero detections")
    args = parser.parse_args()
    token = os.environ.get("SAOL_ESTIMATE_TOKEN")
    if not token:
        parser.error("Set SAOL_ESTIMATE_TOKEN to the same value used by the server")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", args.region):
        parser.error("Use a lowercase SAOL region ID")
    if args.model == "flood-ensemble" and not args.before:
        parser.error("flood-ensemble needs --before")
    if args.model == "fire-s2" and (args.before or args.before_observed_at):
        parser.error("fire-s2 takes one acquisition")

    try:
        server = urlsplit(args.server)
        if server.scheme != "https" and not (server.scheme == "http" and server.hostname in ("localhost", "127.0.0.1", "::1")):
            raise ValueError("Use HTTPS for a remote server or HTTP on loopback")
        if not server.hostname or server.query or server.fragment or server.username or server.password:
            raise ValueError("Supply a server base URL without credentials, a query or a fragment")
        after_at, after_product = acquisition(args.after, args.observed_at, args.region)
        before_at, before_product = acquisition(args.before, args.before_observed_at, args.region) if args.before else (None, None)
        if before_at and before_at >= after_at:
            raise ValueError("The baseline acquisition must precede the after acquisition")
        with TemporaryDirectory(prefix="saol-inference-") as directory:
            geometry = run_model(args.model, args.after, args.before, Path(directory))
        if geometry is None and not args.clear_on_empty:
            print("No detections. The previous layer is retained. Review scene coverage before using --clear-on-empty.")
            return 0
        model = "water_s2 + water_s2_v2 ONNX ensemble" if args.before else "fire_s2 ONNX"
        source = f"SAOL {model} · {'synthetic' if args.simulated else 'Copernicus Sentinel-2 L2A'} imagery"
        for label, product in [("before", before_product), ("after", after_product)]:
            if product:
                source += f" · {label} catalog selection: {product}"
        payload = {
            "geometry": geometry,
            "source": source,
            "observedAt": utc_string(after_at),
            "beforeObservedAt": utc_string(before_at) if before_at else None,
            "simulated": args.simulated,
        }
        body = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
        if len(body) > 8_000_000:
            raise ValueError("The estimate exceeds the SAOL API's 8 MB limit. Run the model on a smaller area.")
        request = Request(
            f"{args.server.rstrip('/')}/api/v1/estimates/{args.model}/{args.region}",
            data=body,
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
            method="PUT",
        )
        with urlopen(request, timeout=30) as response:
            result = json.load(response)
        action = "Published estimate" if result["feature"] else "Published empty result"
        print(f"{action} for {args.region} at revision {result['revision']}")
        return 0
    except HTTPError as error:
        detail = error.read(2000).decode(errors="replace")
        print(f"SAOL API returned HTTP {error.code}: {detail}", file=sys.stderr)
    except (URLError, OSError, ValueError, ImportError) as error:
        print(f"Could not publish estimate: {error}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
