"""Step 6: Sentinel-2 true-colour (photo-like) images for FlyPix / slides.
Usage: python 06_sentinel2_truecolor.py 2023-06-05 2023-06-08 ...   (one image per date, for the current case's box)"""
import sys, numpy as np, rasterio, openeo
from PIL import Image
from common import BBOX, CASE, show_login

conn = openeo.connect("openeo.dataspace.copernicus.eu").authenticate_oidc(display=show_login)
for day in sys.argv[1:]:
    nxt = np.datetime64(day) + np.timedelta64(1, "D")
    cube = conn.load_collection("SENTINEL2_L2A", spatial_extent=BBOX,
                                temporal_extent=[day, str(nxt)], bands=["B04", "B03", "B02"])
    cube = cube.reduce_dimension(dimension="t", reducer="max")
    raw = f"flypix/{CASE}_s2_{day}_raw.tif"
    cube.download(raw)
    with rasterio.open(raw) as src:
        a = src.read().astype("float32"); prof = src.profile
    rgb = np.clip(a / 2500.0, 0, 1) ** (1 / 1.4)          # simple brightness stretch for reflectance 0-0.25
    rgb8 = (np.nan_to_num(rgb) * 255).astype("uint8")
    prof.update(dtype="uint8", count=3, nodata=None, photometric="RGB", compress="deflate")
    with rasterio.open(f"flypix/{CASE}_s2_{day}_truecolor.tif", "w", **prof) as dst:
        dst.write(rgb8)
    Image.fromarray(np.moveaxis(rgb8, 0, -1)).save(f"flypix/{CASE}_s2_{day}_truecolor.png")
    print(f"[{CASE}] saved flypix/{CASE}_s2_{day}_truecolor (.tif + .png)")
