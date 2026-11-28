"""SAOL risk PREDICTION maps (before anything happens):
  fire  - where a wildfire is most likely to burn, from vegetation MOISTURE (Sentinel-2) + terrain (Copernicus DEM)
  flood - where water is most likely to go, from height above water, low ground, slope, land cover (Sentinel-2 + DEM)
Method: a transparent PHYSICS-BASED risk index (average of ranked risk factors within the map). A trained gradient-boosting
model was tried first but did worse on unseen events (fire AUC 0.62 vs 0.70, flood 0.70 vs 0.85), so the index is used.
It is validated against official Copernicus EMS / UNOSAT maps of what actually burnt / flooded in 4 fires and 11 flood areas.
Live sensor readings then scale the map up or down (see TRIGGERS below).

  python saol_models/risk_models.py validate                 score the index on every real event -> models/risk_*.json
  python saol_models/risk_models.py fire  s2_6band.tif dem.tif out [--temp 35 --humidity 15 --wind 30]
  python saol_models/risk_models.py flood s2_6band.tif dem.tif out [--rain 80 --soil 0.9 --water_rising]
     -> out_risk.tif (0-1 per 30 m pixel), out_risk.png (map image), printout of the trigger level
"""
import os, sys, glob, json, argparse
import numpy as np, rasterio, geopandas as gpd
from rasterio import features
from rasterio.warp import reproject, Resampling
from scipy import ndimage
from sklearn.metrics import roc_auc_score
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("SAOL_DATA", os.path.dirname(HERE)); TD = f"{ROOT}/training_data"
OUT = os.path.join(HERE, "models"); STEP = 3          # work on a 30 m grid (3 x 10 m Sentinel-2 pixels)

# ---------------------------------------------------------------- features
def load_grid(s2_path, dem_path):
    with rasterio.open(s2_path) as s:
        h, w = s.height // STEP, s.width // STEP
        r = s.read(out_shape=(6, h, w), resampling=Resampling.average).astype(np.float32)
        tr = s.transform * s.transform.scale(s.width / w, s.height / h); crs = s.crs; prof = s.profile
    r = np.nan_to_num(r); r = r / 10000.0 if r.max() > 2 else r
    dem = np.zeros((h, w), np.float32)
    with rasterio.open(dem_path) as d:
        reproject(d.read(1).astype(np.float32), dem, src_transform=d.transform, src_crs=d.crs, dst_transform=tr, dst_crs=crs, resampling=Resampling.bilinear)
    valid = (r.sum(0) > 0) & np.isfinite(dem) & (dem > -100)
    return r, dem, valid, tr, crs, prof

def idx(a, b):
    with np.errstate(all="ignore"): return np.nan_to_num((a - b) / (a + b))

def terrain(dem, res=30.0):
    gy, gx = np.gradient(dem, res); slope = np.degrees(np.arctan(np.hypot(gx, gy)))
    aspect = np.arctan2(-gx, gy)
    return slope, np.sin(aspect), np.cos(aspect)

def fire_features(r, dem):
    B, G, R, N, S1, S2 = r
    slope, asin, acos = terrain(dem)
    relief = dem - ndimage.uniform_filter(dem, 33)                 # ridge (+) / valley (-), ~1 km
    ndvi, ndmi, nbr = idx(N, R), idx(N, S1), idx(N, S2)
    names = ["NDVI greenness", "NDMI vegetation moisture", "NBR", "SWIR1", "SWIR2", "elevation", "slope", "aspect sin", "aspect cos (north)", "relief", "NDMI smoothed 300m"]
    f = np.stack([ndvi, ndmi, nbr, S1, S2, dem, slope, asin, acos, relief, ndimage.uniform_filter(ndmi, 11)])
    return f, names

def flood_features(r, dem):
    B, G, R, N, S1, S2 = r
    mndwi = idx(G, S1); water = mndwi > 0.2
    slope, _, _ = terrain(dem)
    if water.any():
        dist, (iy, ix) = ndimage.distance_transform_edt(~water, return_indices=True)
        hand = dem - dem[iy, ix]                                   # height above the nearest water (HAND-like)
    else:
        dist = np.full(dem.shape, 1e4, np.float32); hand = dem - dem.min()
    names = ["height above nearest water", "distance to water (px)", "elevation minus 1 km minimum", "elevation minus 3 km minimum",
             "slope", "NDVI", "NDBI built-up", "MNDWI", "elevation"]
    f = np.stack([np.clip(hand, -20, 200), np.minimum(dist, 500), dem - ndimage.minimum_filter(dem, 33), dem - ndimage.minimum_filter(dem, 101),
                  slope, idx(N, R), idx(S1, N), mndwi, dem])
    return f.astype(np.float32), names, water

def burn(gdf, tr, crs, shape):
    g = gdf.to_crs(crs); geoms = [x for x in g.geometry if x is not None and not x.is_empty]
    return features.rasterize(geoms, out_shape=shape, transform=tr).astype(bool) if geoms else np.zeros(shape, bool)

# ---------------------------------------------------------------- events (real, official labels)
def fire_events():
    ev = []
    for code, area, split in [("EMSR675", "Salakos", "train"), ("EMSR686", "Aristino", "train"), ("EMSR837", "Odollo", "val"), ("EMSR837", "Villablino", "test")]:
        g = glob.glob(f"{TD}/events/fire_{code}*/{area}")
        if not g or not os.path.exists(f"{g[0]}/dem.tif"): continue
        d = g[0]
        lab = gpd.read_file(f"{d}/labels.gpkg", layer="observedEventA"); lab = lab[lab["notation"].astype(str).str.contains("Burnt")]
        ev.append((f"{code} {area}", split, f"{d}/sentinel2/s2_before_6band_uint16.tif", f"{d}/dem.tif", lab))
    return ev

def flood_events():
    ev = []; K = f"{TD}/kakhovka"
    if os.path.exists(f"{K}/labels/unosat_labels.gpkg") and glob.glob(f"{K}/sentinel2/s2_before_*6band*.tif"): ev.append(("Kakhovka 2023", "train", glob.glob(f"{K}/sentinel2/s2_before_*6band*.tif")[0], f"{K}/dem/copernicus_dem_30m.tif",
               gpd.read_file(f"{K}/labels/unosat_labels.gpkg", layer="flood_cumulative_6to9jun")))
    for f in sorted(glob.glob(f"{TD}/floods_v2/*/labels.gpkg")):
        d = os.path.dirname(f); name = os.path.basename(d)
        if not os.path.exists(f"{d}/dem.tif"): continue
        ev.append((name, "val" if "EMSR768" in name else "train", f"{d}/s2_before_6band.tif", f"{d}/dem.tif", gpd.read_file(f, layer="flood")))
    for d in glob.glob(f"{TD}/events/flood_EMSR696*/Derna")[:1]:
        if not os.path.exists(f"{d}/dem.tif"): continue
        l = gpd.read_file(f"{d}/labels.gpkg", layer="observedEventA"); ev.append(("Derna 2023", "train", f"{d}/sentinel2/s2_before_6band_uint16.tif", f"{d}/dem.tif", l[l["notation"].astype(str).str.contains("Flood")]))
    for area in ["Bagnacavallo", "Lamone-Faenza"]:
        g = glob.glob(f"{TD}/events/flood_EMSR659*/{area}")
        if not g or not os.path.exists(f"{g[0]}/dem.tif"): continue
        d = g[0]; l = gpd.read_file(f"{d}/labels.gpkg", layer="observedEventA")
        ev.append((f"Emilia-Romagna {area}", "test", f"{d}/sentinel2/s2_before_6band_uint16.tif", f"{d}/dem.tif", l[l["notation"].astype(str).str.contains("Flooded")]))
    return ev

def build(kind, events, max_per_event=60000, rng=np.random.default_rng(0)):
    data = {"train": [], "val": [], "test": []}
    for name, split, s2, dem, lab in events:
        r, d, valid, tr, crs, _ = load_grid(s2, dem)
        if kind == "fire": f, names = fire_features(r, d); ok = valid & (idx(r[3], r[2]) > 0.15)      # vegetated land only
        else: f, names, water = flood_features(r, d); ok = valid & ~water                               # land only
        y = burn(lab, tr, crs, d.shape)
        if y[ok].sum() < 50: print(f"  skip {name}: too few labelled pixels"); continue
        ii = np.flatnonzero(ok.ravel())
        if split == "train" and len(ii) > max_per_event:                                               # balanced sample
            pos, neg = ii[y.ravel()[ii]], ii[~y.ravel()[ii]]
            ii = np.concatenate([rng.choice(pos, min(len(pos), max_per_event // 2), replace=False), rng.choice(neg, min(len(neg), max_per_event // 2), replace=False)])
        X = f.reshape(len(names), -1)[:, ii].T; Y = y.ravel()[ii]
        data[split].append((name, X, Y)); print(f"  {kind} {split:5} {name:28} pixels {len(Y):7d}  {'burnt' if kind=='fire' else 'flooded'} {Y.mean():.1%}", flush=True)
    return data, names

from scipy.stats import rankdata
def rank(x, ok):
    o = np.zeros_like(x, np.float32); o[ok] = (rankdata(x[ok]) / max(ok.sum(), 1)).astype(np.float32); return o

FIRE_FACTORS = ["dry vegetation (low NDMI)", "dry surroundings (NDMI 300 m)", "fuel amount (NDVI)", "slope (fire runs uphill)", "low NBR"]
FLOOD_FACTORS = ["low height above nearest water", "low ground within 1 km", "low ground within 3 km", "flat land", "low elevation in the area"]

def fire_index(r, dem):
    B, G, R, N, S1, S2 = r; ok = (r.sum(0) > 0) & (idx(N, R) > 0.15)
    ndmi, slope = idx(N, S1), terrain(dem)[0]
    F = np.stack([1 - rank(ndmi, ok), 1 - rank(ndimage.uniform_filter(ndmi, 11), ok), rank(idx(N, R), ok), rank(slope, ok), 1 - rank(idx(N, S2), ok)])
    p = F.mean(0); p[~ok] = 0; return p, ok

def flood_index(r, dem):
    f, _, water = flood_features(r, dem); ok = (r.sum(0) > 0) & ~water & np.isfinite(dem)
    F = np.stack([1 - rank(f[0], ok), 1 - rank(f[2], ok), 1 - rank(f[3], ok), 1 - rank(f[4], ok), 1 - rank(dem, ok)])
    p = F.mean(0); p[~ok] = 0; return p, ok

def score(p, y, ok):
    P, Y = p[ok], y[ok]; auc = roc_auc_score(Y, P)
    top = P >= np.quantile(P, 0.8)
    return {"auc": round(float(auc), 3), "share_of_real_area_in_top20pct_risk": round(float((top & Y).sum() / max(Y.sum(), 1)), 3),
            "real_area_fraction": round(float(Y.mean()), 3)}

def validate(kind):
    events = fire_events() if kind == "fire" else flood_events(); res = {}
    for name, split, s2, dem, lab in events:
        r, d, valid, tr, crs, _ = load_grid(s2, dem)
        p, ok = (fire_index if kind == "fire" else flood_index)(r, d); ok &= valid
        y = burn(lab, tr, crs, d.shape)
        if y[ok].sum() < 50: continue
        res[name] = score(p, y, ok); print(f"  {kind} {name:28} {res[name]}", flush=True)
    aucs = [v["auc"] for v in res.values()]; cap = [v["share_of_real_area_in_top20pct_risk"] for v in res.values()]
    summary = {"mean_auc": round(float(np.mean(aucs)), 3), "mean_share_in_top20pct": round(float(np.mean(cap)), 3), "events": len(res)}
    print(f"  == {kind}: {summary}")
    os.makedirs(OUT, exist_ok=True)
    json.dump({"task": f"risk_{kind}", "method": "physics-based index: mean of within-map ranks of the factors", "factors": FIRE_FACTORS if kind == "fire" else FLOOD_FACTORS,
               "validation_on_real_events": res, "summary": summary,
               "how_to_read": "AUC 0.5 = random, 1.0 = perfect ranking; share_in_top20pct = how much of what really burnt/flooded falls in the 20% of the map rated riskiest (random = 0.20)",
               "labels": "Copernicus EMS / UNOSAT maps of what actually burnt / flooded",
               "note": "Relative risk within the mapped area, from conditions BEFORE the event. Sensor/weather triggers scale it at run time."},
              open(f"{OUT}/risk_{kind}.json", "w"), indent=2)

# ---------------------------------------------------------------- triggers from live readings
def fire_weather_factor(temp_c, humidity, wind_kmh):
    """Fosberg Fire Weather Index (single reading: temperature, relative humidity, wind) -> 0..1"""
    T, H, U = temp_c * 9 / 5 + 32, humidity, wind_kmh / 1.609
    m = 0.03229 + 0.281073 * H - 0.000578 * H * T if H < 10 else (2.22749 + 0.160107 * H - 0.01478 * T if H <= 50 else 21.0606 + 0.005565 * H ** 2 - 0.00035 * H * T - 0.483199 * H)
    eta = 1 - 2 * (m / 30) + 1.5 * (m / 30) ** 2 - 0.5 * (m / 30) ** 3
    ffwi = eta * np.sqrt(1 + U ** 2) / 0.3002
    return float(np.clip(ffwi / 75, 0, 1)), round(float(ffwi), 1), round(float(m), 1)

def flood_trigger_factor(rain_mm_24h=0.0, soil_saturation=0.5, water_rising=False):
    """0..1: heavy rain on saturated ground, or the station reporting rising water"""
    f = np.clip(rain_mm_24h / 100, 0, 1) * (0.5 + 0.5 * np.clip(soil_saturation, 0, 1))
    return float(max(f, 0.9 if water_rising else 0.0))

# ---------------------------------------------------------------- predict -> image
def predict(kind, s2, dem, out, trigger=1.0, trigger_note=""):
    r, d, valid, tr, crs, prof = load_grid(s2, dem)
    p, ok = (fire_index if kind == "fire" else flood_index)(r, d)
    p[~(ok & valid)] = 0; risk = (p * (0.4 + 0.6 * trigger)).astype(np.float32)   # sensors scale the map; never zero it
    pr = {"driver": "GTiff", "height": d.shape[0], "width": d.shape[1], "count": 1, "dtype": "float32", "crs": crs, "transform": tr, "compress": "deflate"}
    with rasterio.open(f"{out}_risk.tif", "w", **pr) as dst: dst.write(risk, 1)
    # map image: risk classes by rank within the area (top 10% very high, next 10% high, next 20% moderate)
    from PIL import ImageDraw
    tc = np.clip(np.stack([r[2], r[1], r[0]]) / 0.25, 0, 1) ** (1 / 1.4); img = (np.moveaxis(tc, 0, -1) * 255).astype(np.uint8)
    q = np.quantile(p[ok & valid], [0.6, 0.8, 0.9]) if (ok & valid).any() else [1, 1, 1]
    cls = np.digitize(p, q); cls[~(ok & valid)] = 0
    cols = {"fire": [(255, 210, 0), (255, 120, 0), (220, 0, 0)], "flood": [(120, 200, 255), (30, 120, 255), (0, 30, 200)]}[kind]
    out_img = img.copy()
    for k, c in zip((1, 2, 3), cols):
        m = cls == k; out_img[m] = (0.35 * img[m] + 0.65 * np.array(c)).astype(np.uint8)
    level = "LOW" if trigger < 0.25 else "MODERATE" if trigger < 0.5 else "HIGH" if trigger < 0.75 else "EXTREME"
    pil = Image.fromarray(out_img); W = max(pil.width, 520); canvas = Image.new("RGB", (W, pil.height + 70), "white"); canvas.paste(pil, (0, 70))
    dr = ImageDraw.Draw(canvas)
    dr.text((8, 6), f"{'Wildfire' if kind=='fire' else 'Flood'} risk map - live trigger level: {level} ({trigger:.2f})", fill="black")
    x = 8
    for lab, c in zip(["moderate (top 40%)", "high (top 20%)", "very high (top 10%)"], cols):
        dr.rectangle([x, 30, x + 16, 46], fill=c); dr.text((x + 22, 32), lab, fill="black"); x += 165
    dr.text((8, 52), "Relative risk within this area, from conditions before the event. Decision support only.", fill=(90, 90, 90))
    canvas.save(f"{out}_risk.png")
    km = (cls >= 2).sum() * abs(tr.a * tr.e) / 1e6
    print(f"{kind} risk: {km:.1f} km2 rated high or very high (top 20%). Live trigger {level} ({trigger:.2f}) {trigger_note}")
    print(f"  wrote {out}_risk.tif and {out}_risk.png")

def demo():
    """Risk maps for an unseen fire (Villablino, Spain 2025) and flood (Emilia-Romagna, Italy 2023), using the images from
    BEFORE each event, with what really burnt / flooded drawn as a white outline for comparison."""
    from PIL import ImageDraw
    for kind, ev_name, trig, note in [("fire", "EMSR837 Villablino", fire_weather_factor(35, 15, 30)[0], "(example reading: 35 C, 15% humidity, wind 30 km/h)"),
                                      ("flood", "Emilia-Romagna Bagnacavallo", flood_trigger_factor(120, 0.9, False), "(example: 120 mm rain in 24 h on saturated soil)")]:
        name, split, s2, dem, lab = [e for e in (fire_events() if kind == "fire" else flood_events()) if e[0] == ev_name][0]
        out = f"demo_{kind}_risk"; predict(kind, s2, dem, out, trig, note)
        r, d, valid, tr, crs, _ = load_grid(s2, dem); y = burn(lab, tr, crs, d.shape)
        edge = y & ~ndimage.binary_erosion(y, iterations=1)
        im = np.array(Image.open(f"{out}_risk.png")); e2 = ndimage.binary_dilation(edge); sub = im[70:70 + e2.shape[0], :e2.shape[1]]; sub[e2] = (255, 255, 255) if kind == "flood" else (0, 0, 0)
        Image.fromarray(im).save(f"{out}_with_real_outline.png"); print(f"  wrote {out}_with_real_outline.png (outline = what really {'burnt' if kind=='fire' else 'flooded'})")

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("cmd"); ap.add_argument("s2", nargs="?"); ap.add_argument("dem", nargs="?"); ap.add_argument("out", nargs="?", default="result")
    ap.add_argument("--temp", type=float); ap.add_argument("--humidity", type=float); ap.add_argument("--wind", type=float, default=10)
    ap.add_argument("--rain", type=float, default=0); ap.add_argument("--soil", type=float, default=0.5); ap.add_argument("--water_rising", action="store_true")
    a = ap.parse_args()
    if a.cmd == "validate": validate("fire"); validate("flood")
    elif a.cmd == "demo": demo()
    elif a.cmd == "fire":
        t, note = 1.0, "(no sensor readings: map shows susceptibility only)"
        if a.temp is not None and a.humidity is not None:
            t, ffwi, m = fire_weather_factor(a.temp, a.humidity, a.wind); note = f"(Fosberg index {ffwi}, fuel moisture ~{m}%)"
        predict("fire", a.s2, a.dem, a.out, t, note)
    elif a.cmd == "flood":
        t = flood_trigger_factor(a.rain, a.soil, a.water_rising) if (a.rain or a.water_rising) else 1.0
        predict("flood", a.s2, a.dem, a.out, t, f"(rain {a.rain} mm/24h, soil saturation {a.soil}, water rising {a.water_rising})")
