"""Step 12: DEMO bridge dataset = real intact bridges (Maxar Open Data 0.5 m + OpenStreetMap locations)
+ SYNTHETIC destroyed copies (a deck section removed and filled with the texture beside it).
Test set = REAL destroyed bridges from Derna (Copernicus EMS EMSR696) + real intact ones.

  python 12_synthetic_bridges.py index      index Maxar image footprints for the events below
  python 12_synthetic_bridges.py bridges    find bridges in OSM inside those footprints
  python 12_synthetic_bridges.py chips      cut chips, make synthetic destroyed copies, build test set
  python 12_synthetic_bridges.py pack       mosaic + labels for FlyPix, README

Output: datasets/bridges_demo_v1/   (CLEARLY MARKED: synthetic images are for a demo, not real damage)
Credits: "Maxar Open Data (CC BY-NC 4.0)" (non-commercial), "(c) OpenStreetMap contributors", "Copernicus EMS (EMSR696)".
"""
import os, sys, json, math, random, glob
from urllib.parse import urljoin
from concurrent.futures import ThreadPoolExecutor
import numpy as np, requests, rasterio, geopandas as gpd, pandas as pd
from shapely.geometry import shape, LineString, box, Point
from shapely.ops import transform as shp_transform
from rasterio.windows import from_bounds
from rasterio.warp import transform_bounds, transform as warp_xy
from PIL import Image, ImageFilter

OUT = "datasets/bridges_demo_v1"
EVENTS = ["Floods-Spain-Oct24", "Libya-Floods-Sept-2023", "Morocco-Earthquake-Sept-2023",
          "Emilia-Romagna-Italy-flooding-may23", "Kahramanmaras-turkey-earthquake-23", "Earthquake-Myanmar-March-2025"]
CHIP, RES = 256, 0.5            # 256 px at 0.5 m = 128 m
PER_EVENT = 110                 # max intact bridges per event
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
S = requests.Session(); S.headers["User-Agent"] = "cassini-hackathon-script/0.1"
random.seed(7); np.random.seed(7)

def index():
    os.makedirs(OUT, exist_ok=True)
    rows = []
    for ev in EVENTS:
        cu = f"https://maxar-opendata.s3.amazonaws.com/events/{ev}/collection.json"
        c = S.get(cu, timeout=60).json()
        urls = []
        for l in c["links"]:
            if l["rel"] != "child": continue
            au = urljoin(cu, l["href"]); a = S.get(au, timeout=60).json()
            urls += [urljoin(au, li["href"]) for li in a["links"] if li["rel"] == "item"]
        def get(u):
            try:
                it = S.get(u, timeout=60).json(); p = it["properties"]
                return {"event": ev, "id": it["id"], "date": p["datetime"][:10], "off_nadir": p.get("view:off_nadir") or 99,
                        "href": urljoin(u, it["assets"]["visual"]["href"]), "geometry": shape(it["geometry"])}
            except Exception: return None
        with ThreadPoolExecutor(16) as ex: got = [r for r in ex.map(get, urls) if r]
        rows += got; print(f"  {ev}: {len(got)} image tiles", flush=True)
    gpd.GeoDataFrame(rows, crs=4326).to_file(f"{OUT}/maxar_index.gpkg")

def overpass(q):
    for url in ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
                "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]:
        try:
            r = S.post(url, data={"data": q}, timeout=300)
            if r.status_code == 200: return r.json()
        except Exception: pass
    raise RuntimeError("all Overpass servers failed")

def bridges():
    idx = gpd.read_file(f"{OUT}/maxar_index.gpkg"); rows = []
    for ev, g in idx.groupby("event"):
        # bridges inside the union of this event's image footprints (split into the footprint's bounding box)
        foot = g.geometry.union_all(); w, s, e, n = foot.bounds
        q = f"""[out:json][timeout:250];way["bridge"~"yes|viaduct"]["highway"~"motorway|trunk|primary|secondary|tertiary|unclassified|residential"]({s},{w},{n},{e});out geom;"""
        try: d = overpass(q)
        except Exception as ex: print(f"  {ev}: OSM failed {ex}"); continue
        cand = []
        for el in d["elements"]:
            line = LineString([(p["lon"], p["lat"]) for p in el["geometry"]])
            if not foot.contains(line): continue
            L = line.length * 111000 * math.cos(math.radians(line.centroid.y)) * 0.85
            if 25 <= L <= 110: cand.append({"event": ev, "osm_id": el["id"], "highway": el["tags"].get("highway"), "length_m": round(L), "geometry": line})
        random.shuffle(cand); cand = cand[:PER_EVENT]; rows += cand
        print(f"  {ev}: {len(d['elements'])} OSM bridges, {len(cand)} usable (25-110 m, inside images)", flush=True)
    gpd.GeoDataFrame(rows, crs=4326).to_file(f"{OUT}/osm_bridges.gpkg")

def read_chip(href, lon, lat):
    with rasterio.open("/vsicurl/" + href) as src:
        x, y = warp_xy("EPSG:4326", src.crs, [lon], [lat]); x, y = x[0], y[0]; h = CHIP * RES / 2
        b = (x - h, y - h, x + h, y + h)
        a = src.read([1, 2, 3], window=from_bounds(*b, transform=src.transform), out_shape=(3, CHIP, CHIP), boundless=True, fill_value=0)
        return a, b, src.crs

def to_px(line4326, b, crs):
    xs, ys = warp_xy("EPSG:4326", crs, list(line4326.xy[0]), list(line4326.xy[1]))
    return [((x - b[0]) / RES, (b[3] - y) / RES) for x, y in zip(xs, ys)]

def good(a):
    blank = (a.sum(0) == 0).mean(); bright = (a.mean(0) > 235).mean()
    return blank < 0.02 and bright < 0.25

def destroy(img, pts, rng):
    """Remove 1 section (25-60% of the bridge length) of the deck and fill it with texture from beside the bridge."""
    im = img.copy().astype(np.float32); H, W = im.shape[1:]
    P = np.array(pts); seg_len = np.hypot(*np.diff(P, axis=0).T); tot = seg_len.sum()
    if tot < 20: return None, None
    cum = np.concatenate([[0], np.cumsum(seg_len)])
    frac = rng.uniform(0.5, 0.9); start = rng.uniform(0.05, 0.95 - frac) * tot; end = start + frac * tot
    def at(t):
        i = min(np.searchsorted(cum, t) - 1, len(P) - 2); i = max(i, 0); f = (t - cum[i]) / max(seg_len[i], 1e-6)
        return P[i] + f * (P[i + 1] - P[i]), (P[i + 1] - P[i]) / max(seg_len[i], 1e-6)
    p0, d = at(start); p1, _ = at(end); nrm = np.array([-d[1], d[0]])
    width = rng.uniform(14, 24)                                  # deck half-width in px (7-12 m), generous so the whole deck goes
    yy, xx = np.mgrid[0:H, 0:W]; q = np.stack([xx - p0[0], yy - p0[1]], -1)
    along = q @ d; across = q @ nrm; L = np.hypot(*(p1 - p0))
    mask = (along >= -2) & (along <= L + 2) & (np.abs(across) <= width)
    if mask.sum() < 50: return None, None
    deck = im[:, mask].mean(1)
    best, src = -1, None
    for sign in (-1, 1):                                          # texture from the side that differs most from the deck
        for k in (2.4, 3.4):
            sh = (nrm * (width * k) * sign).round().astype(int)
            cand = np.roll(np.roll(im, sh[1], axis=1), sh[0], axis=2)
            diff = np.abs(cand[:, mask].mean(1) - deck).sum()
            if diff > best: best, src = diff, cand
    if best < 60:                                                 # too similar (e.g. road under road): darken like a gap/shadow
        src = src * 0.55 + np.array([28, 34, 36], np.float32)[:, None, None]
    soft = np.array(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.5))) / 255.0
    out = im * (1 - soft) + src * soft
    for pe in (p0, p1):                                           # debris / dark broken ends
        r = rng.uniform(4, 8); m2 = ((xx - pe[0]) ** 2 + (yy - pe[1]) ** 2) <= r * r
        out[:, m2] = out[:, m2] * rng.uniform(0.4, 0.65) + rng.normal(0, 14, (3, m2.sum()))
    out += rng.normal(0, 3, out.shape)
    return np.clip(out, 0, 255).astype(np.uint8), (p0, p1)

def bbox_of(pts, pad=6):
    P = np.array(pts); x0, y0 = P.min(0) - pad; x1, y1 = P.max(0) + pad
    return [float(max(0, x0)), float(max(0, y0)), float(min(CHIP, x1)), float(min(CHIP, y1))]

def chips():
    idx = gpd.read_file(f"{OUT}/maxar_index.gpkg"); br = gpd.read_file(f"{OUT}/osm_bridges.gpkg")
    os.makedirs(f"{OUT}/train/images", exist_ok=True); os.makedirs(f"{OUT}/test/images", exist_ok=True)
    rng = np.random.default_rng(7); labels = []
    for k, row in br.iterrows():
        c = row.geometry.centroid
        cands = idx[(idx.event == row.event) & idx.contains(c)].sort_values("off_nadir")
        for _, it in cands.head(3).iterrows():
            try: a, b, crs = read_chip(it.href, c.x, c.y)
            except Exception: continue
            if not good(a): continue
            pts = to_px(row.geometry, b, crs)
            name = f"{row.event[:12]}_{row.osm_id}"
            Image.fromarray(np.moveaxis(a, 0, -1)).save(f"{OUT}/train/images/{name}_intact.png")
            labels.append({"split": "train", "image": f"{name}_intact.png", "class": "bridge_intact", "synthetic": False,
                           "bbox": bbox_of(pts), "event": row.event, "date": it.date, "osm_id": int(row.osm_id)})
            fake, gap = destroy(a, pts, rng)
            if fake is not None:
                Image.fromarray(np.moveaxis(fake, 0, -1)).save(f"{OUT}/train/images/{name}_destroyed_SYNTHETIC.png")
                labels.append({"split": "train", "image": f"{name}_destroyed_SYNTHETIC.png", "class": "bridge_destroyed", "synthetic": True,
                               "bbox": bbox_of(pts), "line_px": [list(map(float, p)) for p in pts], "gap_px": [list(map(float, gap[0])), list(map(float, gap[1]))],
                               "event": row.event, "date": it.date, "osm_id": int(row.osm_id)})
            break
        if k % 25 == 0: print(f"  chips: {k+1}/{len(br)} bridges, {len(labels)} images", flush=True)
    # REAL test set: Derna bridges graded by Copernicus EMS on the Maxar AFTER image
    d = glob.glob("training_data/events/flood_EMSR696*/Derna")[0]
    ems = gpd.read_file(f"{d}/labels.gpkg", layer="transportationL")
    ems = ems[ems[[c for c in ["obj_type", "info", "simplified"] if c in ems.columns]].astype(str).apply(lambda s: s.str.contains("ridge")).any(axis=1)].to_crs(4326)
    after = idx[(idx.event == "Libya-Floods-Sept-2023") & (idx.date >= "2023-09-11")]
    for i, r in ems.reset_index(drop=True).iterrows():
        c = r.geometry.centroid; cands = after[after.contains(c)].sort_values("off_nadir")
        for _, it in cands.head(3).iterrows():
            try: a, b, crs = read_chip(it.href, c.x, c.y)
            except Exception: continue
            if not good(a): continue
            cls = "bridge_destroyed" if r.damage_gra in ("Destroyed", "Damaged") else "bridge_intact"
            name = f"DERNA_REAL_{i}_{r.damage_gra.replace(' ', '_')}.png"
            Image.fromarray(np.moveaxis(a, 0, -1)).save(f"{OUT}/test/images/{name}")
            labels.append({"split": "test", "image": name, "class": cls, "synthetic": False, "bbox": bbox_of(to_px(r.geometry, b, crs)),
                           "event": "Libya-Floods-Sept-2023", "date": it.date, "ems_grade": r.damage_gra})
            break
    json.dump(labels, open(f"{OUT}/labels.json", "w"), indent=1)
    df = pd.DataFrame(labels); print(df.groupby(["split", "class", "synthetic"]).size())

def pack():
    """One big image per split (a grid of chips) + one GeoJSON of boxes, so FlyPix needs 1 upload + 1 label import each.
    The grid is placed at a made-up location (EPSG:3857 near 0,0) - it is NOT a real place."""
    from rasterio.transform import from_origin
    labels = json.load(open(f"{OUT}/labels.json"))
    for split in ["train", "test"]:
        L = [l for l in labels if l["split"] == split]; random.shuffle(L)
        n = math.ceil(math.sqrt(len(L))); W = n * CHIP
        canvas = np.zeros((3, W, W), np.uint8); feats = []
        x0, y0 = 1000.0, 1000.0 + W * RES                         # metres in EPSG:3857, fake origin
        for i, l in enumerate(L):
            r, c = divmod(i, n); im = np.array(Image.open(f"{OUT}/{split}/images/{l['image']}").convert("RGB"))
            canvas[:, r*CHIP:(r+1)*CHIP, c*CHIP:(c+1)*CHIP] = np.moveaxis(im, -1, 0)
            bx0, by0, bx1, by1 = l["bbox"]
            gx0 = x0 + (c*CHIP + bx0) * RES; gx1 = x0 + (c*CHIP + bx1) * RES
            gy0 = y0 - (r*CHIP + by1) * RES; gy1 = y0 - (r*CHIP + by0) * RES
            feats.append({"geometry": box(gx0, gy0, gx1, gy1), "class": l["class"], "synthetic": l["synthetic"], "image": l["image"]})
        prof = {"driver": "GTiff", "height": W, "width": W, "count": 3, "dtype": "uint8", "crs": "EPSG:3857",
                "transform": from_origin(x0, y0, RES, RES), "compress": "deflate", "tiled": True, "photometric": "RGB"}
        with rasterio.open(f"{OUT}/FLYPIX_{split}_mosaic.tif", "w", **prof) as dst: dst.write(canvas)
        gpd.GeoDataFrame(feats, crs=3857).to_crs(4326).to_file(f"{OUT}/FLYPIX_{split}_labels.geojson", driver="GeoJSON")
        prev = Image.fromarray(np.moveaxis(canvas, 0, -1)); prev.thumbnail((2000, 2000)); prev.save(f"{OUT}/PREVIEW_{split}_mosaic.jpg", quality=80)
        print(f"  {split}: {len(L)} chips -> {W}x{W} px mosaic")

if __name__ == "__main__":
    {"index": index, "bridges": bridges, "chips": chips, "pack": pack}[sys.argv[1]]()
