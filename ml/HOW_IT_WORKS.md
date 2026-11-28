# How SAOL's hazard models work

This is a plain-language guide to the Earth observation side of SAOL. It covers what each model does, how it works, how well it performs on real disasters, and its limits. To run the models, see [README.md](README.md).

SAOL answers two questions:

| Question | Tool | When it is used |
| --- | --- | --- |
| **Where is the disaster now?** | Detection models: flood, burnt area | During and after an event |
| **Where are conditions more susceptible?** | Relative risk maps: flood, wildfire | Before an event |

The models produce georeferenced rasters and, for flood and burned-area detection, GeoJSON outlines. The publisher sends those outlines to SAOL so the dashboard and phone can show them as estimates for review. [Publish an estimate](README.md#publish-an-estimate-to-saol)

---

## 1. Flood detection: finding a flood that is happening now

**Script:** `flood_ensemble.py`. **Models:** `water_s2` + `water_s2_v2`.

1. **Two Sentinel-2 images of the same place.** One is taken before the flood and one during it, or just after.
2. **Water stands out in infrared.** Water absorbs near- and short-wave infrared almost completely, so it appears very dark. Plants, soil and buildings reflect infrared. Two water indices, MNDWI and NDWI, turn this into a number per pixel.
3. **Two AI models find water in each image.** Both are U-Net segmentation networks with a ResNet-18 encoder pretrained on ImageNet. They look at each 10 m pixel together with its surroundings, so they can tell a flooded field from a shadow, a forest or a dark roof.
   - `water_s2` sees a 3-band false-colour image. It was trained on the Kakhovka dam breach in Ukraine (2023), with UNOSAT labels.
   - `water_s2_v2` sees all 6 bands plus MNDWI and NDWI. It was trained on Kakhovka, the Slovenia floods (2023) and the Evros floods in Greece (2026), with Copernicus EMS labels.
   - The two models' water probabilities are **averaged**. They make different mistakes, so the average beats either one alone.
4. **Water becomes flood.** Rivers and lakes are always water. The flood is **the water in the after image that was land in the before image**.
5. **Output.** A flood mask (GeoTIFF, 10 m), flood outlines (GeoJSON), the flooded area in km², and a before / after / result preview image.

6. **False-positive filters (on by default).** A detected flood pixel is kept only if all four checks pass:
   - It also looks like water by its spectrum: MNDWI after the event is above −0.1, and MNDWI rose by more than 0.15 since the before image. This removes dark fields, burn scars, asphalt and shadows.
   - It is not on the edge of a cloud-masked or no-data area.
   - It belongs to a patch of at least 0.5 ha. This removes speckle.
   - If a DEM is supplied with `--dem`, it is not on ground steeper than 8°, where water cannot stand.

   On 10 Sentinel-2 scene pairs with no flood (wildfires and earthquakes), the filters cut false flood from 0.33 km² to 0.02 km². On the Villablino pair, 128 false patches fell to 0. On Emilia-Romagna, precision rose from 0.76 to 0.82 and F1 moved from 0.69 to 0.68. Use `--no-filters` to see the raw model output.

**Result on a flood it never saw** (Emilia-Romagna, Italy, 2023), compared with the official Copernicus EMS flood map:

| Model | F1 | Precision | Recall |
| --- | --- | --- | --- |
| `water_s2` | 0.65 | 0.66 | 0.63 |
| `water_s2_v2` | 0.60 | 0.85 | 0.47 |
| **Ensemble** | **0.69** | 0.76 | 0.62 |

**Limits.**
- It needs a cloud-free image taken while the water is still there. Sentinel-2 passes about every 5 days.
- It misses shallow muddy water, water under trees, and flooding between buildings in towns.
- Sentinel-1 radar sees through cloud and is the backup. `pipeline/13_s1_change_test.py` uses a statistical change test that needs no training. On Kakhovka it reached F1 0.64 with precision 0.89.

---

## 2. Burnt-area detection: mapping where a wildfire has burnt

**Script:** `predict.py fire_s2`. **Model:** `fire_s2`.

1. **Input.** A Sentinel-2 false-colour image taken after the fire, with bands B12, B08 and B04 shown as red, green and blue.
2. **Physics.** Healthy vegetation reflects strongly in near-infrared (B08), so it appears bright green. Burnt ground (ash, charcoal, bare soil) reflects strongly in short-wave infrared (B12), so it appears red-brown. Burn scars therefore stand out sharply. Fire scientists use the same signal in the NBR (Normalized Burn Ratio) index.
3. **AI model.** A U-Net classifies each 10 m pixel as burnt or unburnt, using colour, texture and shape. Shape helps it tell a burn scar from a bare field or rock. It was trained on the Rhodes and Evros (Greece) 2023 fires, with Copernicus EMS labels.
4. **Output.** A burnt-area mask, outlines, and the burnt area in km².

**Result on a fire it never saw** (Villablino, Spain, 2025): burnt-area **F1 0.85** (IoU 0.74) against the official Copernicus EMS map.

**Limits.**
- It maps where the fire *has been*, not live flames. Live hotspots come from thermal satellites: Sentinel-3, EFFIS and FIRMS.
- It needs a clear image; smoke and cloud block the view.

---

## 3. Flood prediction: where water will go before a flood

**Script:** `risk_models.py flood`.

**Risk = where would water go? (the map) × is water coming now? (the alert level)**

### Where would water go?

This part uses only data from before any flood: the Copernicus DEM (ground height every 30 m) and a Sentinel-2 image, which locates existing rivers and lakes. It follows one physical rule: **water flows downhill and fills the lowest ground nearest a river first.**

For each 30 m pixel, the script checks five things:
1. Height above the nearest river or lake. This is the most important factor.
2. Whether the pixel is lower than the land around it within 1 km.
3. The same comparison within 3 km, which captures valleys and basins.
4. Whether the land is flat. Water spreads and stays on flat ground, but runs off slopes.
5. Whether the pixel is low compared with the whole area.

Each factor is ranked across the map, and the five ranks are averaged into a score from 0 to 1. The map shows the riskiest 10%, 20% and 40% of the area in dark, mid and light blue.

### Is water coming now?

Live readings from the station or the weather set the alert level:
- **Rain in the last 24 hours.** Heavy rain raises the level.
- **Soil saturation.** Saturated soil cannot absorb more water, so rain runs off.
- **Water rising at the station.** This raises the alert immediately.

Together these give a trigger between 0 and 1, reported as low, moderate, high or extreme. For example, 120 mm of rain on saturated soil gives extreme. The trigger scales the map.

### Validation

The script was run as if before 11 real floods, in Ukraine, Slovenia, Croatia, Greece, Libya and Italy, using only pre-flood data. Its maps were then compared with the official maps of what actually flooded.
- The riskiest 20% of the map contained **58% of the area that really flooded**. Random choice would give 20%.
- Mean AUC is **0.82**, where 0.5 is random and 1.0 is perfect.

### Limits

- The map predicts *where* water goes, not *when*. Timing comes from rain and river forecasts, such as Copernicus EFAS, which should feed the trigger.
- It does not model levees, drains or dam failures.
- The risk is relative within the mapped area.

---

## 4. Wildfire prediction: where fire is most likely, from moisture

**Script:** `risk_models.py fire`.

### Where is the fuel?

This part uses Sentinel-2 imagery from before the fire and the Copernicus DEM. For each 30 m pixel, the script checks:
1. **Vegetation moisture.** NDMI is computed as (NIR − SWIR1) / (NIR + SWIR1). Dry plants mean high risk.
2. **Dryness of the surroundings,** using the same index averaged over about 300 m.
3. **Amount of fuel,** measured with NDVI greenness.
4. **Slope.** Fire runs uphill.
5. **Low NBR.**

The factors are ranked and averaged as in the flood map. Moderate, high and very high risk are shown in yellow, orange and red.

### Is the weather dangerous now?

Temperature, humidity and wind are combined into the **Fosberg Fire Weather Index**, a standard single-reading fire-danger index. It gives an alert level of low, moderate, high or extreme. For example, 35 °C, 15% humidity and a 30 km/h wind give high.

### Validation

On 4 real fires (Rhodes and Evros in Greece, 2023; Odollo and Villablino in Spain, 2025), mean AUC was **0.62**. The riskiest 20% of the map contained 27% of the area that burnt.

This is a weaker signal than for floods. Where a fire spreads depends heavily on where it starts and on the wind that day. The map is good at showing *where the fuel is driest*, not at saying *this exact spot will burn*.

---

## 5. Experimental: bridge damage from synthetic data

**Model:** `models_experimental/bridges`.

There are very few real labelled images of destroyed bridges. The model was therefore trained on 513 real intact bridges, taken from Maxar Open Data 0.5 m imagery with OpenStreetMap locations, and on 513 **synthetic** destroyed copies, each with a deck section removed. It was tested on 17 **real** bridges at Derna, Libya, after the 2023 dam collapse.

**It found none of the 12 real destroyed bridges.** Synthetic "missing span" damage does not look like real flood damage, which involves mud, debris and washed-out banks. Use this model as a demonstration only. A real version needs real labelled damage. Also, 10 m Sentinel imagery cannot reliably show a single destroyed bridge, so about 0.5 m imagery is required.

---

## 6. What was tried and dropped

These are listed so the choices are transparent:
- **Sentinel-1 radar AI flood model.** It was trained on Kakhovka only and failed on Valencia (F1 0.02). Radar struggles in towns. The statistical radar test is kept instead.
- **Building-damage model.** It was trained on Copernicus EMS damage *points* and learned nothing (F1 0.00), because points are too imprecise as labels. The next step is to join the damage grades to real building footprints.
- **Trained AI risk models.** Gradient boosting scored better on its training events but worse on unseen ones: fire AUC 0.62 against the index's 0.70, and flood 0.70 against 0.85. The transparent physics-based index is used instead.

**Principle:** every score above is measured on real disasters the model never saw. Synthetic data is used for training only, never for testing.

---

## 7. Data sources and credits

| Data | Source | Use |
| --- | --- | --- |
| Sentinel-2 L2A, Sentinel-1 GRD | Copernicus Data Space Ecosystem (openEO) | Model inputs |
| Copernicus DEM, 30 m | Copernicus Data Space Ecosystem | Flood and fire risk terrain |
| Flood, burnt-area and damage maps | Copernicus Emergency Management Service (EMSR659, 675, 680, 686, 695, 696, 768, 798, 837, 868) and UNOSAT (FL20230606UKR) | Training labels and validation |
| 0.5 m imagery | Maxar Open Data (CC BY-NC 4.0, non-commercial) | Bridges, building damage |
| Roads, bridges, hospitals | © OpenStreetMap contributors | Routing, bridge locations |

All outputs are **decision support** for emergency services and civilians. Show the image date and age with every map, and always defer to official warnings from civil protection, EFAS and EFFIS.
