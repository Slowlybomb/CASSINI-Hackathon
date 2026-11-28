"""Build model inputs (3-band 8-bit GeoTIFFs) from raw Copernicus downloads.

  python make_inputs.py s1 before_VV_VH_dB.tif after_VV_VH_dB.tif out_s1_rgb.tif
      Sentinel-1 2-band (VV, VH) dB GeoTIFFs on the same grid -> RGB(VV before, VV after, VH after) for flood_s1
  python make_inputs.py s2 s2_6band.tif out_falsecolor.tif
      Sentinel-2 6-band (B02,B03,B04,B08,B11,B12) reflectance (0-1 float, or 0-10000 integers) -> false colour for flood_s2 / fire_s2
The download scripts in the project (07_collect_training_data.py, 10_collect_ems_events.py) produce exactly these files.
"""
import sys, numpy as np, rasterio

def db8(a, lo, hi):
    return (np.nan_to_num(np.clip((a - lo) / (hi - lo), 0, 1)) * 255).astype("uint8")

def write(path, arr, prof):
    p = dict(prof); p.update(count=3, dtype="uint8", nodata=None, compress="deflate", photometric="RGB")
    with rasterio.open(path, "w", **p) as d: d.write(arr)

if __name__ == "__main__":
    if sys.argv[1] == "s1":
        b, a = rasterio.open(sys.argv[2]), rasterio.open(sys.argv[3]); B, A = b.read(), a.read()
        h, w = min(B.shape[1], A.shape[1]), min(B.shape[2], A.shape[2]); p = b.profile; p.update(height=h, width=w)
        write(sys.argv[4], np.stack([db8(B[0, :h, :w], -25, 0), db8(A[0, :h, :w], -25, 0), db8(A[1, :h, :w], -30, -5)]), p)
    elif sys.argv[1] == "s2":
        s = rasterio.open(sys.argv[2]); r = s.read().astype(np.float32)
        if r.max() > 2: r = r / 10000.0
        write(sys.argv[3], (np.clip(np.stack([r[5], r[3], r[2]]) / 0.4, 0, 1) ** (1 / 1.3) * 255).astype("uint8"), s.profile)
    print("wrote", sys.argv[-1])
