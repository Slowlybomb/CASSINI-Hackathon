# Flood demo sources: Kherson

Prepared 2026-11-28. The files follow the data contract in [PLAN.md](../../../PLAN.md#data-handoff) and replace the temporary fixture used during app development.

## Context

The scenario is set in Kherson. The Kakhovka dam was destroyed on 6 June 2023 and the city flooded downstream. **The flood extent is observed satellite data. The start point, refuge, routes, bridge closure, and stage times are simulated.** They do not describe real events and are not evacuation guidance. Routes are decision support only; official emergency instructions take precedence.

The demo stays on the right bank (Kherson city). Kherson's Ostriv island has only one road exit (the Ostrivske highway bridge), so a road detour cannot be shown there. The demo bridge is the Pankrativskyi Bridge, which carries Robocha Street over Kolodiazna Street.

## Basemaps

Checked 2026-11-28. The app offers **Map** (default) and **Satellite**. The CASSINI Hackathon provides the [Copernicus Data Space Ecosystem](https://dataspace.copernicus.eu/) (CDSE) as its data and cloud infrastructure, but it names no road-map provider, so the road map comes from OpenFreeMap.

| | Map | Satellite |
| --- | --- | --- |
| Provider | OpenFreeMap, "Liberty" style | Copernicus Sentinel-2 true colour through the CDSE Sentinel Hub WMTS |
| Endpoint | `https://tiles.openfreemap.org/styles/liberty` (vector style) | `https://sh.dataspace.copernicus.eu/ogc/wmts/<INSTANCE_ID>` with a true-colour layer configured in the instance. **Not set up yet.** It needs a CDSE account and a configuration instance. |
| Kherson coverage | Full. OpenStreetMap streets, buildings and water across the bounds | Full. Sentinel-2 covers Kherson every few days; choose the date with the WMTS `TIME` parameter. |
| Usable zoom | 12–16. Vector data stops at zoom 14 and higher zooms are drawn from it, so streets stay sharp. | 12–14 in MapLibre terms (Sentinel-2 is 10 m per pixel). Too blurred at 15–16 to identify streets or the bridge, so set the raster source's `maxzoom` so tiles past that level aren't requested. |
| Attribution | "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" (MapLibre adds it from the style) | "Contains modified Copernicus Sentinel data 2023" (use the image year) |
| Online use | Allowed, no API key, no request limit | Allowed with a free CDSE account: 10,000 requests and 10,000 processing units a month, 300 a minute. A 256-pixel true-colour tile costs 0.25 processing units. |
| Offline use | **Allowed** by the [OpenFreeMap terms](https://openfreemap.org/tos/): at most 3,000 tiles and 50 MB per download, at most 4 parallel requests, and a User-Agent identifying the app. This region is about 38 vector tiles, roughly 3 MB. | **Allowed by the data licence.** Copernicus Sentinel data is free and open, including redistribution with attribution. The limit is quota: a download of this region up to zoom 14 is under 50 tiles, about 10 processing units. |
| Secrets | None | The instance ID works like an API key: anyone with it uses the team's quota. Keep it out of the repository and pass it to the app at build time, for example with `--dart-define`. |

Bounds: W 32.555, S 46.595, E 32.650, N 46.655 (about 7.3 × 6.7 km, including the flooded Ostriv and Korabel districts). Zoom 12–16.

**Satellite fallback:** until the CDSE instance exists, Satellite is unavailable and the app should keep the road map. If Satellite is enabled before its offline tiles are downloaded, it is online-only, and the app should fall back to the road map when disconnected.

**Imagery date (to decide):** the CDSE layer can show the flood itself with `TIME=2023-06-08` (UNOSAT used the Sentinel-2 image from that day), or a recent clear image. Check that 8 June 2023 is cloud-free over the bounds in Copernicus Browser before choosing it.

### Preview-only imagery

The browser preview also offers these. Neither may be used in the app's offline map without further permission.

| Imagery | Use | Why preview only |
| --- | --- | --- |
| Esri World Imagery | Sharp aerial photos up to zoom 19; individual houses are visible at zoom 16 | Not provided infrastructure, and Esri's terms are not checked for offline storage |
| EOX Sentinel-2 cloudless 2024 | Same 10 m Sentinel-2 detail as CDSE, ready without an account | Free only for non-commercial use, and EOX's terms do not address offline storage (CC BY-NC-SA 4.0) |

Checked at the demo zoom (zoom 14–15, the route fitted to the screen) on tiles over the Pankrativskyi Bridge: Sentinel-2 shows districts, blocks and the river at zoom 14 but is too blurred to make out the bridge or streets at zoom 15–16. Esri is sharp at every demo zoom.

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

## Expected demo results

Use these to check the app against the bundled files. Times are in UTC; Kherson was on UTC+3 in June 2023.

| | Before replay (`initial`) | After replay (`closure`) |
| --- | --- | --- |
| Active route | `route-initial`, "Initial route via Pankrativskyi Bridge", about 2.6 km | `route-detour`, "Detour avoiding Pankrativskyi Bridge", about 2.7 km |
| Path | From the **Demo starting point** on Zabalkivska Street, east along Robocha Street, **over the Pankrativskyi Bridge**, to the refuge at Svobody Square | Same start and refuge, but via Traktorna Street. It passes no closer than about 90 m to the bridge |
| Closure | Not shown | **Simulated closure** marker on the Pankrativskyi Bridge, on the line of the initial route |
| Update time | 7 June 2023, 14:00 UTC | 7 June 2023, 16:30 UTC |
| Status line | — | "Detour avoids the simulated bridge closure." |

The refuge, start point and flood footprint are the same in both stages.

**Identifying the observed flood footprint:** it is the only feature that is not simulated. It shows as blue areas south of both routes: Ostriv island, the Korabel district and the low riverbank, about 17 km² inside the bounds and about 1 km from the nearest route. Its details show "Observed flood water, 7 June 2023 (ICEYE via UNOSAT)", the UNOSAT source, and observation time 7 June 2023, 13:01 UTC. Credit it as "UNOSAT / ICEYE".

**Simulated inputs:** the start point, refuge, both routes, the bridge closure and both update times. Everything except the flood footprint and the basemaps.

## Checks done

- The initial route passes within about 28 m of the bridge centre and matches the bridge endpoints. The detour does neither.
- Neither route, nor the start point or refuge, is inside the observed flood extent. The nearest flood edge is about 1 km from both routes.
- All geometry is inside the map bounds.
