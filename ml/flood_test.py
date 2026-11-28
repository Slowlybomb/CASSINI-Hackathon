"""Flood test run: find land that became water, using the water_s2 model on a BEFORE and an AFTER/DURING image.

  python flood_test.py BEFORE_falsecolor.tif AFTER_falsecolor.tif [name]
  python flood_test.py --demo            runs on Emilia-Romagna 2023 (a flood the model never saw in training)

Writes <name>_flood.tif (1 = flooded land), <name>_flood.geojson (outlines) and <name>_flood_preview.png
(left: before, middle: after, right: after with flooded land in red, normal water in blue).
Needs: numpy, rasterio, onnxruntime, pillow.
"""
import os, sys, glob, json
import numpy as np, rasterio
from rasterio import features
from rasterio.warp import reproject, Resampling, transform_geom
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from predict import load, norm

def water_prob(sess, card, img, tile=512, overlap=64):
    H, W = img.shape[1:]; acc = np.zeros((H, W), np.float32); cnt = np.zeros((H, W), np.float32); step = tile - overlap
    for y in range(0, max(H - overlap, 1), step):
        for x in range(0, max(W - overlap, 1), step):
            y0, x0 = min(y, max(H - tile, 0)), min(x, max(W - tile, 0)); p = img[:, y0:y0+tile, x0:x0+tile]
            ph, pw = p.shape[1:]; pad = np.zeros((3, -(-ph // 32) * 32, -(-pw // 32) * 32), np.uint8); pad[:, :ph, :pw] = p
            s = sess.run(None, {"image": norm(pad, card)})[0][0, :, :ph, :pw]; e = np.exp(s - s.max(0)); pr = e[1] / e.sum(0)
            acc[y0:y0+ph, x0:x0+pw] += pr; cnt[y0:y0+ph, x0:x0+pw] += 1
    return acc / np.maximum(cnt, 1)

def run(before, after, name):
    sess, card = load("water_s2")
    with rasterio.open(after) as a:
        A = a.read([1, 2, 3]); prof = a.profile; tr, crs = a.transform, a.crs
    with rasterio.open(before) as b:              # put the BEFORE image on the AFTER image's grid
        B = np.zeros_like(A)
        for i in range(3):
            reproject(b.read(i + 1), B[i], src_transform=b.transform, src_crs=b.crs, dst_transform=tr, dst_crs=crs, resampling=Resampling.bilinear)
    valid = (A.sum(0) > 0) & (B.sum(0) > 0)
    wb, wa = water_prob(sess, card, B) > 0.5, water_prob(sess, card, A) > 0.5
    flood = wa & ~wb & valid
    res = abs(tr.a * tr.e)
    p = {k: v for k, v in prof.items() if k not in ("photometric",)}; p.update(count=1, dtype="uint8", nodata=None, compress="deflate")
    with rasterio.open(f"{name}_flood.tif", "w", **p) as d: d.write(flood.astype("uint8"), 1)
    feats = [{"type": "Feature", "properties": {"class": "flooded_land"}, "geometry": transform_geom(crs, "EPSG:4326", g)}
             for g, v in features.shapes(flood.astype("uint8"), mask=flood, transform=tr)]
    json.dump({"type": "FeatureCollection", "features": feats}, open(f"{name}_flood.geojson", "w"))
    ov = np.moveaxis(A, 0, -1).copy(); ov[wb & wa & valid] = (40, 90, 230); ov[flood] = (230, 30, 30)
    s = 700 / max(A.shape[1:])
    ims = [Image.fromarray(x).resize((int(A.shape[2] * s), int(A.shape[1] * s))) for x in (np.moveaxis(B, 0, -1), np.moveaxis(A, 0, -1), ov)]
    sheet = Image.new("RGB", (sum(i.width for i in ims) + 20, ims[0].height), "white"); x = 0
    for i in ims: sheet.paste(i, (x, 0)); x += i.width + 10
    sheet.save(f"{name}_flood_preview.png")
    print(f"flooded land: {flood.sum() * res / 1e6:.2f} km2 ({len(feats)} areas); normal water: {(wb & wa & valid).sum() * res / 1e6:.2f} km2")
    print(f"wrote {name}_flood.tif, {name}_flood.geojson, {name}_flood_preview.png")
    return flood, tr, crs

if __name__ == "__main__":
    if sys.argv[1] == "--demo":
        root = os.environ.get("SAOL_DATA", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        d = glob.glob(f"{root}/training_data/events/flood_EMSR659*/Bagnacavallo")[0]
        flood, tr, crs = run(f"{d}/sentinel2/s2_before_falsecolor_swir_nir_red.tif", f"{d}/sentinel2/s2_after_falsecolor_swir_nir_red.tif", "demo_emilia_romagna")
        try:   # compare with the official Copernicus EMS flood outline
            import geopandas as gpd
            ev = gpd.read_file(f"{d}/labels.gpkg", layer="observedEventA").to_crs(crs); ev = ev[ev["notation"].astype(str).str.contains("Flooded")]
            truth = features.rasterize(list(ev.geometry), out_shape=flood.shape, transform=tr).astype(bool)
            tp = (flood & truth).sum(); fp = (flood & ~truth).sum(); fn = (~flood & truth).sum(); pr, rc = tp / max(tp + fp, 1), tp / max(tp + fn, 1)
            print(f"vs official Copernicus EMS flood map: precision {pr:.2f}  recall {rc:.2f}  F1 {2*pr*rc/max(pr+rc,1e-9):.2f}")
        except Exception as e: print("(comparison skipped:", e, ")")
    else:
        run(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "result")
