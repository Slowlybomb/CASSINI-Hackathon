# Flood tools

Two scripts that feed the [SAOL server](../server/README.md):

- `fetch.py` loads the observed flood from the June 2023 Kakhovka dam breach, so the dashboard and the phone app receive it as live server data instead of a file built into either app.
- `bridges.py` proposes bridge incidents where that flood water reached a bridge, for authorities to review.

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
- **Between demos:** no rerun is needed. Every time the server starts, it puts all the suggestions back up for review, including confirmed and dismissed ones.
- **Limits:** this shows where water was, not damage. A bridge can stand in floodwater or fail without water around it. OpenStreetMap may also list bridges that no longer exist: on the Kakhovka data, the Antonivskyi and Darivka bridges, destroyed in 2022, come up as flooded. Every proposal says this in its description.

On the Kakhovka flood of 7 June 2023, about 20 of 75 road bridges were reached (the counts shift slightly as OpenStreetMap is edited).

Bridge data © OpenStreetMap contributors (ODbL).

## Credit

Flood extent: UNOSAT / ICEYE, licensed CC BY-SA. The dashboard shows the credit from the flood area's `attribution`.
