"""Step 8: training data for DESTROYED BRIDGES and BLOCKED ROADS (Kakhovka / Kherson area).

Writes training_data/bridges_roads/:
  bridges/<id>/  before + after image chips (~4 x 5 km) around each destroyed bridge:
      s2_before/after_truecolor.tif, s2_before/after_falsecolor.tif   Sentinel-2 cloud-free median composites
      s1_before/after_VV_8bit.tif, s1_change_rgb.tif                   Sentinel-1 radar (bridges are very bright on radar;
                                                                        a destroyed span goes dark)
      bridge_outline.gpkg                                              the bridge itself from OpenStreetMap (label)
  bridges_all.gpkg      every bridge in the area from OSM, with destroyed=yes/no  (labels: intact vs destroyed)
  roads_status.gpkg     every drivable road in the Kherson box, with flooded (UNOSAT flood 6-9 Jun 2023),
                        on_destroyed_bridge, and blocked = either  -> ready for routing and as road labels
"""
import os, json, numpy as np, rasterio, openeo, geopandas as gpd, pandas as pd
from shapely.geometry import LineString
from PIL import Image
from common import show_login

OUT = "training_data/bridges_roads"
D = 0.025   # chip half-size in degrees (~2 km east-west, ~2.8 km north-south)

# Destroyed bridges found in OpenStreetMap (tags destroyed=yes / ruins=yes / destroyed:highway), with event windows.
# Dates: Antonivskyi road + rail and Darivka bridges were blown up during the Russian retreat from Kherson, ~11 Nov 2022;
# Nova Kakhovka dam road destroyed 6 Jun 2023. Oleshky bridge: OSM cites a 2025 source, exact date unverified.
BRIDGES = {
    "antonivskyi_road_bridge": {"lat": 46.670, "lon": 32.720, "event": "Nov 2022",
        "before": ["2022-09-01", "2022-11-05"], "after": ["2022-11-20", "2023-04-30"]},
    "antonivka_railway_bridge": {"lat": 46.673, "lon": 32.798, "event": "Nov 2022",
        "before": ["2022-09-01", "2022-11-05"], "after": ["2022-11-20", "2023-04-30"]},
    "darivka_bridge": {"lat": 46.743, "lon": 32.811, "event": "Nov 2022",
        "before": ["2022-09-01", "2022-11-05"], "after": ["2022-11-20", "2023-04-30"]},
    "nova_kakhovka_dam_road": {"lat": 46.778, "lon": 33.370, "event": "6 Jun 2023",
        "before": ["2023-05-01", "2023-06-05"], "after": ["2023-06-10", "2023-08-31"]},
    "oleshky_bridge": {"lat": 46.636, "lon": 32.723, "event": "by 2025 (date unverified)",
        "before": ["2024-05-01", "2024-09-30"], "after": ["2025-05-01", "2025-09-30"]},
}

def stretch(a, lo, hi):
    return (np.nan_to_num(np.clip((a - lo) / (hi - lo), 0, 1)) * 255).astype("uint8")

def save8(path, arr, prof):
    p = dict(prof); p.update(dtype="uint8", count=arr.shape[0], nodata=None, compress="deflate")
    if arr.shape[0] == 3: p["photometric"] = "RGB"
    with rasterio.open(path, "w", **p) as dst: dst.write(arr)
    Image.fromarray(arr[0] if arr.shape[0] == 1 else np.moveaxis(arr, 0, -1)).save(path.replace(".tif", ".png"))

def s2_composite(conn, bbox, window, path_stem):
    cube = conn.load_collection("SENTINEL2_L2A", spatial_extent=bbox, temporal_extent=window,
                                bands=["B02", "B03", "B04", "B08", "B12", "SCL"], max_cloud_cover=60)
    scl = cube.band("SCL")
    cloudy = (scl == 3) | (scl == 8) | (scl == 9) | (scl == 10) | (scl == 0)
    cube = cube.filter_bands(["B02", "B03", "B04", "B08", "B12"]).mask(cloudy).reduce_dimension(dimension="t", reducer="median")
    raw = path_stem + "_raw.tif"; cube.download(raw)
    with rasterio.open(raw) as src: r = src.read().astype("float32") / 10000.0; prof = src.profile
    os.remove(raw)
    B, G, R, N, S = r
    save8(path_stem + "_truecolor.tif", (np.clip(np.stack([R, G, B]) / 0.25, 0, 1) ** (1 / 1.4) * 255).astype("uint8"), prof)
    save8(path_stem + "_falsecolor.tif", (np.clip(np.stack([S, N, R]) / 0.4, 0, 1) ** (1 / 1.3) * 255).astype("uint8"), prof)

def s1_mean(conn, bbox, window, path):
    cube = (conn.load_collection("SENTINEL1_GRD", spatial_extent=bbox, temporal_extent=window, bands=["VV"])
            .sar_backscatter(coefficient="sigma0-ellipsoid").reduce_dimension(dimension="t", reducer="mean"))
    raw = path + "_raw.tif"; cube.download(raw)
    with rasterio.open(raw) as src: a = src.read(1).astype("float32"); prof = src.profile
    os.remove(raw)
    a = np.where(a > 0, 10 * np.log10(np.where(a > 0, a, 1)), np.nan)
    save8(path, stretch(a, -25, 5)[None], prof)
    return stretch(a, -25, 5), prof

def osm_bridges():
    d = json.load(open("training_data/osm_bridges_raw.json", encoding="utf8"))
    rows = []
    for e in d["elements"]:
        t = e.get("tags", {})
        geom = LineString([(p["lon"], p["lat"]) for p in e["geometry"]])
        destroyed = any(k in t for k in ["destroyed", "ruins", "destroyed:highway", "destroyed:bridge"]) or \
                    t.get("highway") == "destroyed" or t.get("railway") == "destroyed"
        rows.append({"osm_id": e["id"], "name": t.get("name:en") or t.get("name", ""), "name_local": t.get("name", ""),
                     "kind": t.get("highway") or t.get("railway") or "", "destroyed": bool(destroyed),
                     "source_damage": t.get("source:damage", ""), "geometry": geom})
    return gpd.GeoDataFrame(rows, crs=4326)

if __name__ == "__main__":
    os.makedirs(f"{OUT}/bridges", exist_ok=True)
    br = osm_bridges()
    br.to_file(f"{OUT}/bridges_all.gpkg", layer="bridges")
    print(f"bridges from OSM: {len(br)} segments, {br.destroyed.sum()} marked destroyed")

    # roads: flooded and/or crossing a destroyed bridge
    roads = gpd.read_file("training_data/kakhovka/osm/roads.gpkg")
    flood = gpd.read_file("training_data/kakhovka/labels/unosat_labels.gpkg", layer="flood_cumulative_6to9jun").to_crs(roads.crs)
    water = gpd.read_file("training_data/kakhovka/labels/unosat_labels.gpkg", layer="normal_water_before").to_crs(roads.crs)
    newflood = flood.geometry.union_all().difference(water.geometry.union_all())
    roads["flooded"] = roads.intersects(newflood)
    dead = br[br.destroyed].to_crs(roads.crs).buffer(0.0003).union_all()
    roads["on_destroyed_bridge"] = roads.intersects(dead)
    roads["blocked"] = roads.flooded | roads.on_destroyed_bridge
    roads.to_file(f"{OUT}/roads_status.gpkg", layer="roads")
    print(f"roads: {len(roads)} segments, {roads.flooded.sum()} flooded, {roads.on_destroyed_bridge.sum()} on destroyed bridges")

    conn = openeo.connect("openeo.dataspace.copernicus.eu").authenticate_oidc(display=show_login)
    for bid, b in BRIDGES.items():
        folder = f"{OUT}/bridges/{bid}"; os.makedirs(folder, exist_ok=True)
        bbox = {"west": b["lon"] - D, "east": b["lon"] + D, "south": b["lat"] - D, "north": b["lat"] + D, "crs": "EPSG:4326"}
        box = (bbox["west"], bbox["south"], bbox["east"], bbox["north"])
        sel = br[br.intersects(gpd.GeoSeries.from_xy([b["lon"]], [b["lat"]], crs=4326).buffer(0.006).iloc[0])]
        if len(sel): sel.to_file(f"{folder}/bridge_outline.gpkg", layer="bridge")
        json.dump({k: v for k, v in b.items()} | {"bbox": bbox}, open(f"{folder}/info.json", "w"), indent=2)
        try:
            for when in ["before", "after"]:
                s2_composite(conn, bbox, b[when], f"{folder}/s2_{when}")
            vb, prof = s1_mean(conn, bbox, b["before"], f"{folder}/s1_before_VV_8bit.tif")
            va, _ = s1_mean(conn, bbox, b["after"], f"{folder}/s1_after_VV_8bit.tif")
            h, w = min(vb.shape[0], va.shape[0]), min(vb.shape[1], va.shape[1])
            p = dict(prof); p.update(height=h, width=w)
            save8(f"{folder}/s1_change_rgb.tif", np.stack([vb[:h, :w], va[:h, :w], va[:h, :w]]), p)
            print(f"  {bid}: done ({b['event']})")
        except Exception as e:
            print(f"  {bid}: FAILED {type(e).__name__}: {str(e)[:200]}")
    print("done")
