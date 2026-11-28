# SAOL Flutter app plan

Build the civilian iPhone app for the iPhone 16 Pro Max. It shows refuges and incidents that authorities publish through the [SAOL server](../server/README.md) on a map of Kherson, tells the user the moment something changes, and keeps the last known data and the saved maps available in airplane mode.

## Current status

The app finds the SAOL server on the local network with Bonjour (`_saol._tcp`) and follows it to a new address if the laptop changes network. It syncs refuges, incidents, and flood areas: `GET /api/v1/updates?since=N` for changes since the last revision it saw, and `GET /api/v1/events` for instant notice of changes while online, with a 30-second poll as a fallback. Everything it receives is validated and saved on the phone, so an offline relaunch shows the last known data. Developers can set an address at build time with `--dart-define=SAOL_SERVER_URL=…` when Bonjour is blocked. Discovery and the observed flood from the server were checked on the simulator with no address given. Checked on the iPhone 17 Pro Max simulator against the real server over the local network: the first sync, an incident added on the server reaching the phone within seconds with a banner and pulsing marker, and a refuge status change.

The map keeps its earlier features: Map and Satellite basemaps that both download for offline use, the request handler in `ios/Runner/MapNetworkProtocol.swift` that sets an app User-Agent and runs at most four map requests at once, the compact monochrome overlays, the offline badge, the details cards, **How it works**, the recenter button, and the app icon. The exercise detour was verified after an airplane-mode relaunch on an iPhone 16 Pro Max. Switching between both basemaps during that offline session remains to be checked. [Basemap sources](assets/config/sources.md)

## Next tasks for Hleb

- [x] **Build the full-screen Flutter map** with safe-area overlays. Follow the [mobile design rules](DESIGN.md).
- [x] **Add the Map and Satellite control** with offline downloads for both basemaps.
- [x] **Connect to the SAOL server** and remove the bundled scenario from the app.
- [x] **Find the server automatically** and show flood areas from the server.
- [ ] **Verify on the iPhone.** Run the acceptance checks below on the iPhone 16 Pro Max with the server running on a laptop on the same Wi-Fi.
- [x] **Show supplied routes.** The opt-in Kherson exercise publishes an initial route and a simulated detour through the server. The app retains the last route offline.

## Data handoff

- **Region:** [region.json](assets/config/region.json) sets the region ID and name, the map bounds as `[west, south, east, north]`, the zoom range, and the basemaps. `basemapStyleUrl` and `satelliteStyleUrl` are HTTPS MapLibre style URLs; each needs its credit in `basemapAttribution` or `satelliteAttribution`. `basemapDownloadEnabled` lets the app save every configured basemap for offline use; set it only when each tile provider permits offline downloads.
- **Fixed location:** `simulatedLocation` in `region.json` (`{"position": [lon, lat], "label"}`, inside the bounds) stands in for GPS until the app reads the phone's position. It is set to Korabel, about 100 m from the observed 2023 flood edge. The app draws **You are here**, warns when flood water is within 500 m, and names the nearest open refuge. The map does not label it as simulated.
- **Routing on the phone:** [roads.json](assets/config/roads.json) is the walking road graph for the region (about 58k nodes, 1.1 MB), built from OpenStreetMap by `python3 tool/build_road_graph.py`. **Route here** on a refuge finds the shortest walking route from the user's position (or a server `start` point) in a background isolate (`lib/data/road_router.dart`). It never passes within 40 m of a closure or incident point or within 20 m of an incident line. It avoids flood and incident areas when any such route exists; otherwise it takes the route with the least distance through them (each metre in an area counts as 50) and says how much water it crosses. A refuge inside a hazard area gets no route. The route is recalculated whenever hazards change.
- **Bundled styles:** a style shipped with the app is addressed as `https://saol-assets.invalid/<asset path>`, for example `https://saol-assets.invalid/assets/map_styles/satellite.json`. The iOS app answers this host from its bundled assets, so the style works offline and can be downloaded like any other. Register the file in `pubspec.yaml`.
- **Server data:** the server sends GeoJSON features in the format in [server/README.md](../server/README.md#features-sent-to-phones). The app draws `refuge` (Point), `closure` (Point), `incident` (Point, LineString, or Polygon), and `flood` (Polygon or MultiPolygon, from the server's `floods` group), and reads `label`, `source`, `observedAt`, `updatedAt`, `simulated`, `status`, `severity`, `typeLabel`, `description`, and `capacity`. It hides incidents with `status: "resolved"` and greys out refuges that are `full` or `closed`. Times are ISO 8601 UTC. Positions are longitude then latitude.
- **Exercise:** `scenario` may supply a `start`, a `route` LineString with a `refugeId` and `distanceM`, and simulated or historical map features. Supply one active route at a time and include the superseded route ID in `deleted.scenario`. Set `estimated: true` on model output so details show **Estimate**. Unknown feature kinds are skipped.
- **Model estimates:** `estimates` supplies area features for the configured `regionId`, with `kind: "flood"` or `"fire"` and `estimated: true`. Show the acquisition date and attribution. Cache and remove them through the same revision and deletion flow as other features. Estimate areas do not trigger proximity warnings or block walking routes.

## App code layout

- `lib/main.dart` starts the app.
- `lib/data/region_config.dart` loads and validates the bundled region.
- `lib/data/map_feature.dart` validates one GeoJSON feature from the server.
- `lib/data/saol_api.dart` is the HTTP client for the server: changes since a revision and the live event stream.
- `lib/data/local_store.dart` holds the phone's copy of the data, applies changes and deletions, and saves it to a file.
- `lib/data/server_discovery.dart` and `ios/Runner/ServerDiscovery.swift` find the server with Bonjour.
- `lib/data/sync_controller.dart` keeps that copy in step with the server, finds and remembers the server address, and announces new changes.
- `lib/hazard_map/hazard_map_screen.dart` owns the panels, the new-update banner, and connectivity.
- `lib/hazard_map/hazard_map.dart` draws the features with MapLibre and manages offline basemaps.
- `lib/hazard_map/feature_details.dart`, `recent_changes.dart`, and `how_it_works.dart` are the sheets and panel rows. Update the statuses in **How it works** when a link in the system is verified.
- `ios/Runner/MapNetworkProtocol.swift` handles every MapLibre request: it serves bundled styles, sets the User-Agent, and limits parallel requests.
- `test/data/` tests parsing, saving, and syncing against a fake server shaped like the real one.

The browser preview and the opt-in server exercise both read the Kherson flood scenario in `assets/scenarios/flood_demo/`. The phone downloads the exercise from the server.

## Acceptance checks

- [ ] The map fills the iPhone screen. Controls stay in the safe areas, leave the map center clear, and keep the primary action visible without scrolling the main screen.
- [ ] On first launch on the same Wi-Fi as the server, the app connects with no setup. Refuges, incidents, and flood areas appear and the camera frames them.
- [ ] Adding, changing, resolving, and deleting a refuge or incident in the dashboard shows on the phone within a few seconds while online, with the banner for new changes.
- [ ] Switching between Map and Satellite keeps the camera and every marker. The active basemap has visible attribution. If Satellite is unavailable, the road map or plain background stays usable.
- [ ] A fresh install automatically downloads both basemaps on Wi-Fi and reports when they are ready.
- [ ] With airplane mode on and Wi-Fi off, force-close and relaunch. The basemaps still draw, the last refuges and incidents are shown, and the header says **Offline** with the time of the last data.
- [ ] Back online, the app catches up with changes made while it was offline, including deletions.
- [x] Publish the simulated bridge closure from the dashboard. The iPhone 16 Pro Max saved the detour and removed the initial route. The detour remained visible after force-closing and relaunching in airplane mode with Wi-Fi off.
- [ ] An offline launch without saved data or maps explains what is missing and stays usable.

## Follow-on work

Consider device location to show the nearest open refuge, on-demand routes from the server, and a foreground BLE connection to an ESP32 to show a live water reading as a point observation with its own source and timestamp. Kinéis carries field reports to the backend in the proposed architecture. See the [system architecture](../README.md).
