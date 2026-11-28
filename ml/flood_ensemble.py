"""Best flood detector (v1 + v2 averaged): land that became water, from two Sentinel-2 6-band images.

  python flood_ensemble.py before_6band.tif after_6band.tif myarea
  python flood_ensemble.py --demo          Emilia-Romagna 2023 (never used in training) + score vs official map

Inputs: Sentinel-2 L2A 6-band GeoTIFFs (B02,B03,B04,B08,B11,B12; reflectance 0-1 or 0-10000), as written by the pipeline.
Model v1 (water_s2) sees false colour; v2 (water_s2_v2) sees all 6 bands + MNDWI + NDWI; their water probabilities are averaged.
Test on the unseen Emilia-Romagna flood: ensemble F1 0.685 (v1 alone 0.645, v2 alone 0.601).
False-positive filters (on by default, see clean_flood): a flood pixel must also LOOK like new water (MNDWI after > -0.1
and a rise of > 0.15 since before), must not touch a masked/no-data edge, and must belong to an area of at least 0.5 ha.
With --dem dem.tif, steep ground (slope > 8 deg), where floodwater cannot stand, is removed too.
On 10 scenes with NO flood (fires, earthquakes) this cut false flood from 0.33 to 0.02 km2; Emilia-Romagna F1 0.69 -> 0.68.
Writes myarea_flood.tif, myarea_flood.geojson, myarea_flood_preview.png. Needs numpy, scipy, rasterio, onnxruntime, pillow.
"""
import os, sys, glob, json
import numpy as np, rasterio, onnxruntime as ort
from rasterio import features
from rasterio.warp import reproject, Resampling, transform_geom
from PIL import Image
from scipy import ndimage
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from predict import load, norm

def read6(path, ref=None):
    with rasterio.open(path) as s:
        if s.crs is None or s.count != 6:
            raise ValueError(f"{path}: expected six georeferenced Sentinel-2 bands (B02,B03,B04,B08,B11,B12)")
        if ref is None: a = s.read().astype(np.float32); ref = (s.transform, s.crs, s.height, s.width, s.profile)
        else:
            tr, crs, h, w, _ = ref; a = np.zeros((6, h, w), np.float32)
            for i in range(6): reproject(s.read(i + 1).astype(np.float32), a[i], src_transform=s.transform, src_crs=s.crs, src_nodata=0, dst_transform=tr, dst_crs=crs, dst_nodata=0, resampling=Resampling.bilinear)
    a = np.nan_to_num(a)
    if a.max() > 2: a = a / 10000.0
    return a, ref

def falsecolor(r):   # same as make_inputs.py s2
    return (np.clip(np.stack([r[5], r[3], r[2]]) / 0.4, 0, 1) ** (1 / 1.3) * 255).astype(np.uint8)

def features8(r):    # same as train_water_v2.py
    G, N, S1 = r[1], r[3], r[4]
    with np.errstate(all="ignore"):
        mndwi = np.nan_to_num((G - S1) / (G + S1)); ndwi = np.nan_to_num((G - N) / (G + N))
    x = np.concatenate([np.clip(r / 0.3, 0, 2), mndwi[None], ndwi[None]]).astype(np.float32); x[:, r.sum(0) <= 0] = 0
    return x

def sliding(run, x, tile=512, ov=64):
    H, W = x.shape[1:]; acc = np.zeros((H, W), np.float32); cnt = np.zeros((H, W), np.float32)
    for y0 in range(0, max(H - ov, 1), tile - ov):
        for x0 in range(0, max(W - ov, 1), tile - ov):
            y0, x0 = min(y0, max(H - tile, 0)), min(x0, max(W - tile, 0)); p = x[:, y0:y0+tile, x0:x0+tile]
            ph, pw = p.shape[1:]; pad = np.zeros((x.shape[0], -(-ph // 32) * 32, -(-pw // 32) * 32), p.dtype); pad[:, :ph, :pw] = p
            acc[y0:y0+ph, x0:x0+pw] += run(pad)[:ph, :pw]; cnt[y0:y0+ph, x0:x0+pw] += 1
    return acc / np.maximum(cnt, 1)

def softmax1(s): e = np.exp(s - s.max(0)); return e[1] / e.sum(0)

def water(r, s1, c1, s2):
    p1 = sliding(lambda p: softmax1(s1.run(None, {"image": norm(p, c1)})[0][0]), falsecolor(r))
    def v2(p):
        outs = []
        for f in ((), (2,), (1,), (1, 2)):                     # test-time flips, as in training
            q = np.flip(p, f).copy() if f else p
            o = softmax1(s2.run(None, {"image": q[None]})[0][0]); outs.append(np.flip(o, [a - 1 for a in f]) if f else o)
        return np.mean(outs, 0)
    p2 = sliding(v2, features8(r))
    return (p1 + p2) / 2

def _idx(a, b):
    with np.errstate(all="ignore"): return np.nan_to_num((a - b) / (a + b))

def clean_flood(flood, a, b, valid, res, dem=None, min_area_ha=0.5, mndwi_min=-0.1, mndwi_rise=0.15, edge_px=4, max_slope=8.0):
    """Remove detections that are unlikely to be real floodwater (see module docstring)."""
    m_after, m_before = _idx(a[1], a[4]), _idx(b[1], b[4])                    # MNDWI = (green - SWIR1) / (green + SWIR1)
    flood = flood & (m_after > mndwi_min) & ((m_after - m_before) > mndwi_rise)  # must look like water, and newly so
    flood &= ~ndimage.binary_dilation(~valid, iterations=edge_px)               # not on cloud-mask / no-data edges
    if dem is not None:
        gy, gx = np.gradient(dem, abs(res) ** 0.5)
        flood &= np.degrees(np.arctan(np.hypot(gx, gy))) <= max_slope           # water does not stand on steep slopes
    flood = ndimage.binary_opening(flood, iterations=1)                         # drop single-pixel speckle
    lab, n = ndimage.label(flood)
    if n:
        sizes = ndimage.sum(flood, lab, range(1, n + 1))
        flood = np.isin(lab, np.flatnonzero(sizes * res >= min_area_ha * 10000) + 1)
    return flood

def read_dem(path, ref):
    tr, crs, h, w, _ = ref; d = np.full((h, w), np.nan, np.float32)
    with rasterio.open(path) as s:
        reproject(s.read(1).astype(np.float32), d, src_transform=s.transform, src_crs=s.crs, dst_transform=tr, dst_crs=crs, resampling=Resampling.bilinear)
    return np.nan_to_num(d, nan=float(np.nanmedian(d)))

def run(before, after, name, dem=None, filters=True, min_area_ha=0.5):
    a, ref = read6(after); b, _ = read6(before, ref); tr, crs, h, w, prof = ref
    valid = (a.sum(0) > 0) & (b.sum(0) > 0)
    if not valid.any():
        raise ValueError("The before and after images have no overlapping usable pixels")
    s1, c1 = load("water_s2"); s2 = ort.InferenceSession(f"{HERE}/models/water_s2_v2.onnx", providers=["CPUExecutionProvider"])
    wa, wb = water(a, s1, c1, s2) > 0.5, water(b, s1, c1, s2) > 0.5
    flood = wa & ~wb & valid; res = abs(tr.a * tr.e)
    if filters:
        flood = clean_flood(flood, a, b, valid, res, read_dem(dem, ref) if dem else None, min_area_ha)
    p = {k: v for k, v in prof.items() if k != "photometric"}; p.update(count=1, dtype="uint8", nodata=None, compress="deflate")
    with rasterio.open(f"{name}_flood.tif", "w", **p) as d: d.write(flood.astype("uint8"), 1)
    feats = [{"type": "Feature", "properties": {"class": "flooded_land"}, "geometry": transform_geom(crs, "EPSG:4326", g)}
             for g, v in features.shapes(flood.astype("uint8"), mask=flood, transform=tr)]
    json.dump({"type": "FeatureCollection", "features": feats}, open(f"{name}_flood.geojson", "w"))
    fa, fb = falsecolor(a), falsecolor(b); ov = np.moveaxis(fa, 0, -1).copy(); ov[wa & wb & valid] = (40, 90, 230); ov[flood] = (230, 30, 30)
    s = 700 / max(h, w); ims = [Image.fromarray(x).resize((max(1, int(w * s)), max(1, int(h * s)))) for x in (np.moveaxis(fb, 0, -1), np.moveaxis(fa, 0, -1), ov)]
    sheet = Image.new("RGB", (sum(i.width for i in ims) + 20, ims[0].height), "white"); x = 0
    for i in ims: sheet.paste(i, (x, 0)); x += i.width + 10
    sheet.save(f"{name}_flood_preview.png")
    print(f"flooded land: {flood.sum() * res / 1e6:.2f} km2 ({len(feats)} areas) -> {name}_flood.tif / .geojson / _preview.png")
    return flood, tr, crs

if __name__ == "__main__":
    if sys.argv[1] == "--demo":
        root = os.environ.get("SAOL_DATA", os.path.dirname(HERE))
        d = glob.glob(f"{root}/training_data/events/flood_EMSR659*/Bagnacavallo")[0]
        flood, tr, crs = run(f"{d}/sentinel2/s2_before_6band_uint16.tif", f"{d}/sentinel2/s2_after_6band_uint16.tif", "demo_emilia_romagna_ensemble")
        import geopandas as gpd
        ev = gpd.read_file(f"{d}/labels.gpkg", layer="observedEventA").to_crs(crs); ev = ev[ev["notation"].astype(str).str.contains("Flooded")]
        t = features.rasterize(list(ev.geometry), out_shape=flood.shape, transform=tr).astype(bool)
        tp = (flood & t).sum(); fp = (flood & ~t).sum(); fn = (~flood & t).sum(); P, R = tp / max(tp + fp, 1), tp / max(tp + fn, 1)
        print(f"vs official Copernicus EMS flood map: precision {P:.2f} recall {R:.2f} F1 {2*P*R/max(P+R,1e-9):.2f}")
    else:
        import argparse
        ap = argparse.ArgumentParser(description="Flood = land in BEFORE that is water in AFTER")
        ap.add_argument("before"); ap.add_argument("after"); ap.add_argument("name", nargs="?", default="result")
        ap.add_argument("--dem", help="optional elevation GeoTIFF: removes detections on steep slopes")
        ap.add_argument("--min-area-ha", type=float, default=0.5, help="smallest flood patch kept (hectares)")
        ap.add_argument("--no-filters", action="store_true", help="raw model output, without the false-positive filters")
        a = ap.parse_args()
        run(a.before, a.after, a.name, dem=a.dem, filters=not a.no_filters, min_area_ha=a.min_area_ha)
