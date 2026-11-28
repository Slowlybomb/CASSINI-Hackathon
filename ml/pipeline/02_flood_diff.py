"""Step 2: download a 'before' composite and compare with 'after.tif'. Big drops in VV backscatter = candidate flood water."""
import openeo, numpy as np, rasterio
import matplotlib.pyplot as plt
from common import BBOX, BEFORE, CASE, out, show_login

conn = openeo.connect("openeo.dataspace.copernicus.eu").authenticate_oidc(display=show_login)
cube = conn.load_collection(
    "SENTINEL1_GRD", spatial_extent=BBOX,
    temporal_extent=BEFORE, bands=["VV"],
)
cube = cube.sar_backscatter(coefficient="sigma0-ellipsoid").reduce_dimension(dimension="t", reducer="mean")
cube.download(out("before.tif"))

def db(path):
    with rasterio.open(path) as src:
        a = src.read(1).astype("float32")
    a = np.where(a > 0, a, np.nan)
    return 10 * np.log10(a)

before, after = db(out("before.tif")), db(out("after.tif"))
h, w = min(before.shape[0], after.shape[0]), min(before.shape[1], after.shape[1])
diff = after[:h, :w] - before[:h, :w]
flood = (diff < -3) & (after[:h, :w] < -15)   # rough thresholds, tune later
print("flood-candidate pixels:", int(np.nansum(flood)))

fig, ax = plt.subplots(1, 3, figsize=(15, 5))
ax[0].imshow(before, cmap="gray"); ax[0].set_title("before (dB)")
ax[1].imshow(after, cmap="gray"); ax[1].set_title("after (dB)")
ax[2].imshow(flood, cmap="Blues"); ax[2].set_title("flood candidates")
plt.savefig(out("flood_check.png"), dpi=120)
print(f"[{CASE}] saved", out("flood_check.png"))
