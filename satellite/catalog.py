from dataclasses import dataclass
from datetime import datetime, timezone

from .auth import CopernicusError


CATALOG_URL = "https://sh.dataspace.copernicus.eu/catalog/v1/search"


def utc_string(timestamp):
    return timestamp.isoformat().replace("+00:00", "Z")


@dataclass(frozen=True)
class Acquisition:
    product_id: str
    timestamp: datetime
    polarization: str | None
    orbit_direction: str | None
    relative_orbit: int | None
    cloud_cover: float | None = None


def _acquisition(feature, collection):
    properties = feature["properties"]
    product_id = feature["id"]
    polarization = None
    if collection == "sentinel-1-grd":
        polarizations = properties.get("sar:polarizations", [])
        if properties.get("sar:instrument_mode") != "IW" or "VV" not in polarizations:
            return None
        polarization = "DV" if "VH" in polarizations else "SV"
    timestamp = datetime.fromisoformat(properties["datetime"].replace("Z", "+00:00"))
    if timestamp.tzinfo is None:
        raise ValueError("Missing acquisition time zone")
    return Acquisition(
        product_id,
        timestamp.astimezone(timezone.utc),
        polarization,
        properties.get("sat:orbit_state"),
        properties.get("sat:relative_orbit"),
        properties.get("eo:cloud_cover"),
    )


def search(client, config):
    start = f"{config['start_date']}T00:00:00Z"
    end = f"{config['end_date']}T23:59:59.999999Z"
    body = {
        "bbox": config["bbox"],
        "datetime": f"{start}/{end}",
        "collections": [config["collection"]],
        "limit": 100,
    }
    acquisitions = {}
    seen_pages = set()
    while True:
        response = client.post(CATALOG_URL, "Catalog search", body, "application/geo+json")
        try:
            result = response.json()
            for feature in result["features"]:
                acquisition = _acquisition(feature, config["collection"])
                if acquisition and config["start_date"] <= str(acquisition.timestamp.date()) <= config["end_date"]:
                    acquisitions[acquisition.product_id] = acquisition
            next_page = result.get("context", {}).get("next")
        except (ValueError, KeyError, TypeError, AttributeError):
            raise CopernicusError("Catalog search returned an invalid response.") from None
        if next_page is None:
            break
        if type(next_page) is not int or next_page in seen_pages:
            raise CopernicusError("Catalog search returned invalid pagination.")
        seen_pages.add(next_page)
        body = {**body, "next": next_page}
    return sorted(acquisitions.values(), key=lambda item: (item.timestamp, item.product_id))
