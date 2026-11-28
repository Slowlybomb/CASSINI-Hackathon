"""Step 13: Sentinel-1 statistical change detection (likelihood-ratio test), the method from the Google Earth Engine
community tutorial "Detecting changes in Sentinel-1 imagery" (Canty / Conradsen et al.), done here on Copernicus data
we downloaded via openEO - no Google account needed. No training needed either: it is a statistical test.

Bivariate (VV + VH) test that the backscatter is the same before and after; chi-square with 2 degrees of freedom.
p < ALPHA = significant change.  Change where VV dropped = likely new open water (flood).
Scores the result against the UN (UNOSAT) Kakhovka flood labels.

  python 13_s1_change_test.py
"""
import numpy as np, rasterio
from PIL import Image

ENL, ALPHA = 4.4, 0.01          # equivalent number of looks of Sentinel-1 IW GRD; significance level
K = "training_data/kakhovka"

def lrt_change(before_db, after_db):
    X, Y = 10 ** (before_db / 10), 10 ** (after_db / 10)
    ok = np.isfinite(X).all(0) & np.isfinite(Y).all(0) & (X > 0).all(0) & (Y > 0).all(0)
    lnQ = np.zeros(X.shape[1:])
    for k in range(X.shape[0]):
        x, y = np.where(ok, X[k], 1), np.where(ok, Y[k], 1)
        lnQ += ENL * (np.log(x) + np.log(y) + 2 * np.log(2) - 2 * np.log(x + y))
    p = np.exp(lnQ)             # P(chi2_2 > -2 lnQ) = exp(lnQ)
    return p, ok, Y[0] < X[0]

if __name__ == "__main__":
    b = rasterio.open(f"{K}/sentinel1/s1_before_VV_VH_dB.tif"); a = rasterio.open(f"{K}/sentinel1/s1_after_VV_VH_dB.tif")
    m = rasterio.open(f"{K}/labels/flood_mask_0dry_1flood_2water.tif").read(1)
    B, A = b.read(), a.read()
    h, w = min(B.shape[1], A.shape[1], m.shape[0]), min(B.shape[2], A.shape[2], m.shape[1])
    B, A, m = B[:, :h, :w], A[:, :h, :w], m[:h, :w]
    p, ok, drop = lrt_change(B, A)
    flood = (p < ALPHA) & drop & ok
    truth = m == 1
    tp = (flood & truth & ok).sum(); fp = (flood & ~truth & (m != 2) & ok).sum(); fn = (~flood & truth & ok).sum()
    prec, rec = tp / (tp + fp), tp / (tp + fn)
    print(f"Kakhovka flood, change test vs UNOSAT: precision {prec:.2f} recall {rec:.2f} F1 {2*prec*rec/(prec+rec):.2f} IoU {tp/(tp+fp+fn):.2f}")
    prof = b.profile; prof.update(count=1, dtype="uint8", height=h, width=w, nodata=None, compress="deflate")
    with rasterio.open(f"{K}/s1_change_test_flood.tif", "w", **prof) as dst: dst.write(flood.astype("uint8"), 1)
    rgb = np.zeros((h, w, 3), np.uint8)
    rgb[truth & flood] = (255, 255, 255); rgb[truth & ~flood] = (0, 120, 255); rgb[~truth & flood & (m != 2)] = (255, 60, 60); rgb[m == 2] = (40, 40, 40)
    im = Image.fromarray(rgb); im.thumbnail((1200, 1200)); im.save("training_data/PREVIEW_kakhovka_LRT_vs_UN.png")
