# Basemap sources: Kherson region

These basemaps are configured in [region.json](region.json) and can be saved on the phone for offline use. Their credits are shown on the map. Refuges and incidents come from the SAOL server and are credited to their source in the feature details.

## Road basemap

| Item | Value |
| --- | --- |
| Style | OpenFreeMap "Positron", `https://tiles.openfreemap.org/styles/positron` (a muted grey style, so the route and hazards stand out) |
| Attribution | OpenFreeMap © OpenMapTiles Data from OpenStreetMap |
| Offline use | **Allowed.** Checked 2026-11-28 against the [OpenFreeMap terms](https://openfreemap.org/tos/). Apps may let users download areas for offline use if each download is at most 3,000 tiles and 50 MB, uses at most 4 parallel requests, and sends a unique User-Agent identifying the app. The iOS app routes all map requests through `ios/Runner/MapNetworkProtocol.swift`, which sends an app User-Agent and runs at most 4 requests at once (measured peak: 4 in the simulator). This region is about 420 vector tiles (zoom 12–14, the source's maximum; higher zooms are drawn from z14 data). |
| Bounds | W 32.45, S 46.49, E 32.82, N 46.73 (about 28 × 27 km: Kherson city, Ostriv, Korabel, the left-bank floodplain opposite, and the Oleshky Sands forest where the fire replay's fire of 6 June 2023 burnt) |
| Zoom | 12–16 |

## Satellite basemap

| Item | Value |
| --- | --- |
| Imagery | EOxCloudless 2023 (Sentinel-2 cloudless mosaic), EPSG:3857 tiles from `tiles.maps.eox.at`, layer `s2cloudless-2023_3857` |
| Style | Bundled at `app/assets/map_styles/satellite.json`. The app loads it from `https://saol-assets.invalid/assets/map_styles/satellite.json`, a host that `MapNetworkProtocol.swift` answers from the app bundle, so MapLibre can show and download it like any HTTPS style. |
| Attribution | EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2023) |
| License | CC BY-NC-SA 4.0 for non-commercial use, checked 2026-11-28 against the [EOX license summary](https://cloudless.eox.at/documentation/license). Commercial use, including use by government agencies, needs an EOX commercial license. Fine for this hackathon prototype; revisit before any commercial or agency deployment. |
| Zoom | Tiles are requested up to zoom 14. The imagery is 10 m, and a z14 tile is about 6.6 m per pixel here, so z15 and above would only be upscaled copies. Higher map zooms stretch z14 tiles. About 400 tiles per download. |
| Offline use | EOX publishes no rate limits but returned HTTP 403 to a burst of about 700 z15 requests (the same tiles returned 200 moments later). Capping at z14 avoided this in three test downloads. For larger areas, ask EOX about bulk delivery (cloudless@eox.at). |
| Date | The 2023 mosaic is built from cloud-free 2023 scenes; it is not an image of any particular day, so it can show conditions before or after an event. |

## Satellite review: Copernicus Data Space Ecosystem

Checked 2026-11-28 with the team's CDSE account. CDSE is the infrastructure the CASSINI Hackathon provides.

| Item | Finding |
| --- | --- |
| Endpoint | Sentinel Hub WMTS, `https://sh.dataspace.copernicus.eu/ogc/wmts/<INSTANCE_ID>`, tile matrix set `PopularWebMercator256` or `PopularWebMercator512`. The instance ID acts as a key for the team's quota: keep it out of the repository (the scenario browser preview reads it from the ignored `app/assets/scenarios/flood_demo/preview/.env.local`). |
| Layer | Use `TRUE-COLOUR` with `STYLE=default`. The configuration's `TRUE-COLOR` layer has no style and returns an error. Add `SHOWLOGO=false`, or every tile carries a Copernicus logo. |
| Sharpness | Sentinel-2, 10 m: the same detail as EOxCloudless. **The provided infrastructure has no sharper imagery**, so it is no reason to replace EOxCloudless. |
| License | Copernicus Sentinel data is free and open, including commercial use and redistribution with "Contains modified Copernicus Sentinel data [year]". This is less restrictive than EOxCloudless (non-commercial only). |
| Quota | Free account: 10,000 requests and 10,000 processing units a month, 300 a minute. A 256-pixel tile costs 0.25 units. |
| Flood-date imagery | Sentinel-2 has two passes over Kherson in the week after the breach. 8 June 2023 is cloud-covered over the city. 13 June 2023 shows flood water on the floodplains but has scattered cloud, including near the west end of the route. A recent clear image (summer 2026) is cloud-free but shows no flood. |

Keep EOxCloudless 2023 for the prototype. Switch to CDSE if the non-commercial license becomes a problem, or if dated imagery of the flood is wanted (13 June 2023), accepting the cloud and the quota.

## Road graph for routing

| Item | Value |
| --- | --- |
| File | [roads.json](roads.json), built by `app/tool/build_road_graph.py` |
| Data | OpenStreetMap roads and paths a person on foot can use (no motorways), via the Overpass API, retrieved 2026-11-28 |
| Size | 57,803 nodes and 11,991 ways inside the region bounds, about 1.1 MB |
| License | © OpenStreetMap contributors, ODbL. The map's credit line shows it with every calculated route. |
| Rebuild | `python3 tool/build_road_graph.py` from `app/` downloads fresh data for the bounds in `region.json`. |
