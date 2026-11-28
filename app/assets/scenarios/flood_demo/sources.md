# Flood demo sources: Kherson (draft)

Prepared 2026-11-28. The files follow the data contract in [PLAN.md](../../../PLAN.md#data-handoff) and replace the temporary fixture used during app development.

## Context

The scenario is set in Kherson. The Kakhovka dam was destroyed on 6 June 2023 and the city flooded downstream. **The flood extent is observed satellite data. The start point, refuge, routes, bridge closure, and stage times are simulated.** They do not describe real events and are not evacuation guidance. Routes are decision support only; official emergency instructions take precedence.

The demo stays on the right bank (Kherson city). Kherson's Ostriv island has only one road exit (the Ostrivske highway bridge), so a road detour cannot be shown there. The demo bridge is the Pankrativskyi Bridge, which carries Robocha Street over Kolodiazna Street.

## Basemap

| Item | Value |
| --- | --- |
| Style | OpenFreeMap "Liberty", `https://tiles.openfreemap.org/styles/liberty` |
| Attribution | OpenFreeMap © OpenMapTiles Data from OpenStreetMap |
| Offline use | **Allowed.** Checked 2026-11-28 against the [OpenFreeMap terms](https://openfreemap.org/tos/). Apps may let users download areas for offline use if each download is at most 3,000 tiles and 50 MB, uses at most 4 parallel requests, and sends a unique User-Agent identifying the app. This region is about 38 vector tiles (zoom 12–14, the source's maximum; higher zooms are drawn from z14 data), roughly 3 MB. |
| Bounds | W 32.555, S 46.595, E 32.650, N 46.655 (about 7.3 × 6.7 km, including the flooded Ostriv and Korabel districts) |
| Zoom | 12–16 |

## Scenario features

| Feature ID | Kind | Origin | Simulated |
| --- | --- | --- | --- |
| `start-zabalka` | start | Chosen by the SAOL team; snapped to Zabalkivska Street by OSRM | Yes |
| `refuge-demo` | refuge | Chosen by the SAOL team; snapped to Svobody Square by OSRM. Not an official shelter. | Yes |
| `route-initial` | route | OSRM demo server (`router.project-osrm.org`), OSM data, retrieved 2026-11-28. About 2.6 km. Crosses the Pankrativskyi Bridge via Robocha Street. | Yes |
| `route-detour` | route | Same request, alternative route. About 2.7 km via Traktorna Street. Comes no closer than about 90 m to the bridge centre. | Yes |
| `closure-pankrativskyi` | closure | Point at the centre of the Pankrativskyi Bridge, OpenStreetMap way 320663666; the closure itself is invented | Yes |
| `flood-observed-iceye-20230607` | flood | UNOSAT product FL20230606UKR, layer `ICEYE_20230607_FloodExtent_KhersonskaOblast_UKR`. ICEYE radar acquisitions on 7 June 2023 at 12:18, 12:48 and 13:01 UTC; `observedAt` is set to the last one. The layer shows new flood water and excludes the normal river bed. It has not been field validated. The SAOL team clipped it to the bounds, dropped pieces under 600 m², and simplified it to about 5 m. | No |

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

## Checks done

- The initial route passes within about 28 m of the bridge centre and matches the bridge endpoints. The detour does neither.
- Neither route, nor the start point or refuge, is inside the observed flood extent. The nearest flood edge is about 1 km from both routes.
- All geometry is inside the map bounds.
