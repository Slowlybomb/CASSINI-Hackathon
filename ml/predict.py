"""Run a SAOL model on a GeoTIFF. Needs only: numpy, rasterio, onnxruntime, pillow  (pip install -r requirements.txt)

Segmentation (flood_s1, flood_s2, fire_s2, damage_05m):
  python predict.py fire_s2 my_sentinel2_falsecolor.tif
    -> my_sentinel2_falsecolor_fire_s2_mask.tif   (class number per pixel, same georeference)
    -> my_sentinel2_falsecolor_fire_s2.geojson    (polygons of every non-background class, WGS84)

Bridges (classifier):
  python predict.py bridges maxar_after.tif --points bridges.geojson
    bridges.geojson = points or lines (WGS84) where bridges are, e.g. from OpenStreetMap
    -> maxar_after_bridges.geojson  (each input feature + "class" + "p_destroyed")

Input must match the model card (models/<task>.json, field "input"): 3-band 8-bit GeoTIFF.
Use make_inputs.py to build Sentinel-1 / Sentinel-2 inputs from the raw downloads.
"""
import os, sys, json, argparse
import numpy as np, rasterio, onnxruntime as ort
from rasterio import features
from rasterio.warp import transform_geom, transform as warp_xy
from rasterio.windows import from_bounds

HERE = os.path.dirname(os.path.abspath(__file__))

def load(task):
    card = json.load(open(f"{HERE}/models/{task}.json"))
    providers = ["CUDAExecutionProvider", "CPUExecutionProvider"] if "CUDAExecutionProvider" in ort.get_available_providers() else ["CPUExecutionProvider"]
    return ort.InferenceSession(f"{HERE}/models/{task}.onnx", providers=providers), card

def norm(rgb, card):
    x = rgb.astype(np.float32) / 255.0
    m, s = np.array(card["normalize"]["mean"], np.float32), np.array(card["normalize"]["std"], np.float32)
    return ((x - m[:, None, None]) / s[:, None, None])[None]

def segment(task, path, tile=512, overlap=64):
    sess, card = load(task); n = len(card["classes"])
    with rasterio.open(path) as src:
        img = src.read([1, 2, 3]); prof = src.profile; tr = src.transform; crs = src.crs
    H, W = img.shape[1:]; acc = np.zeros((n, H, W), np.float32); cnt = np.zeros((H, W), np.float32)
    step = tile - overlap
    for y in range(0, max(H - overlap, 1), step):
        for x in range(0, max(W - overlap, 1), step):
            y0, x0 = min(y, max(H - tile, 0)), min(x, max(W - tile, 0))
            patch = img[:, y0:y0 + tile, x0:x0 + tile]
            ph, pw = patch.shape[1:]; ph32, pw32 = -(-ph // 32) * 32, -(-pw // 32) * 32   # pad to multiple of 32
            pad = np.zeros((3, ph32, pw32), np.uint8); pad[:, :ph, :pw] = patch
            out = sess.run(None, {"image": norm(pad, card)})[0][0, :, :ph, :pw]
            e = np.exp(out - out.max(0)); acc[:, y0:y0 + ph, x0:x0 + pw] += e / e.sum(0); cnt[y0:y0 + ph, x0:x0 + pw] += 1
    nodata = img.sum(0) == 0
    mask = (acc / np.maximum(cnt, 1)).argmax(0).astype(np.uint8); mask[nodata] = 0
    base = os.path.splitext(path)[0] + f"_{task}"
    p = dict(prof); p.update(count=1, dtype="uint8", nodata=None, compress="deflate", photometric=None)
    p = {k: v for k, v in p.items() if v is not None}
    with rasterio.open(base + "_mask.tif", "w", **p) as dst: dst.write(mask, 1)
    feats = []
    for geom, val in features.shapes(mask, mask=mask > 0, transform=tr):
        feats.append({"type": "Feature", "properties": {"class_id": int(val), "class": card["classes"][int(val)]},
                      "geometry": transform_geom(crs, "EPSG:4326", geom)})
    json.dump({"type": "FeatureCollection", "features": feats}, open(base + ".geojson", "w"))
    px = (mask > 0).sum(); res = abs(tr.a) * abs(tr.e)
    print(f"{task}: {path}\n  " + "  ".join(f"{c}: {((mask == i).sum() * res / 1e6):.3f} km2" for i, c in enumerate(card["classes"]) if i > 0)
          + f"\n  wrote {base}_mask.tif and {base}.geojson ({len(feats)} polygons)")

def bridges(path, points_path, half_m=64.0):
    sess, card = load("bridges"); size = card["tile_size"]; gj = json.load(open(points_path)); out = []
    from PIL import Image
    with rasterio.open(path) as src:
        for f in gj["features"]:
            g = f["geometry"]; coords = np.array(g["coordinates"] if g["type"] == "Point" else np.array(g["coordinates"]).reshape(-1, 2).mean(0)).reshape(-1)
            x, y = warp_xy("EPSG:4326", src.crs, [coords[0]], [coords[1]])
            win = from_bounds(x[0] - half_m, y[0] - half_m, x[0] + half_m, y[0] + half_m, src.transform)
            chip = src.read([1, 2, 3], window=win, boundless=True, fill_value=0)
            chip = np.array(Image.fromarray(np.moveaxis(chip, 0, -1)).resize((size, size)))
            s = sess.run(None, {"image": norm(np.moveaxis(chip, -1, 0), card)})[0][0]; p = np.exp(s - s.max()); p /= p.sum()
            f = dict(f); f["properties"] = dict(f.get("properties") or {}) | {"class": card["classes"][int(p.argmax())], "p_destroyed": round(float(p[1]), 3)}
            out.append(f)
    base = os.path.splitext(path)[0] + "_bridges.geojson"
    json.dump({"type": "FeatureCollection", "features": out}, open(base, "w"))
    print(f"bridges: {sum(o['properties']['class'] == 'bridge_destroyed' for o in out)} of {len(out)} classified destroyed -> {base}")

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("task"); ap.add_argument("image"); ap.add_argument("--points")
    a = ap.parse_args()
    if a.task == "bridges":
        if not a.points: sys.exit("bridges needs --points bridges.geojson (bridge locations in WGS84)")
        bridges(a.image, a.points)
    else:
        segment(a.task, a.image)
