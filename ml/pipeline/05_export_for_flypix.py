"""Step 5: turn the raw radar GeoTIFFs into normal 8-bit images that FlyPix (or any image tool) can read.
Outputs in flypix/: <case>_before_8bit.tif, <case>_after_8bit.tif, <case>_change_rgb.tif (+ .png previews).
Change composite: R = before, G = after, B = after  ->  new water shows up RED, permanent water dark."""
import numpy as np, rasterio
from PIL import Image
from common import CASE, out

def load_db(path):
    with rasterio.open(path) as src:
        a = src.read(1).astype("float32"); profile = src.profile
    a = np.where(a > 0, 10 * np.log10(np.where(a > 0, a, 1)), np.nan)
    return a, profile

def to8(a, lo=-25.0, hi=0.0):
    a = np.clip((a - lo) / (hi - lo), 0, 1)
    return np.nan_to_num(a * 255).astype("uint8")

before, prof = load_db(out("before.tif"))
after, _ = load_db(out("after.tif"))
h, w = min(before.shape[0], after.shape[0]), min(before.shape[1], after.shape[1])
b8, a8 = to8(before[:h, :w]), to8(after[:h, :w])

prof.update(dtype="uint8", count=1, nodata=None, height=h, width=w, compress="deflate")
for name, arr in [("before_8bit", b8), ("after_8bit", a8)]:
    with rasterio.open(f"flypix/{CASE}_{name}.tif", "w", **prof) as dst:
        dst.write(arr, 1)
    Image.fromarray(arr).save(f"flypix/{CASE}_{name}.png")

rgb = np.stack([b8, a8, a8])
prof.update(count=3, photometric="RGB")
with rasterio.open(f"flypix/{CASE}_change_rgb.tif", "w", **prof) as dst:
    dst.write(rgb)
Image.fromarray(np.moveaxis(rgb, 0, -1)).save(f"flypix/{CASE}_change_rgb.png")
print(f"[{CASE}] wrote flypix/{CASE}_before_8bit, _after_8bit, _change_rgb (.tif + .png)")
