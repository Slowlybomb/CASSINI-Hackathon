# Flood tools

Three scripts that feed the [SAOL server](../server/README.md):

- `fetch.py` loads the observed flood from the June 2023 Kakhovka dam breach, so the dashboard and the phone app receive it as live server data instead of a file built into either app.
- `bridges.py` proposes bridge incidents where that flood water reached a bridge, for authorities to review.
- `frames.py` builds the flood forecast replay: frames after the breach, each with an AI forecast and the water observed.

## Flood extent (`fetch.py`)

`fetch.py`:
1. Downloads UNOSAT's public analysis of the event (FL20230606UKR, about 45 MB, once; kept in `floods/.cache/`, which git ignores).
2. Takes the **ICEYE radar flood extent of 7 June 2023**: new flood water, not the normal river, not field validated.
3. Cuts it to the Dnipro from the **Zaporizhzhia nuclear power plant to the Black Sea** (W 31.45, S 46.25, E 34.80, N 47.65).
4. Simplifies it by up to 20 m and drops pieces under 5,000 m². The result is about 0.6 MB and 518 km² of water; UNOSAT gives 521 km² for the whole layer.
5. Creates the flood area on the server, or replaces it if one with the same name exists. Rerunning it never duplicates.

The water runs from the Kakhovka dam to the Dnipro estuary. Above the dam there is none: the Kakhovka reservoir between the nuclear power plant and the dam drained rather than flooded.

## Run it

Python 3.10 or later. From the repository root:

```sh
python3 -m venv .venv && source .venv/bin/activate
python -m pip install -r requirements.txt
python floods/fetch.py                                   # server on http://localhost:8787
python floods/fetch.py --server https://<your-ngrok-address>
python floods/fetch.py --dry-run flood.geojson           # write the result, don't upload
```

The server must be running. Adding or replacing a flood area needs the authority key, which `fetch.py` reads from `SAOL_WRITE_KEY` or `server/.env`.

To use a different layer, date or area for the flood, edit the settings at the top of `fetch.py`: `LAYER`, `OBSERVED_AT`, `SOURCE` and `REGION`.

## Bridges the flood reached (`bridges.py`)

Checks OpenStreetMap road bridges against the flood areas on the server and files a **proposed** "Bridge closed" incident for each bridge the water reached:

- **High severity:** water over the deck.
- **Medium severity:** water within 50 m of either end, so the approach was flooded.

Proposals wait in the dashboard's **To review** list. Authorities confirm or dismiss each one, and phones only receive confirmed incidents.

```sh
python floods/bridges.py --dry-run           # list what would be proposed
python floods/bridges.py                     # add the proposals
python floods/bridges.py --include-estimates # also use AI flood estimates
python floods/bridges.py --include-minor     # also farm tracks and service roads
```

- **Grouping:** same-named pieces within 250 m count as one bridge. OpenStreetMap maps carriageways separately, and leaves gaps where spans are missing.
- **Reruns:** every run starts afresh. It removes the bridge incidents earlier runs filed, whether still proposed, confirmed or resolved, and proposes every affected bridge again, so they all come up for review each time. Incidents people added by hand are never touched. Each proposal records its OpenStreetMap ways (`osm:way/…`).
- **During the flood forecast replay:** each suggestion appears only once the replay's water has reached it (see [the server](../server/README.md#flood-forecast-replay)).
- **Between demos:** no rerun is needed. Every time the server starts, it puts all the suggestions back up for review, including confirmed and dismissed ones.
- **Limits:** this shows where water was, not damage. A bridge can stand in floodwater or fail without water around it. OpenStreetMap may also list bridges that no longer exist: on the Kakhovka data, the Antonivskyi and Darivka bridges, destroyed in 2022, come up as flooded. Every proposal says this in its description.

On the Kakhovka flood of 7 June 2023, about 20 of 75 road bridges were reached (the counts shift slightly as OpenStreetMap is edited).

Bridge data © OpenStreetMap contributors (ODbL).

## Flood forecast frames (`frames.py`)

Only the end of the flood is observed: the ICEYE extent of 7 June 2023, 37.2 hours after the breach (taken as 23:50 UTC on 5 June, 02:50 local time). `frames.py` works back from it to six frames, which the dashboard steps through (see [the dashboard](../web/README.md#flood-forecast-timeline)):

| Frame | +3 h | +6 h | +12 h | +18 h | +24 h | +37.2 h |
| --- | --- | --- | --- | --- | --- | --- |
| Share of the final area under water | 5% | 14% | 35% | 58% | 80% | 100% (the survey) |

- **Observed water (simulated, except the last frame).** The water travels from the dam on a 150 m grid: fast along the Dnipro channel and through land the survey shows flooded, eight times slower over dry land. Each frame keeps the part of the surveyed extent the water had reached.
- **AI forecast (simulated).** The same travel distances, distorted by a smooth field that is different for every frame, so the forecast runs ahead in some reaches and lags in others. It spills up to 160 m past the real water's edge in patches. It covers 76–99% of each frame's water.
- **Scores per frame.** `confidence`: the forecast's own confidence, 1 minus its average distortion of travel distance where it predicts water (85–92%). `coverage` and `falseAlarm`: measured against the frame's water (coverage 76–99%, false alarm 14–38%). The dashboard shows the confidence with the forecast and the measured scores after the reveal.
- **Layers sent to the server**, already cut against each other: `observed`, `forecast` (minus the previous frame's water: shown before the reveal) and `remainder` (minus this frame's water: shown after). The map never draws water twice.

```sh
python floods/frames.py                        # server on http://localhost:8787
python floods/frames.py --dry-run out/         # write frame_N.geojson files, don't upload
```

It reads the observed flood from the server, so run `fetch.py` first. It replaces all frames and ends a running replay. [`server/run.sh`](../server/run.sh) runs it on every server start, so each demo starts from the first frame. Edit `FRAMES` and the `FORECAST_*` settings at the top to change the frames or how wrong the forecast is. It needs `numpy`, `rasterio` and `shapely` from `requirements.txt`, and takes about 10 seconds.

These frames are a demonstration of forecast-then-observe, not a hydrodynamic model or a real forecast.

## Credit

Flood extent: UNOSAT / ICEYE, licensed CC BY-SA. The dashboard shows the credit from the flood area's `attribution`.
