"""Step 1: log in to openEO on CDSE and download one Sentinel-1 composite (after the flood)."""
import openeo
from common import BBOX, AFTER, CASE, out, show_login

conn = openeo.connect("openeo.dataspace.copernicus.eu").authenticate_oidc(display=show_login)  # opens a browser login
cube = conn.load_collection(
    "SENTINEL1_GRD",
    spatial_extent=BBOX,
    temporal_extent=AFTER,
    bands=["VV"],
)
cube = cube.sar_backscatter(coefficient="sigma0-ellipsoid")
cube = cube.reduce_dimension(dimension="t", reducer="mean")
cube.download(out("after.tif"))
print(f"[{CASE}] saved", out("after.tif"))
