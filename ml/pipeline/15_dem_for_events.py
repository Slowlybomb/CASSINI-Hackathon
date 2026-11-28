"""Step 15: Copernicus DEM (30 m) for every event area that has a Sentinel-2 BEFORE image (for the risk models)."""
import glob, os, rasterio, openeo
from rasterio.warp import transform_bounds
from common import show_login
paths = [p for p in glob.glob("training_data/events/*/*/sentinel2/s2_before_6band_uint16.tif") if "earthquake" not in p] + glob.glob("training_data/floods_v2/*/s2_before_6band.tif") \
      + glob.glob("training_data/kakhovka/sentinel2/s2_before_*6band*.tif")
conn = openeo.connect("openeo.dataspace.copernicus.eu").authenticate_oidc(display=show_login)
for p in paths:
    out = os.path.join(os.path.dirname(p), "dem.tif") if "floods_v2" in p else os.path.join(os.path.dirname(os.path.dirname(p)), "dem.tif")
    if "kakhovka" in p: out = "training_data/kakhovka/dem/copernicus_dem_30m.tif"
    if os.path.exists(out): print("have", out); continue
    with rasterio.open(p) as r: w, s, e, n = transform_bounds(r.crs, 4326, *r.bounds)
    import time
    for attempt in range(5):
      try:
        conn.load_collection("COPERNICUS_30", spatial_extent={"west": w, "south": s, "east": e, "north": n, "crs": "EPSG:4326"}) \
            .reduce_dimension(dimension="t", reducer="max").download(out); break
      except Exception as ex:
        print("  retry", type(ex).__name__); time.sleep(15)
    print("got", out, flush=True)
