"""Step 10: multi-crisis training data from Copernicus Emergency Management Service (EMS) activations.

For each event: official EMS labels (burnt area / flood extent / building + road damage grades),
Sentinel-2 10 m before/after composites over the labelled area, and (where Maxar Open Data covers it)
0.5 m before/after crops around the worst damage.

  python 10_collect_ems_events.py                 all events in EVENTS
  python 10_collect_ems_events.py EMSR686 ...     only these

Output: training_data/events/<crisis>_<code>_<place>/  (labels.gpkg, sentinel2/, highres/, info.json)
Credits: "Copernicus Emergency Management Service (<code>)", "Contains modified Copernicus Sentinel data",
         Maxar: "Maxar Open Data (CC BY-NC 4.0)" - non-commercial only.
"""
import sys, os, io, json, zipfile, datetime as dt, requests
import numpy as np, geopandas as gpd, pandas as pd, rasterio, openeo
from shapely import wkt
from shapely.geometry import box, Point
from PIL import Image
from common import show_login

EVENTS = [
    # code, crisis, place label, AOI names to take (None = all, max 3), Maxar event (or None)
    ("EMSR686", "fire", "evros_greece", None, None),
    ("EMSR675", "fire", "rhodes_greece", None, None),
    ("EMSR837", "fire", "west_spain", ["Villablino", "Odollo"], None),
    ("EMSR695", "earthquake", "morocco", ["Amizmiz", "Talat-NYaaqoub", "Tahnaout"], "Morocco-Earthquake-Sept-2023"),
    ("EMSR798", "earthquake", "myanmar", ["Pyinmana", "Meiktila", "Kyaukse"], "Earthquake-Myanmar-March-2025"),
    ("EMSR659", "flood", "emilia_romagna", ["Lamone-Faenza", "Bagnacavallo"], "Emilia-Romagna-Italy-flooding-may23"),
    ("EMSR696", "flood", "derna_libya", ["Derna", "Wadi Qattara Dam"], "Libya-Floods-Sept-2023"),
]
API = "https://rapidmapping.emergency.copernicus.eu/backend/dashboard-api/public-activations/?code="
MAX_S2_KM = 20       # cap Sentinel-2 area per AOI (km side)
S = requests.Session()

def stretch8(a, scale, gamma):
    return (np.clip(np.nan_to_num(a) / scale, 0, 1) ** (1 / gamma) * 255).astype("uint8")

def save_png(path, arr):
    im = Image.fromarray(np.moveaxis(arr, 0, -1)); im.thumbnail((1600, 1600)); im.save(path, quality=85)

def pick_products(aoi):
    """Prefer the grading product (damage grades); else the first non-monitoring delineation."""
    prods = [p for p in aoi["products"] if p.get("downloadPath")]
    gra = [p for p in prods if p["type"] == "GRA"]
    if gra: return [max(gra, key=lambda p: (p.get("monitoringNumber") or 0, p["version"]["number"]))]
    dl = [p for p in prods if p["type"] == "DEL"]
    return [max(dl, key=lambda p: (p.get("monitoringNumber") or 0, p["version"]["number"]))] if dl else []

def get_labels(prod, out_dir):
    """Download an EMS product zip in memory and keep only the vector layers."""
    z = zipfile.ZipFile(io.BytesIO(S.get(prod["downloadPath"], timeout=600).content))
    layers = {}
    for n in z.namelist():
        if n.endswith(".json"):
            name = n.rsplit("/", 1)[-1].rsplit("_", 2)[-2]
            try:
                g = gpd.read_file(io.BytesIO(z.read(n)))
                if len(g): layers[name] = g
            except Exception:
                pass
    return layers

def s2_pair(conn, bbox, when, folder):
    os.makedirs(folder, exist_ok=True)
    t = dt.date.fromisoformat(when[:10])
    windows = {"before": [str(t - dt.timedelta(days=45)), str(t - dt.timedelta(days=1))],
               "after": [str(t + dt.timedelta(days=1)), str(t + dt.timedelta(days=30))]}
    for label, win in windows.items():
        cube = conn.load_collection("SENTINEL2_L2A", spatial_extent=bbox, temporal_extent=win,
                                    bands=["B02", "B03", "B04", "B08", "B11", "B12", "SCL"], max_cloud_cover=70)
        scl = cube.band("SCL")
        bad = (scl == 0) | (scl == 3) | (scl == 8) | (scl == 9) | (scl == 10)
        cube = cube.filter_bands(["B02", "B03", "B04", "B08", "B11", "B12"]).mask(bad).reduce_dimension(dimension="t", reducer="median")
        raw = f"{folder}/{label}_raw.tif"; cube.download(raw)
        with rasterio.open(raw) as src: r = src.read().astype("float32"); prof = src.profile
        os.remove(raw)
        p = dict(prof); p.update(dtype="uint16", count=6, nodata=0, compress="deflate", predictor=2)
        with rasterio.open(f"{folder}/s2_{label}_6band_uint16.tif", "w", **p) as dst:
            dst.write(np.nan_to_num(r).clip(0, 65535).astype("uint16"))
            for i, n in enumerate(["B02 blue", "B03 green", "B04 red", "B08 NIR", "B11 SWIR1", "B12 SWIR2"], 1): dst.set_band_description(i, n)
        r = r / 10000.0
        tc = stretch8(np.stack([r[2], r[1], r[0]]), 0.25, 1.4); fc = stretch8(np.stack([r[5], r[3], r[2]]), 0.4, 1.3)
        p8 = dict(prof); p8.update(dtype="uint8", count=3, nodata=None, compress="deflate", photometric="RGB")
        for nm, arr in [("truecolor", tc), ("falsecolor_swir_nir_red", fc)]:
            with rasterio.open(f"{folder}/s2_{label}_{nm}.tif", "w", **p8) as dst: dst.write(arr)
            save_png(f"{folder}/s2_{label}_{nm}.png", arr)
    return windows

def maxar_items(event, pt):
    from urllib.parse import urljoin
    from shapely.geometry import shape
    cu = f"https://maxar-opendata.s3.amazonaws.com/events/{event}/collection.json"
    c = S.get(cu).json()
    for l in c["links"]:
        if l["rel"] != "child": continue
        au = urljoin(cu, l["href"]); a = S.get(au).json()
        for li in a["links"]:
            if li["rel"] != "item": continue
            iu = urljoin(au, li["href"]); it = S.get(iu).json()
            if shape(it["geometry"]).contains(pt):
                it["_url"] = iu; yield it

def maxar_pair(event, lon, lat, when, folder, half_km=1.5, res=0.5):
    from urllib.parse import urljoin
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds
    from rasterio.transform import from_origin
    os.makedirs(folder, exist_ok=True)
    its = list(maxar_items(event, Point(lon, lat)))
    t = when[:10]
    pre = [i for i in its if i["properties"]["datetime"][:10] < t]
    post = [i for i in its if i["properties"]["datetime"][:10] > t]
    chosen = {}
    if pre: chosen["before"] = min(pre, key=lambda i: (i["properties"].get("view:off_nadir") or 99) - (0 if i["properties"]["datetime"][:4] >= t[:4] else -30))
    if post: chosen["after"] = min(post, key=lambda i: (i["properties"]["datetime"][:10], (i["properties"].get("view:off_nadir") or 99) > 30))
    dlat = half_km / 111.0; dlon = half_km / (111.0 * np.cos(np.radians(lat)))
    res_info = {}
    for label, it in chosen.items():
        href = urljoin(it["_url"], it["assets"]["visual"]["href"])
        with rasterio.open("/vsicurl/" + href) as src:
            b = transform_bounds("EPSG:4326", src.crs, lon - dlon, lat - dlat, lon + dlon, lat + dlat)
            w, h = int((b[2] - b[0]) / res), int((b[3] - b[1]) / res)
            a = src.read([1, 2, 3], window=from_bounds(*b, transform=src.transform), out_shape=(3, h, w), boundless=True, fill_value=0)
            prof = src.profile
        prof.update(driver="GTiff", height=h, width=w, count=3, transform=from_origin(b[0], b[3], res, res),
                    compress="jpeg", photometric="YCbCr", tiled=True, blockxsize=512, blockysize=512)
        d = it["properties"]["datetime"][:10]
        path = f"{folder}/maxar_{label}_{d}.tif"
        with rasterio.open(path, "w", **prof) as dst: dst.write(a)
        save_png(path.replace(".tif", ".jpg"), a)
        res_info[label] = {"date": d, "acquisition": it["id"].split("/")[-1], "gsd_m": it["properties"].get("gsd"),
                           "off_nadir": it["properties"].get("view:off_nadir"), "nodata_fraction": float((a.sum(0) == 0).mean())}
    return res_info

def run(code, crisis, place, aoi_names, maxar_event, conn):
    act = S.get(API + code).json()["results"][0]
    root = f"training_data/events/{crisis}_{code}_{place}"; os.makedirs(root, exist_ok=True)
    aois = act["aois"]
    if aoi_names: aois = [a for a in aois if a["name"] in aoi_names]
    aois = [a for a in aois if pick_products(a)][:3]
    info = {"code": code, "name": act["name"], "crisis": crisis, "event_time": act["eventTime"],
            "source": f"https://rapidmapping.emergency.copernicus.eu/{code}", "aois": []}
    for a in aois:
        slug = a["name"].replace(" ", "_").replace("'", "")
        folder = f"{root}/{slug}"; os.makedirs(folder, exist_ok=True)
        ai = {"aoi": a["name"], "number": a["number"], "products": []}
        layers = {}
        for p in pick_products(a):
            ai["products"].append({"type": p["type"], "monitoring": p.get("monitoringNumber"), "version": p["version"]["number"],
                                   "delivered": p["version"]["deliveryTime"][:10], "url": p["downloadPath"]})
            layers.update(get_labels(p, folder))
        summary = {}
        for name, g in layers.items():
            g.to_file(f"{folder}/labels.gpkg", layer=name)
            s = {"features": len(g)}
            for col in ["damage_gra", "notation", "obj_desc"]:
                if col in g.columns: s[col] = {str(k): int(v) for k, v in g[col].value_counts().items()}
            summary[name] = s
        ai["label_layers"] = summary
        # area for Sentinel-2: the AOI extent, capped
        ext = wkt.loads(a["extent"]); c = ext.centroid
        half = MAX_S2_KM / 2
        dlat = half / 111.0; dlon = half / (111.0 * np.cos(np.radians(c.y)))
        bx = ext.intersection(box(c.x - dlon, c.y - dlat, c.x + dlon, c.y + dlat)).bounds
        bbox = {"west": bx[0], "south": bx[1], "east": bx[2], "north": bx[3], "crs": "EPSG:4326"}
        try:
            ai["sentinel2_windows"] = s2_pair(conn, bbox, act["eventTime"], f"{folder}/sentinel2")
            ai["sentinel2_bbox"] = bbox
        except Exception as e:
            ai["sentinel2_error"] = f"{type(e).__name__}: {str(e)[:200]}"
        # Maxar crop around the densest damaged buildings
        if maxar_event:
            pts = [g for n, g in layers.items() if "damage_gra" in g.columns and g.geom_type.isin(["Point"]).any()]
            if pts:
                g = pd.concat(pts).to_crs(4326)
                hit = g[g["damage_gra"].astype(str).str.contains("Destroyed|Damaged", case=False, na=False)]
                g = hit if len(hit) else g
                lon, lat = float(g.geometry.x.median()), float(g.geometry.y.median())
                try:
                    ai["maxar"] = maxar_pair(maxar_event, lon, lat, act["eventTime"], f"{folder}/highres")
                    ai["maxar_centre"] = [lon, lat]
                except Exception as e:
                    ai["maxar_error"] = f"{type(e).__name__}: {str(e)[:200]}"
        info["aois"].append(ai)
        print(f"  {code} {a['name']}: layers={list(summary)} s2={'ok' if 'sentinel2_windows' in ai else ai.get('sentinel2_error')} "
              f"maxar={list(ai.get('maxar', {})) or ai.get('maxar_error', '-')}", flush=True)
    json.dump(info, open(f"{root}/info.json", "w"), indent=2)

if __name__ == "__main__":
    want = set(sys.argv[1:])
    conn = openeo.connect("openeo.dataspace.copernicus.eu").authenticate_oidc(display=show_login)
    for ev in EVENTS:
        if want and ev[0] not in want: continue
        print("==", ev[0], ev[1], ev[2], flush=True)
        try: run(*ev, conn)
        except Exception as e: print(f"  {ev[0]} FAILED: {type(e).__name__}: {str(e)[:300]}", flush=True)
    print("done")
