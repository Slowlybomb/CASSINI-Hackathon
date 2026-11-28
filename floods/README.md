# Flood extent fetcher

Loads the observed flood from the June 2023 Kakhovka dam breach into the [SAOL server](../server/README.md), so the dashboard and the phone app receive it as live server data instead of a file built into either app.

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

To use a different layer, date or area, edit the settings at the top of `fetch.py`: `LAYER`, `OBSERVED_AT`, `SOURCE` and `REGION`.

## Credit

Flood extent: UNOSAT / ICEYE, licensed CC BY-SA. The dashboard shows the credit from the flood area's `attribution`.
