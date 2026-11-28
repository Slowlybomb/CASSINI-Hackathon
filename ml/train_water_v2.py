"""Water/flood model v2 - more floods + all 6 Sentinel-2 bands + water indices.

Input (8 channels): B02 blue, B03 green, B04 red, B08 NIR, B11 SWIR1, B12 SWIR2 (reflectance / 0.3), MNDWI, NDWI.
Train: Kakhovka 2023 (UNOSAT labels) + Slovenia 2023, Greece 2026 (Copernicus EMS flood maps)
Val:   Croatia 2024 (EMS)     -> used to pick the water threshold
Test:  Emilia-Romagna 2023 Bagnacavallo (EMS) - the SAME unseen flood as v1, so scores compare directly.
Score = flood F1: (water DURING and land BEFORE) vs the official flooded area, same as flood_test.py --demo.

  python ml/train_water_v2.py
Exports saol_models/models/water_s2_v2.onnx/.pt/.json
"""
import os, sys, glob, json, random, time
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F, rasterio, geopandas as gpd
from rasterio import features
from rasterio.warp import reproject, Resampling
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from train import UNet, DEV

ROOT = os.environ.get("SAOL_DATA", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # folder holding datasets/ and training_data/
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models"); TD = f"{ROOT}/training_data"
C, CROP, EPOCHS, STEPS = 8, 256, 40, 60
random.seed(0); np.random.seed(0); torch.manual_seed(0)

def features8(r):
    """r: (6,H,W) reflectance 0-1 (B02,B03,B04,B08,B11,B12) -> (8,H,W) float32, plus valid mask"""
    r = np.nan_to_num(r.astype(np.float32)); valid = r.sum(0) > 0
    G, N, S1 = r[1], r[3], r[4]
    with np.errstate(all="ignore"):
        mndwi = np.nan_to_num((G - S1) / (G + S1)); ndwi = np.nan_to_num((G - N) / (G + N))
    x = np.concatenate([np.clip(r / 0.3, 0, 2), mndwi[None], ndwi[None]]).astype(np.float32)
    x[:, ~valid] = 0
    return x, valid

def read6(path, ref=None):
    with rasterio.open(path) as s:
        if ref is None:
            a = s.read().astype(np.float32); prof = (s.transform, s.crs, s.height, s.width)
        else:
            tr, crs, h, w = ref; a = np.zeros((6, h, w), np.float32)
            for i in range(6):
                reproject(s.read(i + 1).astype(np.float32), a[i], src_transform=s.transform, src_crs=s.crs, dst_transform=tr, dst_crs=crs, resampling=Resampling.bilinear)
            prof = ref
    if np.nanmax(a) > 2: a = a / 10000.0
    return a, prof

def burn(gdf, prof):
    tr, crs, h, w = prof; g = gdf.to_crs(crs)
    geoms = [x for x in g.geometry if x is not None and not x.is_empty]
    return features.rasterize(geoms, out_shape=(h, w), transform=tr).astype(bool) if geoms else np.zeros((h, w), bool)

def scene(during, before, flood_gdf, normal_water_gdf=None):
    """returns list of (x, y) samples: DURING image labelled flood+normal water, BEFORE image labelled normal water.
    y: 0 land, 1 water, 255 ignore (clouds / no data)"""
    d, prof = read6(during); b, _ = read6(before, prof)
    xd, vd = features8(d); xb, vb = features8(b)
    fl = burn(flood_gdf, prof)
    if normal_water_gdf is not None: nw = burn(normal_water_gdf, prof)
    else: nw = vb & (xb[6] > 0.3)                   # permanent water = clearly water in the BEFORE image (MNDWI > 0.3)
    yd = (fl | nw).astype(np.uint8); yd[~vd] = 255
    yb = nw.astype(np.uint8); yb[~vb] = 255
    return [(xd, yd), (xb, yb)], (xd, vd, xb, vb, fl, prof)

def load_all():
    K = f"{TD}/kakhovka"; L = f"{K}/labels/unosat_labels.gpkg"
    train, val, test = [], [], None
    s, _ = scene(glob.glob(f"{K}/sentinel2/s2_during_*6band*.tif")[0], glob.glob(f"{K}/sentinel2/s2_before_*6band*.tif")[0],
                 gpd.read_file(L, layer="flood_cumulative_6to9jun"), gpd.read_file(L, layer="normal_water_before"))
    train += s
    for f in sorted(glob.glob(f"{TD}/floods_v2/*/info.json")):
        d = os.path.dirname(f); info = json.load(open(f))
        if not (os.path.exists(f"{d}/s2_during_6band.tif") and info.get("during_valid", 0) > 0.2): continue
        s, _ = scene(f"{d}/s2_during_6band.tif", f"{d}/s2_before_6band.tif", gpd.read_file(f"{d}/labels.gpkg", layer="flood"))
        (val if info["code"] == "EMSR768" else train).extend(s)
        print(f"  {'val ' if info['code']=='EMSR768' else 'train'} {os.path.basename(d)}  cloud-free {info['during_valid']:.0%}")
    e = glob.glob(f"{TD}/events/flood_EMSR659*/Bagnacavallo")[0]
    ev = gpd.read_file(f"{e}/labels.gpkg", layer="observedEventA"); ev = ev[ev["notation"].astype(str).str.contains("Flooded")]
    _, test = scene(f"{e}/sentinel2/s2_after_6band_uint16.tif", f"{e}/sentinel2/s2_before_6band_uint16.tif", ev)
    return train, val, test

def model8():
    m = UNet(2); w = m.l0[0].weight.data                        # pretrained RGB conv -> 8 channels
    conv = nn.Conv2d(C, 64, 7, 2, 3, bias=False); conv.weight.data = w.mean(1, keepdim=True).repeat(1, C, 1, 1) * 3 / C
    conv.weight.data[:, [2, 1, 0]] = w * 0.6                    # keep RGB knowledge on the R,G,B bands
    m.l0[0] = conv; return m

def batch(samples, n):
    xs, ys = [], []
    while len(xs) < n:
        x, y = random.choice(samples); H, W = y.shape
        if H < CROP or W < CROP: continue
        r, c = random.randint(0, H - CROP), random.randint(0, W - CROP); yy = y[r:r+CROP, c:c+CROP]
        if (yy == 255).mean() > 0.5: continue
        if (yy == 1).mean() < 0.01 and random.random() < 0.6: continue    # prefer crops with water
        xx = x[:, r:r+CROP, c:c+CROP]; k = random.randint(0, 3)
        xx, yy = np.rot90(xx, k, (1, 2)), np.rot90(yy, k)
        if random.random() < .5: xx, yy = xx[:, :, ::-1], yy[:, ::-1]
        xx = xx * random.uniform(.85, 1.15) + np.random.normal(0, .02, xx.shape)    # synthetic radiometric variants
        xs.append(np.ascontiguousarray(xx, np.float32)); ys.append(np.ascontiguousarray(yy, np.int64))
    return torch.from_numpy(np.stack(xs)).to(DEV), torch.from_numpy(np.stack(ys)).to(DEV)

@torch.no_grad()
def prob_map(model, x, tile=512, ov=64, tta=True):
    model.eval(); H, W = x.shape[1:]; acc = np.zeros((H, W), np.float32); cnt = np.zeros((H, W), np.float32)
    for y0 in range(0, max(H - ov, 1), tile - ov):
        for x0 in range(0, max(W - ov, 1), tile - ov):
            y0, x0 = min(y0, max(H - tile, 0)), min(x0, max(W - tile, 0)); p = x[:, y0:y0+tile, x0:x0+tile]
            ph, pw = p.shape[1:]; pad = np.zeros((C, -(-ph // 32) * 32, -(-pw // 32) * 32), np.float32); pad[:, :ph, :pw] = p
            t = torch.from_numpy(pad)[None].to(DEV); outs = []
            for f in ([[]] + ([[3], [2], [2, 3]] if tta else [])):          # test-time averaging over flips
                o = model(t.flip(f) if f else t).softmax(1)[:, 1]
                outs.append(o.flip([d - 1 for d in f]) if f else o)
            pr = torch.stack(outs).mean(0)[0, :ph, :pw].cpu().numpy()
            acc[y0:y0+ph, x0:x0+pw] += pr; cnt[y0:y0+ph, x0:x0+pw] += 1
    return acc / np.maximum(cnt, 1)

def f1(pred, truth, valid):
    tp = (pred & truth & valid).sum(); fp = (pred & ~truth & valid).sum(); fn = (~pred & truth & valid).sum()
    p, r = tp / max(tp + fp, 1), tp / max(tp + fn, 1); return 2 * p * r / max(p + r, 1e-9), p, r

if __name__ == "__main__":
    t0 = time.time(); print("loading scenes ...", flush=True)
    train, val, test = load_all()
    print(f"train scenes {len(train)}  val scenes {len(val)}", flush=True)
    model = model8().to(DEV)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-4, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=1e-3, total_steps=EPOCHS * STEPS)
    scaler = torch.amp.GradScaler(enabled=DEV == "cuda"); best, best_state = -1, None
    for ep in range(EPOCHS):
        model.train(); tot = 0
        for _ in range(STEPS):
            x, y = batch(train, 8)
            with torch.autocast(DEV, enabled=DEV == "cuda"):
                out = model(x); loss = F.cross_entropy(out, y, ignore_index=255)
                pr = out.float().softmax(1)[:, 1]; m = y != 255; yt = (y == 1).float()
                dice = 1 - (2 * (pr * yt * m).sum() + 1) / ((pr * m).sum() + (yt * m).sum() + 1); loss = loss + dice
            opt.zero_grad(); scaler.scale(loss).backward(); scaler.step(opt); scaler.update(); sched.step(); tot += loss.item()
        # validation: water F1 on the val scenes (DURING image)
        vs = []
        for x, y in val[::2]:
            p = prob_map(model, x, tta=False) > 0.5; vs.append(f1(p, y == 1, y != 255)[0])
        v = float(np.mean(vs)) if vs else -tot
        if v > best: best, best_state = v, {k: t.detach().cpu().clone() for k, t in model.state_dict().items()}
        print(f"  epoch {ep+1:2d}/{EPOCHS} loss {tot/STEPS:.3f}  val water F1 {v:.3f}", flush=True)
    model.load_state_dict(best_state)
    # pick threshold on validation
    thr_scores = {}
    for thr in (0.3, 0.4, 0.5, 0.6):
        thr_scores[thr] = np.mean([f1(prob_map(model, x) > thr, y == 1, y != 255)[0] for x, y in val[::2]]) if val else 0
    thr = max(thr_scores, key=thr_scores.get); print("  val F1 by threshold:", {k: round(float(v), 3) for k, v in thr_scores.items()}, "-> use", thr)
    # TEST: Emilia-Romagna flood change, same as v1
    xd, vd, xb, vb, fl, prof = test
    wd, wb = prob_map(model, xd) > thr, prob_map(model, xb) > thr
    flood = wd & ~wb; F1, P, R = f1(flood, fl, vd & vb)
    print(f"  TEST Emilia-Romagna 2023 flood: F1 {F1:.3f}  precision {P:.3f}  recall {R:.3f}   (v1 was F1 0.65)", flush=True)
    # export
    model = model.eval().cpu(); ex = torch.randn(1, C, CROP, CROP)
    torch.jit.trace(model, ex).save(f"{OUT}/water_s2_v2.pt")
    torch.onnx.export(model, ex, f"{OUT}/water_s2_v2.onnx", input_names=["image"], output_names=["scores"],
                      dynamic_axes={"image": {0: "batch", 2: "height", 3: "width"}, "scores": {0: "batch", 2: "height", 3: "width"}}, opset_version=17)
    json.dump({"task": "water_s2_v2", "type": "segmentation", "classes": ["land", "water"], "channels": 8,
               "input": "Sentinel-2 6-band reflectance GeoTIFF (B02,B03,B04,B08,B11,B12; 0-1 or 0-10000). The script builds 8 channels: bands/0.3 (clipped 0-2), MNDWI, NDWI",
               "water_threshold": thr, "tta": "average of 4 flips",
               "trained_on": "Kakhovka 2023 (UNOSAT), Slovenia 2023 + Greece 2026 (Copernicus EMS); val Croatia 2024",
               "test_flood_change_emilia_romagna_2023": {"f1": round(float(F1), 3), "precision": round(float(P), 3), "recall": round(float(R), 3)},
               "v1_for_comparison": {"f1": 0.65}, "training_minutes": round((time.time() - t0) / 60, 1),
               "credits": "Contains modified Copernicus Sentinel data; labels UNOSAT / Copernicus EMS"}, open(f"{OUT}/water_s2_v2.json", "w"), indent=2)
    print("  exported water_s2_v2.onnx / .pt / .json")
