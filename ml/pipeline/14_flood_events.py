"""Step 14: more REAL floods for the water model (v2): Copernicus EMS flood delineations + Sentinel-2 6-band images
taken as close as possible to the date EMS mapped the water.

  python 14_flood_events.py
Output: training_data/floods_v2/<code>_<aoi>/ {labels.gpkg, s2_before_6band.tif, s2_during_6band.tif, info.json}
"""
import os, io, json, zipfile, datetime as dt, requests
import numpy as np, geopandas as gpd, pandas as pd, rasterio, openeo
from shapely.geometry import box
from common import show_login

OUT = "training_data/floods_v2"
EVENTS = {   # code -> AOI names (DEL = flood delineation products)
    "EMSR680": ["Murska", "Kranj", "Zalec"],          # Slovenia, Aug 2023
    "EMSR768": ["Karlovac", "Petrinja"],              # Croatia, Oct 2024
    "EMSR868": ["Orestiada", "Feres"],                # Greece (Evros river), Feb 2026
}
API = "https://rapidmapping.emergency.copernicus.eu/backend/dashboard-api/public-activations/?code="
S = requests.Session(); MAX_KM = 14

def s2(conn, bbox, win, path):
    cube = conn.load_collection("SENTINEL2_L2A", spatial_extent=bbox, temporal_extent=win,
                                bands=["B02", "B03", "B04", "B08", "B11", "B12", "SCL"], max_cloud_cover=95)
    scl = cube.band("SCL"); bad = (scl == 0) | (scl == 3) | (scl == 8) | (scl == 9) | (scl == 10)
    cube = cube.filter_bands(["B02", "B03", "B04", "B08", "B11", "B12"]).mask(bad).reduce_dimension(dimension="t", reducer="median")
    cube.download(path)
    with rasterio.open(path) as r: a = r.read(); return float((np.nan_to_num(a).sum(0) > 0).mean())

if __name__ == "__main__":
    conn = openeo.connect("openeo.dataspace.copernicus.eu").authenticate_oidc(display=show_login)
    for code, names in EVENTS.items():
        act = S.get(API + code).json()["results"][0]; t_event = dt.date.fromisoformat(act["eventTime"][:10])
        for a in act["aois"]:
            if a["name"] not in names: continue
            ps = [p for p in a["products"] if p["type"] == "DEL" and p.get("downloadPath") and (p.get("monitoringNumber") or 0) == 0]
            if not ps: continue
            p = max(ps, key=lambda p: p["version"]["number"])
            folder = f"{OUT}/{code}_{a['name'].replace(' ', '_')}"; os.makedirs(folder, exist_ok=True)
            z = zipfile.ZipFile(io.BytesIO(S.get(p["downloadPath"], timeout=600).content))
            ev = foot = None
            for n in z.namelist():
                if n.endswith("observedEventA_v%d.json" % p["version"]["number"]) or (n.endswith(".json") and "observedEventA" in n):
                    ev = gpd.read_file(io.BytesIO(z.read(n)))
                if n.endswith(".json") and "imageFootprintA" in n:
                    foot = gpd.read_file(io.BytesIO(z.read(n)))
            if ev is None or not len(ev): print(f"  {code} {a['name']}: no observed event layer"); continue
            col = "notation" if "notation" in ev.columns else "obj_desc"
            ev = ev[ev[col].astype(str).str.contains("Flood", case=False)].to_crs(4326)
            if not len(ev): print(f"  {code} {a['name']}: no flooded areas"); continue
            ev.to_file(f"{folder}/labels.gpkg", layer="flood")
            # date EMS saw the water (from the image footprint table if present)
            dates = []
            if foot is not None:
                for c in foot.columns:
                    if "date" in c.lower() or "acq" in c.lower():
                        try: dates += [pd.to_datetime(v).date() for v in foot[c].dropna()]
                        except Exception: pass
            t_img = max([d for d in dates if t_event <= d <= t_event + dt.timedelta(days=20)], default=t_event + dt.timedelta(days=1))
            c = ev.geometry.union_all().centroid; w, s_, e, n_ = ev.total_bounds
            half = MAX_KM / 2; dlat = half / 111; dlon = half / (111 * np.cos(np.radians(c.y)))
            bx = box(w, s_, e, n_).intersection(box(c.x - dlon, c.y - dlat, c.x + dlon, c.y + dlat)).buffer(0.01).bounds
            bbox = {"west": bx[0], "south": bx[1], "east": bx[2], "north": bx[3], "crs": "EPSG:4326"}
            info = {"code": code, "aoi": a["name"], "event": str(t_event), "ems_image_date": str(t_img), "bbox": bbox, "product": p["downloadPath"]}
            try:
                info["before_valid"] = s2(conn, bbox, [str(t_event - dt.timedelta(days=60)), str(t_event - dt.timedelta(days=3))], f"{folder}/s2_before_6band.tif")
                info["during_window"] = [str(t_img - dt.timedelta(days=1)), str(t_img + dt.timedelta(days=4))]
                info["during_valid"] = s2(conn, bbox, info["during_window"], f"{folder}/s2_during_6band.tif")
            except Exception as ex:
                info["error"] = f"{type(ex).__name__}: {str(ex)[:200]}"
            json.dump(info, open(f"{folder}/info.json", "w"), indent=2)
            print(f"  {code} {a['name']}: {len(ev)} flood polygons, EMS image {t_img}, cloud-free during {info.get('during_valid', 0):.0%} {info.get('error', '')}", flush=True)
