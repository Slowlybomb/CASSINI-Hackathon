"""Step 11: build a ready-to-train sample dataset (image tiles + label masks) from everything in training_data/.

Output: datasets/saol_v1/<task>/<split>/{images,masks}/<event>_<r>_<c>.png  (+ index.csv, stats.json, README.txt)
  tasks:
    flood_s1   Sentinel-1 radar 10 m, 256 px tiles. image = RGB(VV before, VV after, VH after) 8-bit
               mask: 0 dry, 1 flooded, 2 normal water                                   (labels: UNOSAT)
    flood_s2   Sentinel-2 10 m false colour (SWIR/NIR/red), 256 px tiles. mask: 0 dry, 1 flooded (labels: Copernicus EMS)
    fire_s2    Sentinel-2 10 m false colour after the fire, 256 px. mask: 0 unburnt, 1 burnt   (labels: Copernicus EMS)
    damage_05m Maxar 0.5 m after image, 512 px tiles. mask: 0 background, 1 possibly damaged, 2 damaged, 3 destroyed
               EMS gives building POINTS, not outlines: each point is drawn as a 6 m-radius disc (approximate!)
  Splits are by EVENT (the model is tested on disasters it never saw), see SPLITS.
  Tiles that are mostly empty (no data) are skipped; tiles with no positive pixels are kept only up to 1 per positive tile.
"""
import os, glob, json, random, csv
import numpy as np, rasterio, geopandas as gpd, pandas as pd
from rasterio import features
from PIL import Image

random.seed(42)
OUT = "datasets/saol_v1"
TD = "training_data"
SPLITS = {  # event -> split
    "kakhovka": "train", "valencia": "test",
    "emilia_bagnacavallo": "train", "emilia_lamone": "val", "derna": "test",
    "rhodes": "train", "evros": "train", "spain_odollo": "val", "spain_villablino": "test",
    "derna_05m": "train", "valencia_05m": "val", "morocco_amizmiz_05m": "train", "morocco_talat_05m": "val", "myanmar_meiktila_05m": "test",
}
rows = []; stats = {}

def db8(a, lo=-25, hi=0):
    a = np.where(a > -100, a, np.nan)
    return (np.nan_to_num(np.clip((a - lo) / (hi - lo), 0, 1)) * 255).astype("uint8")

def rasterize(gdf, ref, burn):
    """burn: list of (filter_fn, value) applied in order (later wins)."""
    with rasterio.open(ref) as r: shape, tr, crs = (r.height, r.width), r.transform, r.crs
    m = np.zeros(shape, "uint8")
    for fn, val in burn:
        g = gdf[fn(gdf)].to_crs(crs) if len(gdf) else gdf
        geoms = [x for x in g.geometry if x is not None and not x.is_empty]
        if geoms: features.rasterize(geoms, out_shape=shape, transform=tr, default_value=val, out=m)
    return m

def tile(task, event, img, mask, size, valid=None):
    split = SPLITS[event]; d = f"{OUT}/{task}/{split}"
    os.makedirs(f"{d}/images", exist_ok=True); os.makedirs(f"{d}/masks", exist_ok=True)
    H, W = mask.shape; pos, neg = [], []
    for r in range(0, H - size + 1, size):
        for c in range(0, W - size + 1, size):
            im = img[:, r:r+size, c:c+size]; mk = mask[r:r+size, c:c+size]
            v = (im.sum(0) > 0) if valid is None else valid[r:r+size, c:c+size]
            if v.mean() < 0.8: continue
            (pos if (mk > 0).any() and not (task.startswith("flood") and ((mk == 1).mean() < 0.002)) else neg).append((r, c))
    random.shuffle(neg); keep = pos + neg[:max(len(pos), 1)]
    counts = np.zeros(4, np.int64)
    for r, c in keep:
        name = f"{event}_{r}_{c}"
        Image.fromarray(np.moveaxis(img[:, r:r+size, c:c+size], 0, -1)).save(f"{d}/images/{name}.png")
        mk = mask[r:r+size, c:c+size]; Image.fromarray(mk).save(f"{d}/masks/{name}.png")
        counts += np.bincount(mk.ravel(), minlength=4)[:4]
        rows.append({"task": task, "split": split, "event": event, "tile": name, "row": r, "col": c,
                     "positive_fraction": round(float((mk > 0).mean()), 4)})
    stats.setdefault(task, {})[event] = {"split": split, "tiles": len(keep), "positive_tiles": len(pos), "pixels_per_class": counts.tolist()}
    print(f"  {task:10} {event:22} {split:5} tiles={len(keep):4} (with labels {len(pos)})")

def read_rgb(path, bands=(1, 2, 3)):
    with rasterio.open(path) as r: return r.read(list(bands))

def ems(event_glob, area):
    f = glob.glob(f"{TD}/events/{event_glob}/{area}/labels.gpkg")[0]
    return {l: gpd.read_file(f, layer=l) for l in gpd.list_layers(f)["name"]}, os.path.dirname(f)

# ---------- FLOOD, Sentinel-1 (Kakhovka, UNOSAT labels on the radar grid)
b = rasterio.open(f"{TD}/kakhovka/sentinel1/s1_before_VV_VH_dB.tif").read(); a = rasterio.open(f"{TD}/kakhovka/sentinel1/s1_after_VV_VH_dB.tif").read()
m = rasterio.open(f"{TD}/kakhovka/labels/flood_mask_0dry_1flood_2water.tif").read(1)
h, w = min(b.shape[1], a.shape[1], m.shape[0]), min(b.shape[2], a.shape[2], m.shape[1])
img = np.stack([db8(b[0, :h, :w]), db8(a[0, :h, :w]), db8(a[1, :h, :w], -30, -5)])
tile("flood_s1", "kakhovka", img, m[:h, :w], 256, valid=np.isfinite(a[0, :h, :w]))
# Valencia radar as an unlabelled-style test needs labels: use EMS Horta Sud flood extent on the radar grid
vb = rasterio.open(f"{TD}/valencia/sentinel1/s1_before_VV_VH_dB.tif").read(); va = rasterio.open(f"{TD}/valencia/sentinel1/s1_after_VV_VH_dB.tif").read()
vl = gpd.read_file(f"{TD}/highres/valencia_paiporta/ems_labels_paiporta.gpkg", layer="flood_extent_and_traces")
vraw = glob.glob(f"{TD}/highres/valencia_paiporta/labels_ems_raw/*DEL*/*observedEventA*.shp") + glob.glob(f"{TD}/highres/valencia_paiporta/labels_ems_raw/*GRA*/*observedEventA*.shp")
vl = pd.concat([gpd.read_file(p).to_crs(4326) for p in vraw])
vm = rasterize(vl, f"{TD}/valencia/sentinel1/s1_after_VV_VH_dB.tif", [(lambda g: g.get("notation", pd.Series("", index=g.index)).astype(str).str.contains("Flooded"), 1)])
h, w = min(vb.shape[1], va.shape[1], vm.shape[0]), min(vb.shape[2], va.shape[2], vm.shape[1])
tile("flood_s1", "valencia", np.stack([db8(vb[0, :h, :w]), db8(va[0, :h, :w]), db8(va[1, :h, :w], -30, -5)]), vm[:h, :w], 128, valid=np.isfinite(va[0, :h, :w]))

# ---------- FLOOD + FIRE, Sentinel-2 false colour after the event, EMS polygons
for task, event, eglob, area, word in [
    ("flood_s2", "emilia_bagnacavallo", "flood_EMSR659*", "Bagnacavallo", "Flooded"),
    ("flood_s2", "emilia_lamone", "flood_EMSR659*", "Lamone-Faenza", "Flooded"),
    ("flood_s2", "derna", "flood_EMSR696*", "Derna", "Flooded|Flood trace"),
    ("fire_s2", "rhodes", "fire_EMSR675*", "Salakos", "Burnt"),
    ("fire_s2", "evros", "fire_EMSR686*", "Aristino", "Burnt"),
    ("fire_s2", "spain_odollo", "fire_EMSR837*", "Odollo", "Burnt"),
    ("fire_s2", "spain_villablino", "fire_EMSR837*", "Villablino", "Burnt"),
]:
    L, d = ems(eglob, area)
    ref = f"{d}/sentinel2/s2_after_falsecolor_swir_nir_red.tif"
    ev = pd.concat([g for n, g in L.items() if n.startswith("observedEvent") and len(g) and g.geom_type.isin(["Polygon", "MultiPolygon"]).any()])
    col = "notation" if "notation" in ev.columns else "obj_desc"
    mk = rasterize(ev.to_crs(4326), ref, [(lambda g, w=word, c=col: g[c].astype(str).str.contains(w, case=False), 1)])
    tile(task, event, read_rgb(ref), mk, 256)

# ---------- BUILDING DAMAGE, 0.5 m Maxar after image, EMS building points as discs
grade = {"Possibly damaged": 1, "Damaged": 2, "Destroyed": 3}
def damage(event, img_path, pts):
    pts = pts[pts["damage_gra"].isin(grade)]
    with rasterio.open(img_path) as r: crs = r.crs
    discs = pts.to_crs(crs).copy(); discs["geometry"] = discs.buffer(6.0)
    mk = rasterize(discs.to_crs(4326), img_path, [(lambda g, k=k: g["damage_gra"] == k, v) for k, v in grade.items()])
    tile("damage_05m", event, read_rgb(img_path), mk, 512)

damage("valencia_05m", f"{TD}/highres/valencia_paiporta/2024-11-02_1030010107742A00.tif",
       gpd.read_file(f"{TD}/highres/valencia_paiporta/ems_labels_paiporta.gpkg", layer="buildings_damage_grade"))
for event, eglob, area in [("derna_05m", "flood_EMSR696*", "Derna"), ("morocco_amizmiz_05m", "earthquake_EMSR695*", "Amizmiz"),
                           ("morocco_talat_05m", "earthquake_EMSR695*", "Talat-NYaaqoub"), ("myanmar_meiktila_05m", "earthquake_EMSR798*", "Meiktila")]:
    L, d = ems(eglob, area)
    after = glob.glob(f"{d}/highres/maxar_after_*.tif")
    if after and "builtUpP" in L: damage(event, after[0], L["builtUpP"])

with open(f"{OUT}/index.csv", "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
json.dump(stats, open(f"{OUT}/stats.json", "w"), indent=2)
print("tiles:", len(rows))
