# SAOL machine learning: hazard detection from Earth observation

Read the [plain-language model guide](HOW_IT_WORKS.md) for how each model works and where its output is applicable.

This folder holds SAOL's models for mapping burned land and floodwater from satellite images. The apps display the output as estimates for review. Every model was trained on real satellite data with official labels, plus synthetic variants, and was **tested only on a real disaster it never saw during training**.

## Models and scores on unseen real disasters

| Model | Folder | Detects | Input | Tested on (unseen) | Score |
| --- | --- | --- | --- | --- | --- |
| `fire_s2` | `models/` ✅ | burnt area | Sentinel-2 false colour (B12, B08, B04), 10 m | West Spain wildfire, Aug 2025 (Copernicus EMS EMSR837) | burnt F1 **0.85** (IoU 0.74) |
| `water_s2` | `models/` ✅ | water on land | Sentinel-2 false colour, 10 m | Emilia-Romagna flood, May 2023 (EMSR659) | flood F1 **0.65** (before/after change) |
| `water_s2_v2` | `models/` ✅ | water on land | Sentinel-2 6 bands + MNDWI + NDWI | same flood | flood F1 0.60 (precision 0.85, recall 0.47) |
| **`water_s2` + `water_s2_v2` averaged** | `flood_ensemble.py` ⭐ | **flooded land** | Sentinel-2 6-band, before + after | same flood | **flood F1 0.69** (precision 0.76, recall 0.62) |
| **Prithvi flood** (NASA/IBM, fine-tuned by SAOL) | `prithvi/` ⭐ | **flooded land** | Sentinel-2 6-band, before + after | same flood | **flood F1 0.69** (precision 0.80, recall 0.60), false-alarm filters on |
| **Prithvi burn scar** (NASA/IBM) | `prithvi/` ⭐ | **burnt area** | Sentinel-2 6-band after the fire, 30 m | West Spain (EMSR837): Villablino, Odollo; Rhodes, Evros | burnt F1 **0.78**, **0.92**; 0.94, 0.91 (never trained on European fires) |
| `bridges` | `models_experimental/` 🧪 | bridge intact / destroyed | 0.5 m RGB chip | 17 real bridges, Derna, Libya, 2023 (EMSR696) | destroyed F1 **0.00**: demo only |

F1 runs from 0 to 1: 1 is a perfect match with the official map, 0 means nothing was matched.

- **Fire.** Healthy vegetation reflects strongly in near-infrared (B08). Burnt ground reflects strongly in short-wave infrared (B12). Burn scars therefore stand out in the false-colour image. The model was trained on the Rhodes and Evros (Greece) 2023 fires.
- **Water / flood.** Water absorbs infrared, so it appears dark. Running the model on a before image and an after image gives the flood as *water now that was land before*. It needs a cloud-free image taken while the water is still present. `water_s2` was trained on Kakhovka (Ukraine) 2023, with UNOSAT labels. `water_s2_v2` adds the Slovenia 2023 and Evros (Greece) 2026 floods, with Croatia 2024 for validation (all Copernicus EMS), and uses all 6 bands and water indices. It is more precise but finds less of the flood. Averaging the two models gives the best result.
- **Prithvi** ([prithvi/README.md](prithvi/README.md)). Both models are built on Prithvi-EO-1.0-100M, the NASA/IBM Earth-observation foundation model, and are scored on whole scenes. On the same whole-scene tests they match the models above: Villablino burnt F1 0.78 (`fire_s2` 0.78), Odollo 0.92 (`fire_s2` 0.91), Emilia-Romagna flood F1 0.69 (ensemble 0.68 with the same filters). They were trained on many more places, so they are the safer choice for regions SAOL has not seen. They need PyTorch, and they download their weights on first use.
- **Bridges.** Trained on 513 real intact bridges and 513 **synthetic** destroyed copies, with a deck section removed. It works on synthetic examples but did not detect real flood-destroyed bridges, so synthetic damage did not transfer to the real case. Use it for demonstration only.
- **Building damage** (not included). Training on Copernicus EMS building damage grades did not work, because the labels are points, not footprints. The next step is building outlines joined with the grades.

## Run a model (no GPU needed)

```bash
pip install -r ml/requirements.txt
python ml/predict.py fire_s2  sentinel2_falsecolor.tif          # -> *_fire_s2_mask.tif + *_fire_s2.geojson
python ml/flood_test.py before_falsecolor.tif after_falsecolor.tif myarea
#   -> myarea_flood.tif (1 = flooded land), myarea_flood.geojson, myarea_flood_preview.png
python ml/make_inputs.py s2 s2_6band.tif falsecolor.tif         # raw Sentinel-2 6-band -> model input
python ml/flood_ensemble.py before_6band.tif after_6band.tif myarea   # best flood map (v1 + v2 averaged)
```

- Inputs are 3-band 8-bit GeoTIFFs.
- Outputs keep the input's georeference. The GeoJSON is in WGS84 and is ready for the map, the dashboard, or road closures in routing.
- Each model is an `.onnx` file plus a `.json` model card that lists its classes, input format, normalisation, and test scores. PyTorch `.pt` versions are kept outside the repository because of their size.

## Accuracy plots

```bash
python ml/plot_accuracy.py     # -> ml/plots/*.png
```

Draws the test scores recorded in the model cards: precision, recall and F1 for each detection model (`detection_scores.png`), the same scores against F1 contours (`precision_recall.png`), pixel confusion matrices for `fire_s2` and `water_s2` (`confusion_matrices.png`), and per-event AUC and top-20% capture for the risk maps (`risk_validation.png`). Re-run it after retraining updates a card. The ensemble's scores have no card and are set in the script.

## Publish an estimate to SAOL

Use Python 3.13 with the dependencies in `ml/requirements.txt`. Download `reflectance` imagery with the [Copernicus downloader](../satellite/README.md) or use six-band GeoTIFFs in the same band order. The models expect approximately 10 m pixels. Choose crop dimensions that match that scale. For flood detection, use an earlier baseline and a during- or after-event image of the same footprint. Keep the `_metadata.json` sidecars with downloader imagery. For other imagery, supply its UTC acquisition times with `--observed-at` and, for floods, `--before-observed-at`.

Set `SAOL_ESTIMATE_TOKEN` to the same private value in the server and publisher terminals. Start the server from `server/` with `npm start`, then run from the project root:

```sh
python ml/publish.py flood-ensemble kherson path/to/after.tiff --before path/to/before.tiff
python ml/publish.py fire-s2 kherson path/to/after.tiff
```

The publisher runs the ONNX models locally and sends georeferenced polygons to the [estimate API](../server/README.md#model-estimates). The server keeps the latest result for each model and region. A run with zero detections retains the previous layer by default. Review cloud cover and compare the scene footprints before using `--clear-on-empty`. Use `--simulated` for synthetic imagery. Clients mark the output **Estimate** and display its image date. The fire model maps burned ground. The API uses an 8 MB JSON body limit, so crop very large inputs before running inference.

## Risk prediction: where a fire or flood is most likely (`risk_models.py`)

These maps rate each 30 m pixel by how likely it is to burn or flood, using conditions *before* anything happens. Live sensor readings then raise or lower the overall alert level.

| Map | Risk factors (Copernicus Sentinel-2 + Copernicus DEM) | Live trigger from sensors | Validation on real events | Result |
| --- | --- | --- | --- | --- |
| **Flood risk** | low height above the nearest water, low ground within 1 km and 3 km, flat land, low elevation | rain (mm/24 h), soil saturation, water rising at the station | 11 real floods (UNOSAT and Copernicus EMS maps) | mean AUC **0.82**; the riskiest 20% of the map holds **58%** of what flooded (random: 20%) |
| **Wildfire risk** | dry vegetation (low NDMI moisture index), dry surroundings, fuel amount (NDVI), slope, NBR | temperature, humidity, wind → Fosberg Fire Weather Index | 4 real fires (Copernicus EMS) | mean AUC **0.62**; the riskiest 20% holds **27%** of what burnt. A weak signal, because where a fire spreads also depends on ignition and wind |

AUC runs from 0.5 (no better than random) to 1.0 (perfect ranking).

```bash
python ml/risk_models.py flood s2_6band_before.tif dem.tif myarea --rain 120 --soil 0.9 [--water_rising]
python ml/risk_models.py fire  s2_6band_before.tif dem.tif myarea --temp 35 --humidity 15 --wind 30
#   -> myarea_risk.tif (0-1) + myarea_risk.png (map with moderate / high / very high classes and the live trigger level)
python ml/risk_models.py validate      # re-score on all events
python ml/risk_models.py demo          # example maps with the real outline, see examples/
```

The index is a transparent average of ranked risk factors. A trained gradient-boosting model was tried first. It scored better on its training events but worse on unseen ones (fire AUC 0.62 against 0.70, flood 0.70 against 0.85), so the simpler index is used. The risk is relative within the mapped area. It is decision support, not a forecast; official warnings such as EFAS and EFFIS take precedence.

Examples, outlined with what really happened:
- `examples/flood_risk_emilia_romagna.png`
- `examples/fire_risk_villablino.png`
- `examples/flood_detection_emilia_romagna.png`

## Data pipeline (`pipeline/`)

All satellite data comes from the Copernicus Data Space Ecosystem through openEO, which needs a free account and a browser login on first use. The scripts write to `./training_data` and `./datasets` in the folder you run them from.

| Script | Purpose |
| --- | --- |
| `common.py` | Case-study areas and dates (Kakhovka, Valencia). |
| `01`–`02` | Sentinel-1 download and a first flood check. |
| `03` | OpenStreetMap roads and hospitals. |
| `05`–`06` | FlyPix-ready images, Sentinel-2 true colour. |
| `07` | Training-data pack for Kakhovka and Valencia: Sentinel-1/2, DEM, OSM, UNOSAT labels. |
| `08` | Bridges and road status. |
| `09` | Maxar Open Data 0.5 m crops. |
| `10` | Copernicus EMS activations (fire, earthquake, flood): labels plus Sentinel-2 and Maxar imagery. |
| `11` | Builds the tile and mask dataset, split by disaster. |
| `12` | Synthetic destroyed bridges. |
| `13` | Sentinel-1 statistical change test, with no training needed. On Kakhovka: F1 0.64 and precision 0.89 against UNOSAT. |
| `14` | More flood events for `train_water_v2.py`. |
| `15` | Copernicus DEM for each event area, used by the risk maps. |

To retrain:

1. Set `SAOL_DATA` to the folder that contains `datasets/` and `training_data/`.
2. Run `python ml/train.py <task>` (PyTorch required; a GPU is recommended).

## Limits

- The models are decision-support prototypes, validated on a small number of events. Show each map's image date, and do not present the output as certain.
- Optical images (Sentinel-2) cannot see through cloud. Sentinel-1 radar, through script `13`, is the cloudy-day backup.
- The fire model maps burn scars, not active flames. Active fire hotspots come from thermal sensors such as Sentinel-3, EFFIS, or FIRMS.

## Credits and licences

- Contains modified Copernicus Sentinel data, 2022–2026.
- Labels: UNOSAT (FL20230606UKR) and the Copernicus Emergency Management Service (EMSR659, 675, 686, 695, 696, 798, 837).
- Maxar Open Data is licensed CC BY-NC 4.0. The `bridges` model was trained on it and is for non-commercial use only.
- © OpenStreetMap contributors.
