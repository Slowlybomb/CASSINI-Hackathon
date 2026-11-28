"""Step 7: collect a full training-data pack per case study into training_data/<case>/.

  python 07_collect_training_data.py            (does kakhovka and valencia)
  python 07_collect_training_data.py kakhovka

For each case:
  sentinel1/  before + after radar, VV and VH bands (dB, float32 GeoTIFF) for our own model,
              plus 8-bit greyscale + red change composite for FlyPix
  sentinel2/  6-band raw reflectance (B02 B03 B04 B08 B11 B12) for our own model,
              plus 8-bit true colour, false colour (SWIR/NIR/red: water = dark blue/black) and NDWI water index
  dem/        Copernicus DEM 30 m (terrain height, for flood-depth / where water flows)
  osm/        roads (GeoPackage) + hospitals/clinics/shelters
  labels/     (kakhovka) official UNOSAT flood/water/damage layers clipped to the box,
              and flood_mask.tif aligned to the radar grid: 0 dry, 1 flooded, 2 normal river/lakes
"""
import os, sys, glob, json
import numpy as np, rasterio, openeo, geopandas as gpd, osmnx as ox
from rasterio import features
from PIL import Image
from common import CASES, show_login

S2_DATES = {
    "kakhovka": {"before": "2023-06-03", "during": "2023-06-08", "after": "2023-06-18"},
    "valencia": {"before": "2024-10-21", "after": "2024-11-10", "after2": "2024-11-15"},
}
UNOSAT_DIR = "training_data/kakhovka/labels_unosat_raw/FL20230606UKR_SHP"
UNOSAT_LAYERS = {   # file stem -> name in labels.gpkg
    "ST3_20230606_20230607_20230609_ST2_20230608_ICEYE_20230607_FloodExtent_KhersonskaOblast": "flood_cumulative_6to9jun",
    "ST2_20230608_FloodExtent_KhersonskarOblast_UKR": "flood_s2_8jun",
    "ICEYE_20230607_FloodExtent_KhersonskaOblast_UKR": "flood_iceye_7jun",
    "ST1_20230621_FloodExtent_KhersonskarOblast_UKR": "flood_s1_21jun",
    "ST2_20230603_20230605_WaterExtent_KhersonskaOblast_UKR": "normal_water_before",
    "SkySat_20230606_AffectedRoad_NK_Dam": "affected_roads",
    "WV3_20230607_DamageStructure_Kherson": "damaged_structures_kherson_7jun",
    "WV3_20230617_DamageStructure_Kherson": "damaged_structures_kherson_17jun",
    "WV3_20230607_DamageStructure_OleshkyCity_Boundary": "damaged_structures_oleshky_7jun",
    "WV3_20230617_DamageStructure_Oleshky": "damaged_structures_oleshky_17jun",
    "WV3_20230608_DamageStructure_HolaPrystan": "damaged_structures_holaprystan_8jun",
    "WV3_20230617_DamageStructure_HolaPrystan": "damaged_structures_holaprystan_17jun",
}

def nextday(d):
    return str(np.datetime64(d) + np.timedelta64(1, "D"))

def save8(path_tif, arr, profile):
    """arr: (bands, h, w) uint8. Writes GeoTIFF + PNG preview."""
    p = dict(profile); p.update(dtype="uint8", count=arr.shape[0], nodata=None, compress="deflate")
    if arr.shape[0] == 3: p["photometric"] = "RGB"
    with rasterio.open(path_tif, "w", **p) as dst: dst.write(arr)
    img = arr[0] if arr.shape[0] == 1 else np.moveaxis(arr, 0, -1)
    Image.fromarray(img).save(path_tif.replace(".tif", ".png"))

def stretch(a, lo, hi):
    return (np.nan_to_num(np.clip((a - lo) / (hi - lo), 0, 1)) * 255).astype("uint8")

def sentinel1(conn, case, cfg, out):
    os.makedirs(out, exist_ok=True)
    dbs = {}
    for when in ["before", "after"]:
        raw = f"{out}/s1_{when}_raw.tif"
        cube = (conn.load_collection("SENTINEL1_GRD", spatial_extent=cfg["bbox"], temporal_extent=cfg[when], bands=["VV", "VH"])
                .sar_backscatter(coefficient="sigma0-ellipsoid").reduce_dimension(dimension="t", reducer="mean"))
        cube.download(raw)
        with rasterio.open(raw) as src:
            a = src.read().astype("float32"); prof = src.profile
        a = np.where(a > 0, 10 * np.log10(np.where(a > 0, a, 1)), np.nan)
        p = dict(prof); p.update(dtype="float32", count=2, nodata=np.nan, compress="deflate")
        with rasterio.open(f"{out}/s1_{when}_VV_VH_dB.tif", "w", **p) as dst:
            dst.write(a); dst.set_band_description(1, "VV dB"); dst.set_band_description(2, "VH dB")
        os.remove(raw)
        dbs[when] = (a, prof)
        save8(f"{out}/s1_{when}_VV_8bit.tif", stretch(a[0], -25, 0)[None], prof)
        print(f"  [{case}] S1 {when} {cfg[when]}")
    (b, prof), (a, _) = dbs["before"], dbs["after"]
    h, w = min(b.shape[1], a.shape[1]), min(b.shape[2], a.shape[2])
    rgb = np.stack([stretch(b[0, :h, :w], -25, 0), stretch(a[0, :h, :w], -25, 0), stretch(a[0, :h, :w], -25, 0)])
    p = dict(prof); p.update(height=h, width=w)
    save8(f"{out}/s1_change_rgb_red_is_new_water.tif", rgb, p)
    return f"{out}/s1_after_VV_VH_dB.tif"

def sentinel2(conn, case, cfg, out):
    os.makedirs(out, exist_ok=True)
    for label, day in S2_DATES[case].items():
        raw = f"{out}/s2_{day}_raw.tif"
        cube = conn.load_collection("SENTINEL2_L2A", spatial_extent=cfg["bbox"], temporal_extent=[day, nextday(day)],
                                    bands=["B02", "B03", "B04", "B08", "B11", "B12"], max_cloud_cover=100)
        cube = cube.resample_cube_spatial(cube.filter_bands(["B04"])).reduce_dimension(dimension="t", reducer="max")
        cube.download(raw)
        with rasterio.open(raw) as src:
            r = src.read().astype("float32") / 10000.0; prof = src.profile
        p = dict(prof); p.update(dtype="float32", count=6, nodata=0, compress="deflate")
        stem = f"{out}/s2_{label}_{day}"
        with rasterio.open(f"{stem}_6band_reflectance.tif", "w", **p) as dst:
            dst.write(r)
            for i, n in enumerate(["B02 blue", "B03 green", "B04 red", "B08 NIR", "B11 SWIR1", "B12 SWIR2"], 1):
                dst.set_band_description(i, n)
        os.remove(raw)
        B, G, R, N, S1_, S2_ = r
        save8(f"{stem}_truecolor.tif", (np.clip(np.stack([R, G, B]) / 0.25, 0, 1) ** (1 / 1.4) * 255).astype("uint8"), prof)
        save8(f"{stem}_falsecolor_swir_nir_red.tif", (np.clip(np.stack([S2_, N, R]) / 0.4, 0, 1) ** (1 / 1.3) * 255).astype("uint8"), prof)
        with np.errstate(divide="ignore", invalid="ignore"):
            ndwi = (G - N) / (G + N)          # > 0 roughly = open water
        save8(f"{stem}_ndwi_water_index.tif", stretch(ndwi, -0.6, 0.6)[None], prof)
        print(f"  [{case}] S2 {label} {day}")

def dem(conn, case, cfg, out):
    os.makedirs(out, exist_ok=True)
    conn.load_collection("COPERNICUS_30", spatial_extent=cfg["bbox"]).reduce_dimension(dimension="t", reducer="max") \
        .download(f"{out}/copernicus_dem_30m.tif")
    print(f"  [{case}] DEM")

def osm(case, cfg, out):
    os.makedirs(out, exist_ok=True)
    b = cfg["bbox"]; bbox = (b["west"], b["south"], b["east"], b["north"])
    G = ox.graph_from_bbox(bbox, network_type="drive")
    ox.save_graphml(G, f"{out}/roads_drive.graphml")
    nodes, edges = ox.graph_to_gdfs(G)
    edges[["name", "highway", "length", "geometry"]].astype({"name": str, "highway": str}).to_file(f"{out}/roads.gpkg", layer="roads")
    pl = ox.features_from_bbox(bbox, tags={"amenity": ["hospital", "clinic"], "emergency": "assembly_point", "social_facility": "shelter"})
    cols = [c for c in ["name", "name:en", "amenity", "emergency", "social_facility", "geometry"] if c in pl.columns]
    pl = pl[cols].reset_index(); pl["geometry"] = pl.geometry.representative_point()
    pl.astype({c: str for c in cols if c != "geometry"} | {"element": str, "id": str}).to_file(f"{out}/safe_places.gpkg", layer="safe_places")
    print(f"  [{case}] OSM {len(edges)} road segments, {len(pl)} safe places")

def labels_kakhovka(cfg, grid_tif, out):
    os.makedirs(out, exist_ok=True)
    b = cfg["bbox"]; box = (b["west"], b["south"], b["east"], b["north"])
    gpkg = f"{out}/unosat_labels.gpkg"
    layers = {}
    for stem, name in UNOSAT_LAYERS.items():
        f = glob.glob(f"{UNOSAT_DIR}/{stem}.shp")
        if not f: continue
        g = gpd.read_file(f[0]).to_crs(4326).clip(box)
        if len(g) == 0: continue
        g.to_file(gpkg, layer=name); layers[name] = g
        print(f"  [kakhovka] label layer {name}: {len(g)} features")
    with rasterio.open(grid_tif) as src:
        shape, transform, crs, prof = (src.height, src.width), src.transform, src.crs, src.profile
    mask = np.zeros(shape, "uint8")
    for name, val in [("flood_cumulative_6to9jun", 1), ("normal_water_before", 2)]:
        if name in layers:
            geoms = [g for g in layers[name].to_crs(crs).geometry if g is not None and not g.is_empty]
            features.rasterize(geoms, out_shape=shape, transform=transform, fill=0, default_value=val, out=mask)
    p = dict(prof); p.update(dtype="uint8", count=1, nodata=None, compress="deflate")
    with rasterio.open(f"{out}/flood_mask_0dry_1flood_2water.tif", "w", **p) as dst: dst.write(mask, 1)
    colours = np.array([[40, 40, 40], [230, 40, 40], [40, 90, 230]], "uint8")
    Image.fromarray(colours[mask]).save(f"{out}/flood_mask_preview.png")
    print(f"  [kakhovka] flood mask: {100*np.mean(mask==1):.1f}% flooded, {100*np.mean(mask==2):.1f}% normal water")

if __name__ == "__main__":
    cases = sys.argv[1:] or ["kakhovka", "valencia"]
    conn = openeo.connect("openeo.dataspace.copernicus.eu").authenticate_oidc(display=show_login)
    for case in cases:
        cfg, root = CASES[case], f"training_data/{case}"
        print(f"== {case}")
        grid = f"{root}/sentinel1/s1_after_VV_VH_dB.tif"
        if not os.path.exists(grid): grid = sentinel1(conn, case, cfg, f"{root}/sentinel1")
        if not glob.glob(f"{root}/sentinel2/*_truecolor.tif"): sentinel2(conn, case, cfg, f"{root}/sentinel2")
        if not os.path.exists(f"{root}/dem/copernicus_dem_30m.tif"): dem(conn, case, cfg, f"{root}/dem")
        if not os.path.exists(f"{root}/osm/safe_places.gpkg"):
            for url in ["https://overpass-api.de/api", "https://overpass.kumi.systems/api", "https://overpass.private.coffee/api"]:
                try:
                    ox.settings.overpass_url = url; osm(case, cfg, f"{root}/osm"); break
                except Exception as e:
                    print(f"  [{case}] OSM via {url} failed: {type(e).__name__}, trying next server")
        if case == "kakhovka":
            labels_kakhovka(cfg, grid, f"{root}/labels")
        json.dump({"bbox": cfg["bbox"], "s1_before": cfg["before"], "s1_after": cfg["after"], "s2_dates": S2_DATES[case]},
                  open(f"{root}/case_info.json", "w"), indent=2)
    print("done")
