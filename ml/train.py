"""SAOL crisis models - train on real (+ synthetic) satellite data, validate on REAL unseen disasters, export for the team.

  python ml/train.py                 train every task
  python ml/train.py fire_s2 bridges train some tasks

Tasks (data built by 11_build_dataset.py and 12_synthetic_bridges.py):
  flood_s1     Sentinel-1 radar RGB(VV before, VV after, VH after), 10 m   -> 0 dry, 1 flooded, 2 normal water
  flood_s2     Sentinel-2 false colour (SWIR2/NIR/red) after event, 10 m   -> 0 dry, 1 flooded
  fire_s2      Sentinel-2 false colour after fire, 10 m                    -> 0 unburnt, 1 burnt
  damage_05m   Maxar 0.5 m RGB after event (flood + earthquake)            -> 0 bg, 1 possibly dmg, 2 damaged, 3 destroyed
  bridges      Maxar 0.5 m RGB chip (128 m) classifier                     -> 0 bridge intact, 1 bridge destroyed
               trained on REAL intact + SYNTHETIC destroyed, tested on REAL destroyed bridges (Derna)
"Synthetic" for the segmentation tasks = random flips/rotations/brightness/contrast/noise copies of real tiles.
Outputs in saol_models/models/: <task>.onnx, <task>.pt (TorchScript), <task>.json (model card with test scores).
"""
import os, sys, json, glob, random, time
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F, torchvision
from PIL import Image

ROOT = os.environ.get("SAOL_DATA", os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # folder holding datasets/ and training_data/
DS, OUT = f"{ROOT}/datasets/saol_v1", os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")
DEV = "cuda" if torch.cuda.is_available() else "cpu"
MEAN, STD = [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]
TASKS = {
    "flood_s1":   {"kind": "seg", "classes": ["dry", "flooded", "normal_water"], "crop": 256, "epochs": 30, "input": "Sentinel-1 RGB = (VV before, VV after, VH after) dB scaled to 8-bit, 10 m"},
    "flood_s2":   {"kind": "seg", "classes": ["dry", "flooded"], "crop": 256, "epochs": 40, "input": "Sentinel-2 false colour (B12, B08, B04) 8-bit after the event, 10 m"},
    "water_s2":   {"kind": "seg", "classes": ["land", "water"], "crop": 256, "epochs": 40, "input": "Sentinel-2 false colour (B12, B08, B04) 8-bit, 10 m. Run on BEFORE and DURING/AFTER images: flood = water now that was land before"},
    "fire_s2":    {"kind": "seg", "classes": ["unburnt", "burnt"], "crop": 256, "epochs": 30, "input": "Sentinel-2 false colour (B12, B08, B04) 8-bit after the fire, 10 m"},
    "damage_05m": {"kind": "seg", "classes": ["background", "possibly_damaged", "damaged", "destroyed"], "crop": 256, "epochs": 30, "input": "RGB 8-bit ~0.5 m after the event (Maxar-like)"},
    "bridges":    {"kind": "cls", "classes": ["bridge_intact", "bridge_destroyed"], "crop": 224, "epochs": 15, "input": "RGB 8-bit 0.5 m chip ~128 m centred on a bridge"},
}
random.seed(0); np.random.seed(0); torch.manual_seed(0)

# ---------------- data
def to_tensor(img):
    x = torch.from_numpy(np.asarray(img, np.float32) / 255.0).permute(2, 0, 1)
    return (x - torch.tensor(MEAN)[:, None, None]) / torch.tensor(STD)[:, None, None]

def augment(img, mask=None):
    """synthetic variants of real tiles: rotation/flip + radiometric changes"""
    k = random.randint(0, 3); img = np.rot90(img, k)
    if mask is not None: mask = np.rot90(mask, k)
    if random.random() < .5:
        img = img[:, ::-1]
        if mask is not None: mask = mask[:, ::-1]
    img = img.astype(np.float32) * random.uniform(.8, 1.2) + random.uniform(-15, 15)
    img += np.random.normal(0, random.uniform(0, 6), img.shape)
    return np.clip(img, 0, 255).astype(np.uint8).copy(), (None if mask is None else mask.copy())

def mask_of(f):
    return os.path.join(os.path.dirname(os.path.dirname(f)), "masks", os.path.basename(f))

class SegData(torch.utils.data.Dataset):
    def __init__(self, files, crop, train):
        self.files, self.crop, self.train = files, crop, train
    def __len__(self): return len(self.files) * (4 if self.train else 1)      # 4 synthetic variants per real tile per epoch
    def __getitem__(self, i):
        f = self.files[i % len(self.files)]
        img = np.array(Image.open(f).convert("RGB")); m = np.array(Image.open(mask_of(f)))
        H, W = m.shape; c = self.crop
        if H > c:   # random crop for training, centre crop for eval
            y, x = (random.randint(0, H - c), random.randint(0, W - c)) if self.train else ((H - c) // 2, (W - c) // 2)
            img, m = img[y:y+c, x:x+c], m[y:y+c, x:x+c]
        elif H < c:
            img = np.array(Image.fromarray(img).resize((c, c), Image.BILINEAR)); m = np.array(Image.fromarray(m).resize((c, c), Image.NEAREST))
        if self.train: img, m = augment(img, m)
        return to_tensor(img), torch.from_numpy(m.astype(np.int64))

class ClsData(torch.utils.data.Dataset):
    def __init__(self, items, crop, train): self.items, self.crop, self.train = items, crop, train
    def __len__(self): return len(self.items) * (2 if self.train else 1)
    def __getitem__(self, i):
        path, y = self.items[i % len(self.items)]
        img = np.array(Image.open(path).convert("RGB").resize((self.crop, self.crop), Image.BILINEAR))
        if self.train: img, _ = augment(img)
        return to_tensor(img), torch.tensor(y)

def seg_splits(task):
    get = lambda s: sorted(glob.glob(f"{DS}/{task}/{s}/images/*.png"))
    tr, va, te = get("train"), get("val"), get("test")
    if not va or len(va) < 4:                     # no separate validation event: hold out 15% of train tiles
        random.shuffle(tr); n = max(2, len(tr) // 7); va, tr = va + tr[:n], tr[n:]
    return tr, va, te

def bridge_splits():
    root = f"{ROOT}/datasets/bridges_demo_v1"; L = json.load(open(f"{root}/labels.json"))
    cls = {"bridge_intact": 0, "bridge_destroyed": 1}
    tr = [(f"{root}/{l['split']}/images/{l['image']}", cls[l["class"]]) for l in L if l["split"] == "train"]
    te = [(f"{root}/test/images/{l['image']}", cls[l["class"]]) for l in L if l["split"] == "test"]
    random.shuffle(tr); n = len(tr) // 10
    return tr[n:], tr[:n], te

# ---------------- models
class UNet(nn.Module):
    """U-Net with an ImageNet-pretrained ResNet-18 encoder."""
    def __init__(self, n_classes):
        super().__init__()
        r = torchvision.models.resnet18(weights=torchvision.models.ResNet18_Weights.DEFAULT)
        self.l0 = nn.Sequential(r.conv1, r.bn1, r.relu); self.pool = r.maxpool
        self.l1, self.l2, self.l3, self.l4 = r.layer1, r.layer2, r.layer3, r.layer4
        def up(cin, cskip, cout): return nn.ModuleDict({"conv": nn.Sequential(nn.Conv2d(cin + cskip, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(True),
                                                                               nn.Conv2d(cout, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(True))})
        self.u4, self.u3, self.u2, self.u1 = up(512, 256, 256), up(256, 128, 128), up(128, 64, 64), up(64, 64, 64)
        self.head = nn.Sequential(nn.Conv2d(64, 32, 3, padding=1), nn.ReLU(True), nn.Conv2d(32, n_classes, 1))
    def _up(self, x, skip, blk):
        x = F.interpolate(x, size=skip.shape[-2:], mode="bilinear", align_corners=False)
        return blk["conv"](torch.cat([x, skip], 1))
    def forward(self, x):
        H, W = x.shape[-2:]
        x0 = self.l0(x); x1 = self.l1(self.pool(x0)); x2 = self.l2(x1); x3 = self.l3(x2); x4 = self.l4(x3)
        d = self._up(x4, x3, self.u4); d = self._up(d, x2, self.u3); d = self._up(d, x1, self.u2); d = self._up(d, x0, self.u1)
        return F.interpolate(self.head(d), size=(H, W), mode="bilinear", align_corners=False)

def classifier(n):
    m = torchvision.models.resnet18(weights=torchvision.models.ResNet18_Weights.DEFAULT); m.fc = nn.Linear(512, n); return m

# ---------------- metrics
def seg_scores(conf):
    out = {}
    for c in range(conf.shape[0]):
        tp = conf[c, c]; fp = conf[:, c].sum() - tp; fn = conf[c, :].sum() - tp
        out[c] = {"iou": float(tp / max(tp + fp + fn, 1)), "f1": float(2 * tp / max(2 * tp + fp + fn, 1)),
                  "precision": float(tp / max(tp + fp, 1)), "recall": float(tp / max(tp + fn, 1)), "pixels": int(conf[c, :].sum())}
    return out

@torch.no_grad()
def evaluate(model, loader, n, kind):
    model.eval(); conf = np.zeros((n, n), np.int64)
    for x, y in loader:
        p = model(x.to(DEV)).argmax(1).cpu().numpy(); y = y.numpy()
        conf += np.bincount(n * y.ravel() + p.ravel(), minlength=n * n).reshape(n, n)
    return conf

# ---------------- train one task
def train(task):
    cfg = TASKS[task]; n = len(cfg["classes"]); t0 = time.time()
    if cfg["kind"] == "seg":
        tr, va, te = seg_splits(task); D = SegData
        model = UNet(n).to(DEV)
        # class weights from training masks (rare classes count more)
        counts = np.ones(n)
        for f in tr: counts += np.bincount(np.array(Image.open(mask_of(f))).ravel(), minlength=n)[:n]
        w = torch.tensor((counts.sum() / counts) ** 0.5, dtype=torch.float32); w = (w / w.mean()).to(DEV)
    else:
        tr, va, te = bridge_splits(); D = ClsData; model = classifier(n).to(DEV); w = None
    bs = 8 if cfg["kind"] == "seg" else 32
    L = lambda files, train: torch.utils.data.DataLoader(D(files, cfg["crop"], train), batch_size=bs, shuffle=train, num_workers=0)
    dl_tr, dl_va, dl_te = L(tr, True), L(va, False), L(te, False)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-4, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=1e-3, total_steps=cfg["epochs"] * len(dl_tr))
    scaler = torch.amp.GradScaler(enabled=DEV == "cuda")
    best, best_state = -1, None
    print(f"== {task}: train {len(tr)}  val {len(va)}  test {len(te)}  ({DEV})", flush=True)
    for ep in range(cfg["epochs"]):
        model.train(); tot = 0
        for x, y in dl_tr:
            x, y = x.to(DEV), y.to(DEV)
            with torch.autocast(DEV, enabled=DEV == "cuda"):
                out = model(x); loss = F.cross_entropy(out, y, weight=w)
                if cfg["kind"] == "seg":   # + soft dice on the non-background classes
                    pr = out.float().softmax(1); oh = F.one_hot(y, n).permute(0, 3, 1, 2).float()
                    inter = (pr * oh).sum((0, 2, 3)); dice = 1 - (2 * inter + 1) / (pr.sum((0, 2, 3)) + oh.sum((0, 2, 3)) + 1)
                    loss = loss + dice[1:].mean()
            opt.zero_grad(); scaler.scale(loss).backward(); scaler.step(opt); scaler.update(); sched.step(); tot += loss.item()
        s = seg_scores(evaluate(model, dl_va, n, cfg["kind"])); score = float(np.mean([s[c]["iou"] for c in range(1, n)]))
        if score > best: best, best_state = score, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        print(f"   epoch {ep+1:2d}/{cfg['epochs']}  loss {tot/len(dl_tr):.3f}  val mean IoU (non-background) {score:.3f}", flush=True)
    model.load_state_dict(best_state)
    test = seg_scores(evaluate(model, dl_te, n, cfg["kind"]))
    test_named = {cfg["classes"][c]: v for c, v in test.items()}
    print(f"   TEST (unseen real disaster): " + "  ".join(f"{k}: IoU {v['iou']:.2f} F1 {v['f1']:.2f}" for k, v in test_named.items()), flush=True)
    export(task, model, cfg, test_named, best, len(tr), len(va), len(te), time.time() - t0)

def export(task, model, cfg, test, val_best, ntr, nva, nte, secs):
    os.makedirs(OUT, exist_ok=True); model = model.eval().cpu(); c = cfg["crop"]
    ex = torch.randn(1, 3, c, c)
    torch.jit.trace(model, ex).save(f"{OUT}/{task}.pt")
    dyn = {"image": {0: "batch", 2: "height", 3: "width"}, "scores": {0: "batch", 2: "height", 3: "width"}} if cfg["kind"] == "seg" else {"image": {0: "batch"}, "scores": {0: "batch"}}
    torch.onnx.export(model, ex, f"{OUT}/{task}.onnx", input_names=["image"], output_names=["scores"], dynamic_axes=dyn, opset_version=17)
    card = {"task": task, "type": "segmentation" if cfg["kind"] == "seg" else "classification", "classes": cfg["classes"],
            "input": cfg["input"], "tile_size": c, "normalize": {"mean": MEAN, "std": STD, "note": "RGB/255 then (x-mean)/std"},
            "output": "scores per class (argmax = class)", "architecture": "U-Net, ResNet-18 encoder (ImageNet pretrained)" if cfg["kind"] == "seg" else "ResNet-18 classifier (ImageNet pretrained)",
            "train_tiles": ntr, "val_tiles": nva, "test_tiles": nte, "best_val_mean_iou": round(val_best, 3),
            "test_on_unseen_real_events": {k: {m: round(v[m], 3) for m in ("iou", "f1", "precision", "recall")} | {"pixels_or_samples": v["pixels"]} for k, v in test.items()},
            "training_minutes": round(secs / 60, 1),
            "credits": "Contains modified Copernicus Sentinel data; labels UNOSAT / Copernicus EMS; Maxar Open Data (CC BY-NC 4.0, non-commercial); (c) OpenStreetMap contributors"}
    json.dump(card, open(f"{OUT}/{task}.json", "w"), indent=2)
    print(f"   exported {OUT}/{task}.onnx / .pt / .json", flush=True)

if __name__ == "__main__":
    for t in (sys.argv[1:] or list(TASKS)): train(t)
