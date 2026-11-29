# SAOL flood and wildfire AI (Prithvi)

Two ready-to-use models for the app, both built on **Prithvi-EO-1.0-100M**, the Earth-observation foundation model from NASA and IBM.
Both run on free Copernicus Sentinel-2 images.

| Model | What it answers | Input | Output |
|---|---|---|---|
| `FloodModel` | Which land is **newly under water**? | Sentinel-2 image **before** + **after** the flood | flood mask (GeoTIFF), polygons (GeoJSON), preview (PNG), area in km² |
| `BurnModel` | Which land has **burnt**? | one Sentinel-2 image **after** the fire | burnt-area mask, polygons, preview, area in km² |

## Setup (once)

```bash
pip install -r ml/prithvi/requirements.txt
```

The model weights are **not stored in git**. They download automatically the first time a model is used, into `ml/prithvi/weights/`
(ignored by git): the flood weights (390 MB) from this repo's release
[prithvi-models-v1](https://github.com/Slowlybomb/CASSINI-Hackathon/releases/tag/prithvi-models-v1), the fire weights (1.2 GB) from NASA/IBM on Hugging Face. Set `SAOL_PRITHVI_WEIGHTS=/some/folder` to keep them elsewhere.
A GPU (CUDA) is used when available; it also runs on CPU, but more slowly (about a minute per 15 x 15 km image).

## Use it from the app (Python)

```python
import sys; sys.path.insert(0, "ml/prithvi")
from saol_prithvi import FloodModel, BurnModel

flood = FloodModel()                                   # load once, reuse for every request
r = flood.predict("before_6band.tif", "after_6band.tif")
r.area_km2          # e.g. 5.07
r.geojson           # FeatureCollection in EPSG:4326, each feature {"class": "flooded_land"}  -> draw on the map
r.mask              # numpy bool array (H, W); r.transform / r.crs give its georeferencing
r.save("out/area1_flood")                              # writes out/area1_flood.tif / .geojson / .png

fire = BurnModel()
r = fire.predict("after_fire_6band.tif")               # features have {"class": "burnt_area"}
r.save("out/area1_burn")
```

## Or from the command line

```bash
python ml/prithvi/saol_prithvi.py flood before_6band.tif after_6band.tif out/area1_flood
python ml/prithvi/saol_prithvi.py burn  after_6band.tif out/area1_burn
```

Add `--cpu` to force CPU.

## Input images

GeoTIFF with **6 Sentinel-2 L2A bands in this order**: B02 (blue), B03 (green), B04 (red), B08 or B8A (near-infrared), B11 (SWIR 1), B12 (SWIR 2).
Reflectance in 0-1 or 0-10000 (both accepted), any coordinate system, 10 m pixels recommended. This is the same 6-band format the rest of `ml/` uses.
The after image is aligned to the before image automatically. Pick cloud-free images: clouds hide the ground from Sentinel-2.

## How it works

- **Flood**: the NASA/IBM flood model (fine-tuned on the Sen1Floods11 dataset, 11 flood events on 6 continents, then further by SAOL on our flood events) marks water in each image.
  Flood = water in the after image that was not water before. False-alarm filters then remove detections that do not look like new water
  (MNDWI index), pixels at no-data edges, single-pixel speckle and patches smaller than 0.5 ha.
- **Fire**: the NASA/IBM burn-scar model marks burnt land in the after-fire image, at 30 m (the resolution it was trained on).

## Accuracy (tested on events the models never saw, against official Copernicus Emergency Management Service maps)

| Test | Score |
|---|---|
| Flood: Emilia-Romagna, Italy, May 2023 | F1 0.69 (precision 0.80, recall 0.60) |
| Flood: false alarms on 5 scenes with no flood | 0.07 km² in total |
| Fire: Rhodes, Greece 2023 | F1 0.94 (found 140 km², official 140 km²) |
| Fire: Odollo, Spain 2025 | F1 0.92 |
| Fire: Evros, Greece 2023 | F1 0.91 |
| Fire: Villablino, Spain 2025 | F1 0.78 |

F1 runs from 0 to 1, where 1 means a perfect match with the official map. The flood score counts only newly flooded land, which is harder
than counting all water. NASA/IBM report IoU 0.80 for water on their own test set, and IoU 0.73 for burn scars.

`FloodModel` uses SAOL's **fine-tuned** flood weights by default: the NASA/IBM flood model trained further on our own flood events
(Kakhovka, Slovenia, Derna, plus no-flood scenes). On the Italy test that gives F1 0.69, against 0.67 for the original, and half the false alarms.
To use the original NASA/IBM weights instead, call `FloodModel(finetuned=False)` or pass `--original` on the command line.

## Limits

- Optical images only: the models cannot see through cloud. Sentinel-1 radar is the all-weather route (separate work in progress).
- Burn mapping shows damage after a fire; it does not predict danger.
- These maps are decision support. Check them against official maps before acting on them.

## Credits and licence

Models: Prithvi-EO-1.0-100M-sen1floods11 and Prithvi-EO-1.0-100M-burn-scar by NASA & IBM, Apache-2.0
(https://huggingface.co/ibm-nasa-geospatial); flood weights fine-tuned by SAOL on Copernicus EMS and UNOSAT flood maps. Images: contains modified Copernicus Sentinel-2 data.
Test labels: Copernicus Emergency Management Service.
