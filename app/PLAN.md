# SAOL Flutter prototype plan

Build a civilian-facing flood demo for the iPhone 16 Pro Max. Show one area, one demo refuge, and two prepared routes. Replaying a simulated bridge closure switches the route to a detour. After the map has been prepared on Wi-Fi, the app must reopen in airplane mode with the detour, hazard details, and timestamps intact.

## Current status

The Kherson scenario and browser preview are merged. The scenario combines an observed historical flood footprint with a simulated closure, refuge, routes, and replay times. Flutter loads the scenario, saves the active stage, and shows the road map behind edge controls. The full-screen layout was checked on the Pro Max simulator at standard and accessibility-medium text sizes. The map area now covers about 23 × 19 km of Kherson. Map and Satellite (EOxCloudless 2023 Sentinel-2 imagery) both display and both download for offline use with one **Download** action. The iOS app sends every map request through `ios/Runner/MapNetworkProtocol.swift`, which sets an app User-Agent and runs at most four requests at once; a simulator download peaked at four. The overlays use a compact monochrome theme on the muted OpenFreeMap Positron style. Replay draws the detour along its length, keeps the old route dashed, pulses the closure, shows a short hazard report banner, and vibrates. A legend chip identifies the observed flood. A timeline replaces the replay toggle, details open as cards with provenance chips, a **How it works** sheet tags each part of the system as working, observed, simulated, or in development, a recenter button frames the whole route, the app has its own icon and black launch screen, and a white badge shows when the phone is offline (via `connectivity_plus`, which reports network interfaces, not internet reachability). Downloads, satellite mode, and replay were checked on the iPhone 17 Pro Max simulator. Airplane-mode checks on a physical iPhone are still pending. [Scenario sources](assets/scenarios/flood_demo/sources.md)

## Next tasks for Hleb

- [x] **Build the full-screen Flutter map.** The edge-to-edge map and safe-area overlays replace the scrolling screen. The route, refuge, and replay action were visible at both simulator text sizes. Follow the [mobile design rules](DESIGN.md).
- [x] **Add the Map and Satellite control.** Satellite uses the bundled EOxCloudless style. The camera, route, refuge, and hazard overlays stay in place when switching, and the credit line follows the active basemap. Replace the imagery if Emin hands over a sharper source that permits offline use.
- [ ] **Verify offline downloads on the iPhone.** Downloads are enabled and meet the [OpenFreeMap terms](https://openfreemap.org/tos/): at most 3,000 tiles and 50 MB per download, at most four parallel requests, and an app-identifying User-Agent. Run the acceptance checks below on the iPhone 16 Pro Max, including airplane mode for both basemaps.

## Next tasks for Emin

- [ ] **Review the two basemaps.** Hleb added OpenFreeMap and EOxCloudless 2023 and recorded them in `sources.md`. EOxCloudless is 10 m imagery under a non-commercial license. If the provided infrastructure has sharper imagery that permits offline use, record its coverage, zoom range, attribution, and license, and hand over its tile URL.
- [x] **Finish the Kherson demo handoff.** Record the expected bridge crossing and detour, how to identify the observed UNOSAT / ICEYE footprint, and which inputs are simulated. Add a short walkthrough for Map → Satellite → replay → airplane-mode relaunch using the same assets as Flutter. Update the [app setup guide](README.md) to describe the Kherson scenario.
- [ ] **Get an example from Ady.** Agree on one sample suggested route and one detected hazard using the existing GeoJSON feature properties where possible. Record their source and timestamp and how to label the hazard as an estimate. Give Hleb the sample payload and expected display. The Kherson replay is available for the rehearsal while the AI integration is in progress.

Hleb can build the layout and mode control while Emin confirms imagery access and prepares the sample data. Integrate the agreed basemaps first, then rehearse the full flow together.

## Data handoff

- `scenario.json` defines the scenario ID and schema version, title, public road basemap style URL, map bounds, supported zoom range, and two stages, `initial` and `closure`. Each stage lists the visible feature IDs, its active route ID, and the scenario update time in ISO 8601 UTC. Set optional `satelliteStyleUrl` to an HTTPS MapLibre style URL for the same area and zoom range. The app keeps the road map available when this field is absent.
- Each basemap style needs its credit: `basemapAttribution` for the road map and `satelliteAttribution` for satellite. The app shows the active one in a small line above the route panel.
- A style bundled with the app is addressed as `https://saol-assets.invalid/<asset path>`, for example `https://saol-assets.invalid/assets/map_styles/satellite.json`. The iOS app answers this host from its bundled assets, so the style works offline and can be downloaded like any other. Register the file in `pubspec.yaml`.
- `features.geojson` is one GeoJSON FeatureCollection. Give each feature a stable ID and properties for `kind`, `label`, `source`, and `observedAt` in ISO 8601 UTC when known. Set `simulated` to true or false where known; the details show **Simulated** or **Observed**. Set `estimated` to true for model output such as AI-detected hazards; the details show **Estimate**. Routes may add `distanceM`; the app shows it with a walking-time estimate (80 m per minute) and the extra distance of the detour. Include a scenario start point, a demo refuge, both route lines, a bridge closure feature, and a flood footprint. Use longitude then latitude.
- Set optional `dataAttribution` in `scenario.json` to the credit that the hazard data's license requires. The app shows it on the map in every basemap mode while a flood feature is visible.
- `sources.md` records where the basemap and scenario inputs came from, their attribution, and which features were simulated. The basemap provider must permit offline downloads. [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/)

Use `start`, `refuge`, and `closure` for points, `route` for line strings, and `flood` for polygons or multipolygons. The optional `context` kind draws schematic lines. Bounds use `[west, south, east, north]`. Set `basemapStyleUrl` to `null` for a schematic-only scenario or to an HTTPS style URL for a road basemap.

`basemapDownloadEnabled` lets the app download every configured basemap for the scenario bounds and zoom range. Set it only when each tile provider permits offline downloads. The app can still open an existing downloaded region for the same style and area.

## Prototype code layout

- `lib/main.dart` starts the app and opens the flood demo.
- `lib/flood_demo/flood_demo_screen.dart` owns the active stage, replay and reset actions, and status UI.
- `lib/flood_demo/flood_demo_map.dart` renders the active stage and handles offline map preparation.
- `ios/Runner/MapNetworkProtocol.swift` handles every MapLibre request: it serves bundled styles, sets the User-Agent, and limits parallel requests.
- `lib/flood_demo/feature_details.dart` shows the details cards for map features.
- `lib/flood_demo/how_it_works.dart` explains the system path, from field sensor to phone, with an honest status for each step. Update its statuses when a link is verified.
- `lib/flood_demo/replay_timeline.dart` draws the replay timeline in the route panel.
- `lib/flood_demo/flood_stage_store.dart` saves the replay stage per scenario so a relaunch restores it.
- `lib/flood_demo/flood_scenario.dart` loads and validates the bundled files, then resolves the visible features and active route. Keep this logic independent of map widgets so `test/` can check parsing and route selection directly.

## Acceptance checks

- [ ] The map fills the iPhone screen. Controls stay in the safe areas, leave the map center clear, and keep the primary action visible without scrolling the main screen.
- [ ] Switching between Map and Satellite preserves the camera, route, refuge, and hazard overlays. The active basemap has visible attribution. If Satellite is unavailable, the road map or schematic stays usable.
- [ ] A fresh install can download the demo area on Wi-Fi. The map has attribution and shows the initial route, demo refuge, and scenario start point.
- [ ] Replaying the update visibly marks the simulated closure, selects the detour, and shows the correct feature source and time.
- [ ] With airplane mode on and Wi-Fi off, force-close and relaunch. The basemap still draws across the supported area and zoom range. The detour, refuge, and update time match the last loaded stage.
- [ ] Reset the demo while disconnected. The initial route returns and the downloaded basemap still draws.
- [ ] An offline launch without a downloaded map explains the missing basemap while keeping the refuge and route summary readable.

## Follow-on work

After the baseline passes on the iPhone, consider device location or a foreground BLE connection to an ESP32. Show a live water reading as a point observation with its own source and timestamp. Route changes in the baseline come from the replayed closure. Kinéis carries field reports to the backend in the proposed architecture. Sending fresh updates from that backend to an offline phone is a separate integration. See the [system architecture](../README.md).
