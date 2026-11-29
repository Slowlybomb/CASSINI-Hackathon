# Fire forecast replay

The Oleshky Sands fire, in the pine plantations south of the Dnipro in Kherson Oblast, was first detected by satellite at **08:56 UTC on 6 June 2023**, the day the Kakhovka dam was breached. These scripts forecast its spread from the reported ignition point (46.5359 N, 32.792 E) and compare each forecast with what satellites saw. The [SAOL server](../server/README.md#fire-forecast-replay) then steps through the frames like the flood replay. The dashboard shows each forecast before revealing the burnt land, and phones follow along.

- `fetch.py` downloads the data once into `fires/.cache/` (git ignores it).
- `spread.py` is the spread model.
- `frames.py` builds the frames, compares them with EFFIS and uploads them.
- `test_spread.py` checks the model's physics: `python -m unittest fires/test_spread.py`.

## Run it

Python 3.13 with the root `requirements.txt` and `ml/requirements.txt` installed. The first run needs `CDSE_CLIENT_ID` and `CDSE_CLIENT_SECRET` in the root `.env`, as for the [Copernicus downloader](../satellite/README.md#setup). Later runs reuse the cache and work offline. From the repository root:

```sh
python fires/fetch.py                         # download what's missing (about 125 MB, once)
python fires/frames.py                        # build the frames and load them into the server on :8787
python fires/frames.py --server https://….ngrok-free.dev
python fires/frames.py --dry-run out/         # GeoJSON per frame, info.json and preview.png; no upload
```

Building takes about 15 seconds. `server/run.sh` and `./start.sh` rebuild the frames on every start, which also resets the fire replay to its first frame. Uploading needs the authority key from `SAOL_WRITE_KEY` or `server/.env`.

## Data

| Data | Source | Use |
| --- | --- | --- |
| Sentinel-2 L2A, 10 m: 3 and 5 June (before), 8 June 08:57 UTC (during), 18 and 23 June (after) | Copernicus Data Space Ecosystem, Sentinel Hub Process API | Fuel, burn scar, timing check |
| Copernicus DEM GLO-90 | Same | Slope. GLO-30 needs extra account access; the sands are nearly flat, so 90 m is enough. |
| ERA5 hourly 2 m temperature, humidity, 10 m wind, 5 to 9 June | Copernicus Climate Change Service, served without a key by the [Open-Meteo historical API](https://open-meteo.com/en/docs/historical-weather-api) | Wind and fuel moisture |
| EFFIS burnt areas 2023 | [European Forest Fire Information System](https://forest-fire.emergency.copernicus.eu/) (Copernicus EMS), public WFS | Independent comparison |

Orbit 107 (3, 8, 18 and 23 June) covers the ignition. Orbit 064 (5 June) covers only the eastern part and fills clouds in the "before" image. The 8 June image is mostly smoke over the fire, but it shows live flame fronts on both sides of the ignition and smoke drifting west.

ERA5 gives north-easterly to easterly winds of 10 to 17 km/h (gusts 30 to 36 km/h) on the afternoons of 6 to 8 June, with 31 to 38% humidity, and calm, damp nights with 85% humidity. The fire therefore ran south-west and west by day and almost stopped at night.

## The forecast (`spread.py`)

The model is a minimum-travel-time model on a 30 m grid, the method FARSITE uses, much simplified. It computes when the fire reaches each cell from the ignition, across 16 directions:

- **Fuel:** a rate of spread with no wind and dry fuel, from the Sentinel-2 image before the fire. Dry grass and shrub on sand runs at 1.5 m/min, pine litter at 0.8, green crops and wet meadows at 0.05. Water and bare sand don't burn. Ady's wildfire risk index (`ml/risk_models.py`: dry vegetation, dry surroundings, fuel amount, slope, low NBR) scales each cell from 0.6× to 1.4×.
- **Wind:** the head fire runs `1 + 0.12 · U^1.3` times faster (U is the 10 m wind in km/h), and the fire grows as an ellipse (Anderson 1983).
- **Fuel moisture:** hour by hour from humidity and temperature (Simard 1968), damped as in Rothermel. A 20% extinction moisture almost stops the fire on humid nights.
- **Slope:** about twice as fast per 10 degrees uphill (McArthur).
- **Ensemble:** 12 runs, the first unperturbed. The others vary the wind direction (±15°), wind speed (±20%) and fuel rate (±35%). The **forecast** for a frame is where at least half the runs have the fire. **Confidence** is the share of the area any run burns that at least 80% of the runs agree on.

Spotting, crown fire and firefighting aren't modelled. ERA5 stands in for the weather forecast that was available at the time.

The wind coefficient was raised once, from 0.06 to 0.12, after the first run on this fire looked too slow at +24 h. 0.12 is closer to typical grass-fire behaviour, but the scores below were seen during that choice and aren't from a blind test.

## What was observed (`frames.py`)

- **Burn scar:** Ady's `fire_s2` model (U-Net, Sentinel-2 false colour) on the clear images of 18 and 23 June. On its own it also takes about 7,900 ha of bare sand for burn scars, so a pixel counts only where NBR also dropped by at least 0.05 between before and after. Grass on sand has a low NBR to start with, so its burn shows only a small drop.
- **This fire only:** the fire had two starts. The first is the reported ignition, detected 6 June 08:56 UTC. The second is 2 km east, EFFIS 216553, first detected 7 June 08:01 UTC; its point is the middle of the EFFIS outline (`OTHER_STARTS` in `fetch.py`). A burnt patch counts if it lies within 1.5 km of a start, or within 300 m of a patch already included. A patch that the 8 June image sees clearly with no burn yet is dropped as a later fire, such as the large scar to the south.
- **Frames:** one per shared replay step (`floods/timeline.py`), so the flood and the fire play together. The steps are 6 Jun 06:00 (before detection, no fire), 12:00 and 18:00, 7 Jun 00:00 and 13:01, and 8 Jun 08:57. The last is the Sentinel-2 image, and its burnt land is observed (`simulated: false`); it is the full extent shown when the replay ends. Earlier frames are **simulated**: each start's burn grows outward from its detection, at the pace the weather's hourly burning potential allowed.
- **Forecast with two starts:** the second start is forecast from its detection on. The fire is wherever either start's run reached.

## Results

At 8 June 08:57 UTC (48 h after the first detection):

| | Area | Compared |
| --- | --- | --- |
| AI forecast (ensemble ≥ 50%) | 1,592 ha | covers 58% of the burnt land (false alarm 59%); covers 66% of the EFFIS outlines |
| Burnt land, Sentinel-2 + `fire_s2` | 1,106 ha | IoU 0.38 with EFFIS |
| EFFIS 216540 + 216553 + 219342 | 560 ha (EFFIS reports 564 ha) | |

The forecast takes the right direction, south-west and west, but burns about 1.4 times the real area. Most of its false alarm lies around the ignition and west of the scar. The reported ignition is in forest that didn't burn, so it may be approximate. The Sentinel-2 burn is larger than EFFIS: EFFIS outlines come mostly from coarser sensors, and they leave out burnt ground between the lobes that Sentinel-2 shows.

## Limits

- One fire, scored after one tuning step, is a demonstration, not a validation.
- The ignition point and time are as reported. The model starts at the first satellite detection, not at the ignition itself.
- Routes on the phone avoid burnt land and the forecast area. They are decision support: follow official instructions.

Contains modified Copernicus Sentinel data 2023. ERA5: Copernicus Climate Change Service. EFFIS © European Union.
