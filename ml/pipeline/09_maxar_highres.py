"""Step 9: sharp (~0.5 m) before/after images from Maxar Open Data (free, CC BY-NC 4.0, credit "Maxar Open Data").
Reads only the small area we need straight from Maxar's cloud files (no full downloads).

  python 09_maxar_highres.py list  <event> <lon> <lat>         list acquisitions covering a point
  python 09_maxar_highres.py crop  <event> <name> <lon> <lat> <half_km> <acq_id> [<acq_id> ...]

Output: training_data/highres/<name>/<date>_<acq_id>.tif (+ .jpg preview)
"""
import sys, os, json, requests
from urllib.parse import urljoin
import rasterio
from rasterio.merge import merge
from rasterio.warp import transform_bounds
from shapely.geometry import shape, box
from PIL import Image

S = requests.Session()
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("AWS_NO_SIGN_REQUEST", "YES")

def items(event, aoi):
    cu = f"https://maxar-opendata.s3.amazonaws.com/events/{event}/collection.json"
    c = S.get(cu).json()
    for l in c["links"]:
        if l["rel"] != "child": continue
        au = urljoin(cu, l["href"]); a = S.get(au).json()
        for li in a["links"]:
            if li["rel"] != "item": continue
            it = S.get(urljoin(au, li["href"])).json()
            if shape(it["geometry"]).intersects(aoi):
                it["_url"] = urljoin(au, li["href"]); yield it

def aoi_box(lon, lat, half_km):
    dlat = half_km / 111.0; dlon = half_km / (111.0 * 0.77)
    return box(lon - dlon, lat - dlat, lon + dlon, lat + dlat)

if __name__ == "__main__":
    mode, event = sys.argv[1], sys.argv[2]
    if mode == "list":
        lon, lat = float(sys.argv[3]), float(sys.argv[4])
        acq = {}
        for it in items(event, aoi_box(lon, lat, 0.5)):
            p = it["properties"]; k = it["id"].split("/")[-1]
            acq.setdefault(k, [p["datetime"][:10], p.get("gsd"), p.get("eo:cloud_cover"), p.get("view:off_nadir"), 0])[4] += 1
        for k, v in sorted(acq.items(), key=lambda x: x[1][0]):
            print(f"{v[0]}  {k}  gsd={v[1]}  cloud={v[2]}  off_nadir={v[3]}  tiles={v[4]}")
    else:
        name, lon, lat, half = sys.argv[3], float(sys.argv[4]), float(sys.argv[5]), float(sys.argv[6])
        wanted = set(sys.argv[7:]); aoi = aoi_box(lon, lat, half)
        out = f"training_data/highres/{name}"; os.makedirs(out, exist_ok=True)
        by_acq = {}
        for it in items(event, aoi):
            k = it["id"].split("/")[-1]
            if k in wanted: by_acq.setdefault(k, []).append(it)
        for k, its in by_acq.items():
            date = its[0]["properties"]["datetime"][:10]
            srcs = [rasterio.open("/vsicurl/" + urljoin(it["_url"], it["assets"]["visual"]["href"])) for it in its]
            b = transform_bounds("EPSG:4326", srcs[0].crs, *aoi.bounds)
            res = 0.5   # metres; Maxar 'visual' files are 0.3 m pansharpened, native sensor ~0.47-0.8 m
            if len(srcs) == 1:
                from rasterio.windows import from_bounds
                from rasterio.transform import from_origin
                src = srcs[0]; win = from_bounds(*b, transform=src.transform)
                w, h = int((b[2] - b[0]) / res), int((b[3] - b[1]) / res)
                mosaic = src.read([1, 2, 3], window=win, out_shape=(3, h, w), boundless=True, fill_value=0)
                tr = from_origin(b[0], b[3], res, res)
            else:
                mosaic, tr = merge(srcs, bounds=b, res=res)
            prof = srcs[0].profile; prof.update(driver="GTiff", height=mosaic.shape[1], width=mosaic.shape[2], transform=tr,
                                                count=3, compress="jpeg", photometric="YCbCr", tiled=True, blockxsize=512, blockysize=512)
            path = f"{out}/{date}_{k}.tif"
            with rasterio.open(path, "w", **prof) as dst: dst.write(mosaic[:3])
            im = Image.fromarray(mosaic[:3].transpose(1, 2, 0)); im.thumbnail((1600, 1600)); im.save(path.replace(".tif", "_preview.jpg"), quality=85)
            json.dump({"event": event, "acquisition": k, "date": date, "gsd_m": its[0]["properties"].get("gsd"),
                       "tiles": [it["_url"] for it in its], "licence": "CC BY-NC 4.0, credit: Maxar Open Data"},
                      open(path.replace(".tif", "_info.json"), "w"), indent=2)
            print(f"  {name}: {date} {k}  {mosaic.shape[2]}x{mosaic.shape[1]} px  -> {path}")
            for s in srcs: s.close()
