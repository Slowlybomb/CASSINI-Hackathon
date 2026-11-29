"""SAOL flood + wildfire AI (NASA/IBM Prithvi-EO-1.0-100M foundation model), plain PyTorch, ready to call from an app.

  FLOOD  - which land is newly under water: compares a Sentinel-2 image BEFORE and AFTER the event
  FIRE   - which land has burnt: one Sentinel-2 image AFTER the fire

Python:
    from saol_prithvi import FloodModel, BurnModel
    flood = FloodModel()                                    # downloads weights once (390 MB) into ml/prithvi/weights/
    result = flood.predict("before_6band.tif", "after_6band.tif")
    result.save("out/myarea_flood")                         # -> .tif (0/1 mask), .geojson (EPSG:4326 polygons), .png preview
    print(result.area_km2, result.geojson["features"][:1])

    fire = BurnModel()
    fire.predict("after_fire_6band.tif").save("out/myarea_burn")

Command line:
    python ml/prithvi/saol_prithvi.py flood before_6band.tif after_6band.tif out/myarea
    python ml/prithvi/saol_prithvi.py burn  after_6band.tif out/myarea

Input GeoTIFFs: 6 Sentinel-2 L2A bands in this order: B02 blue, B03 green, B04 red, B08 (or B8A) NIR, B11 SWIR1, B12 SWIR2;
reflectance 0-1 or 0-10000 (both accepted); any CRS; 10 m recommended. The AFTER image is aligned to the BEFORE image automatically.
Weights: Prithvi-EO-1.0-100M-sen1floods11 and -burn-scar by NASA & IBM (Apache-2.0), downloaded from Hugging Face.
"""
import os, sys, json, urllib.request
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F, rasterio
from rasterio import features
from rasterio.warp import reproject, Resampling, transform_geom
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
WEIGHTS = os.environ.get("SAOL_PRITHVI_WEIGHTS", os.path.join(HERE, "weights"))
HF = "https://huggingface.co/ibm-nasa-geospatial/{repo}/resolve/main/{file}"
# SAOL's fine-tuned flood weights (Prithvi flood model trained further on our flood events): GitHub release of this repo
FINETUNED_URL = "https://github.com/Slowlybomb/CASSINI-Hackathon/releases/download/prithvi-models-v1/prithvi_flood_finetuned.pt"
MODELS = {
    "flood": dict(repo="Prithvi-EO-1.0-100M-sen1floods11", file="sen1floods11_Prithvi_100M.pth", res=None,
                  mean=[0.14245495, 0.13921481, 0.12434631, 0.31420089, 0.20743526, 0.12046503],
                  std=[0.04036231, 0.04186983, 0.05267646, 0.0822221, 0.06834774, 0.05294205]),
    "burn": dict(repo="Prithvi-EO-1.0-100M-burn-scar", file="burn_scars_Prithvi_100M.pth", res=30.0,      # trained on 30 m HLS
                 mean=[0.033349706741586264, 0.05701185520536176, 0.05889748132001316, 0.2323245113436119, 0.1972854853760658, 0.11944914225186566],
                 std=[0.02269135568823774, 0.026807560223070237, 0.04004109844362779, 0.07791732423672691, 0.08708738838140137, 0.07241979477437814]),
}

# ------------------------------------------------------------------ network (ViT-B encoder -> 2 up-sampling blocks -> FCN head)
class _Block(nn.Module):
    def __init__(s, d=768, h=12):
        super().__init__(); s.h = h
        s.norm1 = nn.LayerNorm(d, eps=1e-6); s.attn = nn.Module(); s.attn.qkv = nn.Linear(d, 3 * d); s.attn.proj = nn.Linear(d, d)
        s.norm2 = nn.LayerNorm(d, eps=1e-6); s.mlp = nn.Module(); s.mlp.fc1 = nn.Linear(d, 4 * d); s.mlp.fc2 = nn.Linear(4 * d, d)
    def forward(s, x):
        B, N, D = x.shape; q, k, v = s.attn.qkv(s.norm1(x)).reshape(B, N, 3, s.h, D // s.h).permute(2, 0, 3, 1, 4)
        x = x + s.attn.proj(F.scaled_dot_product_attention(q, k, v).transpose(1, 2).reshape(B, N, D))
        return x + s.mlp.fc2(F.gelu(s.mlp.fc1(s.norm2(x))))

class _LN2d(nn.Module):
    def __init__(s, d): super().__init__(); s.ln = nn.LayerNorm(d, eps=1e-6)
    def forward(s, x): return s.ln(x.permute(0, 2, 3, 1)).permute(0, 3, 1, 2)

class PrithviSeg(nn.Module):
    """Prithvi-EO-1.0-100M segmentation network, same layout and weight names as the NASA/IBM fine-tuned checkpoints."""
    def __init__(s, d=768):
        super().__init__()
        s.backbone = nn.Module(); b = s.backbone
        b.cls_token = nn.Parameter(torch.zeros(1, 1, d)); b.pos_embed = nn.Parameter(torch.zeros(1, 197, d))
        b.patch_embed = nn.Module(); b.patch_embed.proj = nn.Conv3d(6, d, (1, 16, 16), (1, 16, 16))
        b.blocks = nn.ModuleList([_Block(d) for _ in range(12)]); b.norm = nn.LayerNorm(d, eps=1e-6)
        up = lambda: nn.Sequential(nn.ConvTranspose2d(d, d, 2, 2), _LN2d(d), nn.GELU(), nn.ConvTranspose2d(d, d, 2, 2))
        s.neck = nn.Module(); s.neck.fpn1, s.neck.fpn2 = up(), up()
        s.decode_head = nn.Module(); h = s.decode_head
        h.convs = nn.ModuleList([nn.Module()]); h.convs[0].conv = nn.Conv2d(d, 256, 3, padding=1, bias=False); h.convs[0].bn = nn.BatchNorm2d(256)
        h.conv_seg = nn.Conv2d(256, 2, 1)
    def forward(s, x):                                            # (B, 6, 224, 224) normalised -> (B, 2, 224, 224) scores
        b = s.backbone; t = b.patch_embed.proj(x[:, :, None]).flatten(2).transpose(1, 2) + b.pos_embed[:, 1:]
        t = torch.cat([(b.cls_token + b.pos_embed[:, :1]).expand(len(t), -1, -1), t], 1)
        for blk in b.blocks: t = blk(t)
        t = b.norm(t)[:, 1:]; B, N, D = t.shape; g = int(N ** .5)
        f = s.neck.fpn2(s.neck.fpn1(t.transpose(1, 2).reshape(B, D, g, g)))
        h = s.decode_head; return h.conv_seg(F.relu(h.convs[0].bn(h.convs[0].conv(f))))

def _weights_file(kind, finetuned=False):
    m = MODELS[kind]
    if finetuned: path, url, size = os.path.join(WEIGHTS, "prithvi_flood_finetuned.pt"), FINETUNED_URL, "390 MB"
    else: path, url, size = os.path.join(WEIGHTS, m["file"]), HF.format(**m), "1.2 GB"
    if not os.path.exists(path):
        os.makedirs(WEIGHTS, exist_ok=True)
        print(f"downloading {os.path.basename(path)} ({size}, once) from {url}", flush=True)
        urllib.request.urlretrieve(url, path + ".part"); os.replace(path + ".part", path)
    return path

def _load_state(path):
    """weights-only loading (no code from the file is executed); the NASA/IBM files contain numpy scalars in their metadata"""
    from numpy._core.multiarray import scalar
    torch.serialization.add_safe_globals([(scalar, "numpy.core.multiarray.scalar"), np.dtype, np.dtypes.Float64DType, np.dtypes.Int64DType, np.dtypes.Float32DType])
    sd = torch.load(path, map_location="cpu", weights_only=True)
    sd = sd.get("state_dict", sd)
    return {k: v for k, v in sd.items() if not k.startswith("auxiliary_head")}

# ------------------------------------------------------------------ image I/O
def read6(path, ref=None, res=None):
    """6-band GeoTIFF -> (6,H,W) reflectance 0-1 on the grid `ref` (or the file's own grid, optionally resampled to `res` metres)"""
    with rasterio.open(path) as s:
        if s.count < 6 or s.crs is None: raise ValueError(f"{path}: expected a georeferenced 6-band Sentinel-2 image (B02,B03,B04,B08,B11,B12)")
        if ref is None:
            f = max(1, int(round(res / abs(s.transform.a)))) if res else 1; h, w = s.height // f, s.width // f
            ref = (s.transform * s.transform.scale(s.width / w, s.height / h), s.crs, h, w)
        tr, crs, h, w = ref; a = np.zeros((6, h, w), np.float32)
        for i in range(6):
            reproject(s.read(i + 1).astype(np.float32), a[i], src_transform=s.transform, src_crs=s.crs, src_nodata=0,
                      dst_transform=tr, dst_crs=crs, dst_nodata=0, resampling=Resampling.average)
    a = np.nan_to_num(a)
    if a.max() > 2: a = a / 10000.0
    return a, ref

def _falsecolor(r):
    return (np.clip(np.stack([r[5], r[3], r[2]], -1) / 0.4, 0, 1) ** (1 / 1.3) * 255).astype(np.uint8)

class Result:
    """mask (H,W bool) + georeferencing; .save(prefix) writes prefix.tif, prefix.geojson, prefix.png"""
    def __init__(s, mask, ref, image, kind):
        s.mask, s.transform, s.crs, s.kind, s._img = mask, ref[0], ref[1], kind, image
        s.pixel_m2 = abs(s.transform.a * s.transform.e); s.area_km2 = float(mask.sum() * s.pixel_m2 / 1e6)
    @property
    def geojson(s):
        label = "flooded_land" if s.kind == "flood" else "burnt_area"
        return {"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": {"class": label}, "geometry": transform_geom(s.crs, "EPSG:4326", g)}
            for g, v in features.shapes(s.mask.astype("uint8"), mask=s.mask, transform=s.transform)]}
    def save(s, prefix):
        os.makedirs(os.path.dirname(os.path.abspath(prefix)), exist_ok=True); h, w = s.mask.shape
        with rasterio.open(f"{prefix}.tif", "w", driver="GTiff", height=h, width=w, count=1, dtype="uint8", crs=s.crs, transform=s.transform, compress="deflate") as f:
            f.write(s.mask.astype("uint8"), 1)
        json.dump(s.geojson, open(f"{prefix}.geojson", "w"))
        from PIL import Image
        ov = _falsecolor(s._img); ov[s.mask] = (230, 30, 30); Image.fromarray(ov).save(f"{prefix}.png")
        return prefix

class _Prithvi:
    kind = None
    def __init__(self, weights=None, device=None, finetuned=False):
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu"); m = MODELS[self.kind]
        self.mean, self.std = torch.tensor(m["mean"])[:, None, None], torch.tensor(m["std"])[:, None, None]
        self.net = PrithviSeg(); missing, _ = self.net.load_state_dict(_load_state(weights or _weights_file(self.kind, finetuned)), strict=False)
        if missing: raise RuntimeError(f"weights file does not match the network: {missing[:3]}")
        self.net.eval().to(self.device)
    @torch.no_grad()
    def probability(self, r, T=224, stride=112, batch=8):
        """(6,H,W) reflectance -> (H,W) probability of the positive class (water / burnt), sliding 224 px windows"""
        x = (torch.from_numpy(r).float() - self.mean) / self.std; x[:, torch.from_numpy(r.sum(0) <= 0)] = 0
        C, H, W = x.shape; Hp, Wp = max(H, T), max(W, T); xp = torch.zeros(C, Hp, Wp); xp[:, :H, :W] = x
        acc, cnt = torch.zeros(Hp, Wp), torch.zeros(Hp, Wp)
        wins = [(y, x0) for y in list(range(0, Hp - T, stride)) + [Hp - T] for x0 in list(range(0, Wp - T, stride)) + [Wp - T]]
        for i in range(0, len(wins), batch):
            xb = torch.stack([xp[:, y:y+T, x0:x0+T] for y, x0 in wins[i:i+batch]]).to(self.device)
            with torch.autocast(self.device, enabled=self.device == "cuda"): p = self.net(xb).float().softmax(1)[:, 1].cpu()
            for (y, x0), pp in zip(wins[i:i+batch], p): acc[y:y+T, x0:x0+T] += pp; cnt[y:y+T, x0:x0+T] += 1
        return (acc / cnt.clamp(min=1))[:H, :W].numpy()

class FloodModel(_Prithvi):
    """Flood = water in AFTER and not water in BEFORE, then false-alarm filters (see clean()).
    Uses SAOL's fine-tuned weights by default (best: F1 0.69 on the unseen Italy flood); FloodModel(finetuned=False) = original NASA/IBM (0.67)."""
    kind = "flood"
    def __init__(self, weights=None, device=None, finetuned=True): super().__init__(weights, device, finetuned)
    def predict(self, before, after, filters=True, min_area_ha=0.5):
        b, ref = read6(before); a, _ = read6(after, ref); valid = (a.sum(0) > 0) & (b.sum(0) > 0)
        if not valid.any(): raise ValueError("the before and after images do not overlap")
        flood = (self.probability(a) > .5) & ~(self.probability(b) > .5) & valid
        if filters: flood = clean(flood, a, b, valid, abs(ref[0].a * ref[0].e), min_area_ha)
        return Result(flood, ref, a, "flood")

class BurnModel(_Prithvi):
    """Burnt area in ONE after-fire image (resampled to 30 m, the resolution the model was trained on)."""
    kind = "burn"
    def predict(self, after):
        a, ref = read6(after, res=MODELS["burn"]["res"]); valid = a.sum(0) > 0
        return Result((self.probability(a) > .5) & valid, ref, a, "burn")

def clean(flood, a, b, valid, px_m2, min_area_ha=0.5, edge_px=4):
    """drop detections that are unlikely to be real floodwater: must look like water (MNDWI > -0.1) and newly so (rise > 0.15),
    not on no-data edges, no single-pixel speckle, patches of at least min_area_ha"""
    with np.errstate(all="ignore"):
        ma, mb = np.nan_to_num((a[1] - a[4]) / (a[1] + a[4])), np.nan_to_num((b[1] - b[4]) / (b[1] + b[4]))
    flood = flood & (ma > -0.1) & ((ma - mb) > 0.15) & ~ndimage.binary_dilation(~valid, iterations=edge_px)
    flood = ndimage.binary_opening(flood, iterations=1); lab, n = ndimage.label(flood)
    if n:
        sizes = ndimage.sum(flood, lab, range(1, n + 1)); flood = np.isin(lab, np.flatnonzero(sizes * px_m2 >= min_area_ha * 1e4) + 1)
    return flood

if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="SAOL Prithvi flood / wildfire mapping")
    ap.add_argument("kind", choices=["flood", "burn"]); ap.add_argument("images", nargs="+", help="flood: before.tif after.tif OUT   |   burn: after.tif OUT")
    ap.add_argument("--weights", help="use another weights file (e.g. SAOL's fine-tuned flood weights)"); ap.add_argument("--cpu", action="store_true")
    ap.add_argument("--original", action="store_true", help="flood: use the original NASA/IBM weights instead of SAOL's fine-tuned ones")
    a = ap.parse_args(); dev = "cpu" if a.cpu else None
    if a.kind == "flood":
        if len(a.images) != 3: ap.error("flood needs: before.tif after.tif OUT")
        r = FloodModel(a.weights, dev, finetuned=not a.original).predict(a.images[0], a.images[1]); out = a.images[2]
    else:
        if len(a.images) != 2: ap.error("burn needs: after.tif OUT")
        r = BurnModel(a.weights, dev).predict(a.images[0]); out = a.images[1]
    r.save(out); print(f"{'flooded land' if a.kind == 'flood' else 'burnt area'}: {r.area_km2:.2f} km2 -> {out}.tif / .geojson / .png")
