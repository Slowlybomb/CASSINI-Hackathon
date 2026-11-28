# Flood scenario sources: Kherson

This scenario feeds the browser preview only. The app no longer bundles it; refuges and incidents come from the SAOL server.

Prepared 2026-11-28. The files follow the data contract in [PLAN.md](../../../PLAN.md#data-handoff) and replace the temporary fixture used during app development.

## Context

The scenario is set in Kherson. The Kakhovka dam was destroyed on 6 June 2023 and the city flooded downstream. **The flood extent is observed satellite data. The start point, refuge, routes, bridge closure, and stage times are simulated.** They do not describe real events and are not evacuation guidance. Routes are decision support only; official emergency instructions take precedence.

The demo stays on the right bank (Kherson city). Kherson's Ostriv island has only one road exit (the Ostrivske highway bridge), so a road detour cannot be shown there. The demo bridge is the Pankrativskyi Bridge, which carries Robocha Street over Kolodiazna Street.

## Basemaps

The road and satellite basemaps are documented with the app's region settings in [app/assets/config/sources.md](../../config/sources.md).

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
