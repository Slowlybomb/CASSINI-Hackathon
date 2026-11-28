# SAOL Flutter prototype plan

Build a civilian-facing flood demo for the iPhone 16 Pro Max. Show one area, one demo refuge, and two prepared routes. Replaying a simulated bridge closure switches the route to a detour. After the map has been prepared on Wi-Fi, the app must reopen in airplane mode with the detour, hazard details, and timestamps intact.

## Current status

The Kherson scenario and browser preview are merged. The scenario combines an observed historical flood footprint with a simulated closure, refuge, routes, and replay times. Flutter loads the scenario, saves the active stage, and shows the road map behind edge controls. The full-screen layout was checked on the Pro Max simulator at standard and accessibility-medium text sizes. Satellite imagery in Flutter awaits the approved style. Native map downloads and the physical iPhone rehearsal still need verification. [Scenario sources](assets/scenarios/flood_demo/sources.md)

## Next tasks for Hleb

- [x] **Build the full-screen Flutter map.** The edge-to-edge map and safe-area overlays replace the scrolling screen. The route, refuge, and replay action were visible at both simulator text sizes. Follow the [mobile design rules](DESIGN.md).
- [ ] **Add the Map and Satellite control.** Build the control and unavailable state using the existing Kherson scenario. When Emin hands over the satellite style, wire it into MapLibre. Keep the camera, active route, refuge, and hazard overlays in place when switching modes. Show attribution for the active basemap.
- [ ] **Verify offline downloads and the iPhone build.** Check that the iOS download path can meet the provider's limits before enabling downloads. OpenFreeMap requires at most 3,000 tiles and 50 MB per download, at most four parallel requests, and an app-identifying User-Agent. Check the road map first and keep the schematic and route available when a basemap is missing. Run the acceptance checks below on the iPhone 16 Pro Max. [OpenFreeMap terms](https://openfreemap.org/tos/)

## Next tasks for Emin

- [ ] **Hand over the two basemaps.** Confirm the road and satellite styles or tile endpoints available through the provided infrastructure. Record the Kherson coverage, usable zoom range, attribution, and online and offline permissions for each in `sources.md`. Verify the satellite layer at the route's demo zoom in the preview. Flag any online-only imagery so Hleb can implement the offline fallback.
- [x] **Finish the Kherson demo handoff.** Record the expected bridge crossing and detour, how to identify the observed UNOSAT / ICEYE footprint, and which inputs are simulated. Add a short walkthrough for Map → Satellite → replay → airplane-mode relaunch using the same assets as Flutter. Update the [app setup guide](README.md) to describe the Kherson scenario.
- [ ] **Get an example from Ady.** Agree on one sample suggested route and one detected hazard using the existing GeoJSON feature properties where possible. Record their source and timestamp and how to label the hazard as an estimate. Give Hleb the sample payload and expected display. The Kherson replay is available for the rehearsal while the AI integration is in progress.

Hleb can build the layout and mode control while Emin confirms imagery access and prepares the sample data. Integrate the agreed basemaps first, then rehearse the full flow together.

## Data handoff

- `scenario.json` defines the scenario ID and schema version, title, public road basemap style URL, map bounds, supported zoom range, and two stages, `initial` and `closure`. Each stage lists the visible feature IDs, its active route ID, and the scenario update time in ISO 8601 UTC. Set optional `satelliteStyleUrl` to the approved HTTPS MapLibre style URL for the same area and zoom range. The app keeps the road map available when this field is absent.
- `features.geojson` is one GeoJSON FeatureCollection. Give each feature a stable ID and properties for `kind`, `label`, `source`, and `observedAt` in ISO 8601 UTC when known. Include a scenario start point, a demo refuge, both route lines, a bridge closure feature, and a flood footprint. Use longitude then latitude.
- `sources.md` records where the basemap and scenario inputs came from, their attribution, and which features were simulated. The basemap provider must permit offline downloads. [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/)

Use `start`, `refuge`, and `closure` for points, `route` for line strings, and `flood` for polygons or multipolygons. The optional `context` kind draws schematic lines. Bounds use `[west, south, east, north]`. Set `basemapStyleUrl` to `null` for a schematic-only scenario or to an HTTPS style URL for a road basemap.

The app displays the configured road style online. Set `basemapDownloadEnabled` only after verifying that the tile provider permits downloads and the native client meets its limits. The app can still open an existing downloaded region for the same style and area.

## Prototype code layout

- `lib/main.dart` starts the app and opens the flood demo.
- `lib/flood_demo/flood_demo_screen.dart` owns the active stage, replay and reset actions, and status UI.
- `lib/flood_demo/flood_demo_map.dart` renders the active stage and handles offline map preparation.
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
