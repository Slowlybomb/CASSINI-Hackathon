import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from rasterio.errors import RasterioError
from rasterio.io import MemoryFile

from .auth import CopernicusError
from .catalog import utc_string


PROCESS_URL = "https://sh.dataspace.copernicus.eu/process/v1"
EVALSCRIPTS = Path(__file__).parent / "evalscripts"
OUTPUT_DTYPES = {
    "VV": ("float32",) * 2,
    "true_color": ("uint8",) * 3,
    "reflectance": ("uint16",) * 6,
}
MEASUREMENT_UNITS = {
    "VV": "linear power ratio",
    "true_color": "scaled RGB display values (0–255)",
    "reflectance": "B02, B03, B04, B08, B11, B12; reflectance multiplied by 10000",
}


def process_request(config, acquisition):
    # Bound the search around the selected start time and inside the user's dates.
    window = timedelta(seconds=1)
    start = datetime.fromisoformat(f"{config['start_date']}T00:00:00+00:00")
    end = datetime.fromisoformat(f"{config['end_date']}T23:59:59.999999+00:00")
    filters = {
        "timeRange": {
            "from": utc_string(max(start, acquisition.timestamp - window)),
            "to": utc_string(min(end, acquisition.timestamp + window)),
        },
    }
    data = {"type": config["collection"], "dataFilter": filters}
    if config["image_type"] == "VV":
        filters.update(acquisitionMode="IW", polarization=acquisition.polarization, resolution="HIGH")
        if acquisition.orbit_direction in ("ascending", "descending"):
            filters["orbitDirection"] = acquisition.orbit_direction.upper()
        data["processing"] = {"orthorectify": True, "backCoeff": "GAMMA0_ELLIPSOID"}
        if config.get("speckle_filter", False):
            data["processing"]["speckleFilter"] = {
                "type": "LEE",
                "windowSizeX": 3,
                "windowSizeY": 3,
            }
    evalscript = EVALSCRIPTS / f"{config['image_type'].lower()}.js"
    return {
        "input": {
            "bounds": {
                "bbox": config["bbox"],
                "properties": {"crs": "http://www.opengis.net/def/crs/OGC/1.3/CRS84"},
            },
            "data": [data],
        },
        "output": {
            "width": config["width"],
            "height": config["height"],
            "responses": [{"identifier": "default", "format": {"type": "image/tiff"}}],
        },
        "evalscript": evalscript.read_text(encoding="utf-8"),
    }


def raster_metadata(content, config):
    radar = config["image_type"] == "VV"
    expected_dtypes = OUTPUT_DTYPES[config["image_type"]]
    try:
        with MemoryFile(content) as memory, memory.open() as image:
            if (
                image.driver != "GTiff"
                or image.crs is None
                or (image.width, image.height) != (config["width"], config["height"])
                or image.dtypes != expected_dtypes
            ):
                raise CopernicusError(f"Expected a georeferenced GeoTIFF of the requested size with bands {expected_dtypes}.")
            coverage = None
            if radar:
                mask = image.read(2)
                valid_pixels = int((mask == 1).sum())
                if not valid_pixels:
                    raise CopernicusError("The downloaded image has no valid radar pixels.")
                coverage = valid_pixels / mask.size
            else:
                valid = image.read().any(axis=0)
                if not valid.any():
                    raise CopernicusError("The downloaded image has no usable pixels.")
                if config["image_type"] == "reflectance":
                    coverage = float(valid.mean())
            return {
                "crs": image.crs.to_string(),
                "spatial_resolution": list(image.res),
                "spatial_resolution_units": "degree" if image.crs.is_geographic else image.crs.linear_units,
                "valid_pixel_coverage": coverage,
            }
    except (RasterioError, OSError) as error:
        raise CopernicusError("The returned data could not be read as a GeoTIFF.") from error


def download(client, config, acquisition, root):
    body = process_request(config, acquisition)
    identity = {
        "config": {field: value for field, value in config.items() if field != "speckle_filter"},
        "process_request": body,
        "selected_product_id": acquisition.product_id,
        "selected_acquisition_timestamp": utc_string(acquisition.timestamp),
    }
    key = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    day = acquisition.timestamp.date().isoformat()
    folder = root / "satellite_images" / config["region"] / day
    output_root = root.resolve() / "satellite_images"
    if output_root not in folder.resolve().parents:
        raise CopernicusError("The download directory must stay inside satellite_images.")
    stem = config["image_type"]
    suffix = 0
    while True:
        name = stem if suffix == 0 else f"{stem}_{key[:12]}_{suffix}"
        image_path = folder / f"{name}.tiff"
        metadata_path = folder / f"{name}_metadata.json"
        if not image_path.exists() and not metadata_path.exists():
            break
        try:
            saved = json.loads(metadata_path.read_text(encoding="utf-8"))
            if isinstance(saved, dict) and saved.get("request_key") == key:
                content = image_path.read_bytes()
                if saved.get("image_sha256") == hashlib.sha256(content).hexdigest():
                    raster_metadata(content, config)
                    return image_path, metadata_path, True
        except (ValueError, OSError, CopernicusError):
            pass
        suffix += 1

    response = client.post(PROCESS_URL, "Image processing", body, "image/tiff")
    content = response.content
    raster = raster_metadata(content, config)
    metadata = {
        **config,
        **raster,
        "request_key": key,
        "image_sha256": hashlib.sha256(content).hexdigest(),
        "image_path": image_path.relative_to(root).as_posix(),
        "selected_acquisition_date": day,
        "selected_acquisition_timestamp": utc_string(acquisition.timestamp),
        "selected_catalog_product_id": acquisition.product_id,
        "selected_orbit_direction": acquisition.orbit_direction,
        "selected_relative_orbit": acquisition.relative_orbit,
        "confirmed_process_sources": None,
        "measurement_units": MEASUREMENT_UNITS[config["image_type"]],
        "processing_parameters": body["input"]["data"][0],
        "downloaded_at": utc_string(datetime.now(timezone.utc)),
    }
    if acquisition.cloud_cover is not None:
        metadata["selected_tile_cloud_cover_percent"] = acquisition.cloud_cover
    folder.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=folder) as temporary:
        staged_image = Path(temporary) / image_path.name
        staged_metadata = Path(temporary) / metadata_path.name
        staged_image.write_bytes(content)
        staged_metadata.write_text(json.dumps(metadata, indent=4) + "\n", encoding="utf-8")
        # Exclusive links publish complete files without overwriting concurrent downloads.
        image_path.hardlink_to(staged_image)
        try:
            metadata_path.hardlink_to(staged_metadata)
        except OSError:
            image_path.unlink()
            raise
    return image_path, metadata_path, False
