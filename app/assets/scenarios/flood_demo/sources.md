# Flood scenario sources: Kherson

Prepared 2026-11-28. The files follow the data contract in [PLAN.md](../../../PLAN.md#data-handoff) and replace the temporary fixture used during app development.

## Context

The scenario is set in Kherson. The Kakhovka dam was destroyed on 6 June 2023 and the city flooded downstream. **The flood extent is observed satellite data. The start point, refuge, routes, bridge closure, and stage times are simulated.** They do not describe real events and are not evacuation guidance. Routes are decision support only; official emergency instructions take precedence.

The demo stays on the right bank (Kherson city). Kherson's Ostriv island has only one road exit (the Ostrivske highway bridge), so a road detour cannot be shown there. The demo bridge is the Pankrativskyi Bridge, which carries Robocha Street over Kolodiazna Street.

## Basemap

| Item | Value |
| --- | --- |
| Style | OpenFreeMap "Positron", `https://tiles.openfreemap.org/styles/positron` (a muted grey style, so the route and hazards stand out) |
| Attribution | OpenFreeMap © OpenMapTiles Data from OpenStreetMap |
| Offline use | **Allowed.** Checked 2026-11-28 against the [OpenFreeMap terms](https://openfreemap.org/tos/). Apps may let users download areas for offline use if each download is at most 3,000 tiles and 50 MB, uses at most 4 parallel requests, and sends a unique User-Agent identifying the app. The iOS app routes all map requests through `ios/Runner/MapNetworkProtocol.swift`, which sends an app User-Agent and runs at most 4 requests at once (measured peak: 4 in the simulator). This region is about 240 vector tiles (zoom 12–14, the source's maximum; higher zooms are drawn from z14 data). |
| Bounds | W 32.45, S 46.56, E 32.75, N 46.73 (about 23 × 19 km: Kherson city, Ostriv, Korabel and the left-bank floodplain opposite) |
| Zoom | 12–16 |

## Satellite basemap

| Item | Value |
| --- | --- |
| Imagery | EOxCloudless 2023 (Sentinel-2 cloudless mosaic), EPSG:3857 tiles from `tiles.maps.eox.at`, layer `s2cloudless-2023_3857` |
| Style | Bundled at `app/assets/map_styles/satellite.json`. The app loads it from `https://saol-assets.invalid/assets/map_styles/satellite.json`, a host that `MapNetworkProtocol.swift` answers from the app bundle, so MapLibre can show and download it like any HTTPS style. |
| Attribution | EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2023) |
| License | CC BY-NC-SA 4.0 for non-commercial use, checked 2026-11-28 against the [EOX license summary](https://cloudless.eox.at/documentation/license). Commercial use, including use by government agencies, needs an EOX commercial license. Fine for this hackathon prototype; revisit before any commercial or agency deployment. |
| Zoom | Tiles are requested up to zoom 14. The imagery is 10 m, and a z14 tile is about 6.6 m per pixel here, so z15 and above would only be upscaled copies. Higher map zooms stretch z14 tiles. About 230 tiles per download. |
| Offline use | EOX publishes no rate limits but returned HTTP 403 to a burst of about 700 z15 requests (the same tiles returned 200 moments later). Capping at z14 avoided this in three test downloads. For larger areas, ask EOX about bulk delivery (cloudless@eox.at). |
| Date | The 2023 mosaic is built from cloud-free 2023 scenes; it is not an image of the flood day. The observed flood extent comes from the UNOSAT layer below. |

## Satellite review: Copernicus Data Space Ecosystem

Checked 2026-11-28 with the team's CDSE account. CDSE is the infrastructure the CASSINI Hackathon provides.

| Item | Finding |
| --- | --- |
| Endpoint | Sentinel Hub WMTS, `https://sh.dataspace.copernicus.eu/ogc/wmts/<INSTANCE_ID>`, tile matrix set `PopularWebMercator256` or `PopularWebMercator512`. The instance ID acts as a key for the team's quota: keep it out of the repository (the browser preview reads it from the ignored `preview/.env.local`). |
| Layer | Use `TRUE-COLOUR` with `STYLE=default`. The configuration's `TRUE-COLOR` layer has no style and returns an error. Add `SHOWLOGO=false`, or every tile carries a Copernicus logo. |
| Sharpness | Sentinel-2, 10 m: the same detail as EOxCloudless. **The provided infrastructure has no sharper imagery**, so it is no reason to replace EOxCloudless. |
| License | Copernicus Sentinel data is free and open, including commercial use and redistribution with "Contains modified Copernicus Sentinel data [year]". This is less restrictive than EOxCloudless (non-commercial only). |
| Quota | Free account: 10,000 requests and 10,000 processing units a month, 300 a minute. A 256-pixel tile costs 0.25 units. |
| Flood-date imagery | Sentinel-2 has two passes over Kherson in the week after the breach. 8 June 2023 is cloud-covered over the city. 13 June 2023 shows flood water on the floodplains but has scattered cloud, including near the west end of the route. A recent clear image (summer 2026) is cloud-free but shows no flood. |

Keep EOxCloudless 2023 for the prototype. Switch to CDSE if the non-commercial license becomes a problem, or if dated imagery of the flood is wanted (13 June 2023), accepting the cloud and the quota.

## Scenario features

| Feature ID | Kind | Origin | Simulated |
| --- | --- | --- | --- |
| `start-zabalka` | start | Chosen by the SAOL team; snapped to Zabalkivska Street by OSRM | Yes |
| `refuge-demo` | refuge | Chosen by the SAOL team; snapped to Svobody Square by OSRM. Not an official shelter. | Yes |
| `route-initial` | route | OSRM demo server (`router.project-osrm.org`), OSM data, retrieved 2026-11-28. About 2.6 km. Crosses the Pankrativskyi Bridge via Robocha Street. | Yes |
| `route-detour` | route | Same request, alternative route. About 2.7 km via Traktorna Street. Comes no closer than about 90 m to the bridge centre. | Yes |
| `closure-pankrativskyi` | closure | Point at the centre of the Pankrativskyi Bridge, OpenStreetMap way 320663666; the closure itself is invented | Yes |
| `flood-observed-iceye-20230607` | flood | UNOSAT product FL20230606UKR, layer `ICEYE_20230607_FloodExtent_KhersonskaOblast_UKR`. ICEYE radar acquisitions on 7 June 2023 at 12:18, 12:48 and 13:01 UTC; `observedAt` is set to the last one. The layer shows new flood water and excludes the normal river bed. It has not been field validated. The SAOL team clipped it to the bounds, dropped pieces under 600 m², and simplified it to about 8 m (re-clipped 2026-11-28 when the bounds grew). | No |

Map data © OpenStreetMap contributors, available under the ODbL.

Stage times (`2023-06-07T14:00:00Z` initial, `2023-06-07T16:30:00Z` closure) are invented. They come shortly after the flood observation so the scenario reads in order.

Flood data source: [UNOSAT on HDX](https://data.humdata.org/dataset/5096e981-2c00-437f-aae8-33b4e95e8ba2), archive `FL20230606UKR_SHP.zip`, downloaded 2026-11-28, licensed CC BY-SA. In the app, credit "UNOSAT / ICEYE". The clipped footprint is a derivative work, so it stays under CC BY-SA.

## Other flood layers in the same archive

The UNOSAT archive also holds other dates and sensors, in case a different moment suits the demo better:
- Sentinel-2, 8 June
- a combined maximum extent for 6–9 June
- Sentinel-1, 21 June, after the water had largely receded
- WorldView-3, 17 June, Kherson city only

There is no public Copernicus EMS activation for this event; the earlier note citing EMSR667 was wrong, as that code is a wildfire in Spain.

## Expected results

Use these to check the app against the bundled files. Times are in UTC; Kherson was on UTC+3 in June 2023.

| | Before replay (`initial`) | After replay (`closure`) |
| --- | --- | --- |
| Active route | `route-initial`, "Initial route via Pankrativskyi Bridge", about 2.6 km | `route-detour`, "Detour avoiding Pankrativskyi Bridge", about 2.7 km |
| Path | From the starting point on Zabalkivska Street, east along Robocha Street, **over the Pankrativskyi Bridge**, to the refuge at Svobody Square | Same start and refuge, via Traktorna Street. It passes no closer than about 90 m to the bridge |
| Closure | Not shown | **Simulated closure** on the Pankrativskyi Bridge, on the line of the initial route |
| Stage time | 7 June 2023, 14:00 UTC | 7 June 2023, 16:30 UTC |
| Route note | "2.6 km · ~33 min walk" | "2.7 km · ~34 min walk · +90 m to avoid the closure", and a **New hazard report** banner for about seven seconds |

The refuge, starting point and flood footprint are the same in both stages.

**Identifying the observed flood footprint:** it is the only feature that is not simulated. It shows as blue areas in both map modes: Ostriv island, the Korabel district, the low riverbank and the left-bank floodplain, about 142 km² inside the bounds and about 1 km from the nearest route. Its details show "Observed flood water, 7 June 2023 (ICEYE via UNOSAT)", the UNOSAT source, and observation time 7 June 2023, 13:01 UTC. The credit line shows "Flood extent: UNOSAT / ICEYE, CC BY-SA".

**Simulated inputs:** the starting point, refuge, both routes, the bridge closure and both stage times. Everything except the flood footprint and the basemaps.

## Checks done

- The initial route passes within about 28 m of the bridge centre and matches the bridge endpoints. The detour does neither.
- Neither route, nor the start point or refuge, is inside the observed flood extent. The nearest flood edge is about 1 km from both routes.
- All geometry is inside the map bounds (checked by `test/flood_scenario_test.dart`).
