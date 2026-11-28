# SAOL Flutter prototype plan

Build a civilian-facing flood demo for the iPhone 16 Pro Max. Show one area, one demo refuge, and two prepared routes. Replaying a simulated bridge closure switches the route to a detour. After the map has been prepared on Wi-Fi, the app must reopen in airplane mode with the detour, hazard details, and timestamps intact.

## Work split

| Owner | Deliverables |
| --- | --- |
| **Hleb** | Scaffold the Flutter iOS app, own Xcode signing and the first device build, integrate MapLibre and the offline region, and implement the map screen, replay controls, and local replay state. Run the final demo on the iPhone. |
| **Emin** | Choose the demo area and offline-compatible basemap style, prepare the scenario assets and map attribution, and check that the initial route crosses the demo bridge and the detour avoids the simulated closure. Write the demo walkthrough and supply the expected results for the acceptance checks. |
| **Together** | Agree on the data contract and area bounds first. Once Emin's assets are ready, load them into Hleb's app and rehearse from a fresh install through a disconnected relaunch. |

Hleb can start with a tiny synthetic fixture while Emin prepares the actual demo assets. Hleb owns the temporary fixture. Emin owns the final files in `assets/scenarios/flood_demo/` once the contract is agreed. Emin can use a historical Copernicus flood footprint if suitable data is available, with the date and attribution visible. A synthetic footprint is enough to complete the baseline demo. [Copernicus Sentinel-1 example](https://documentation.dataspace.copernicus.eu/APIs/openEO/openeo-community-examples/python/50_thematic-notebooks/flood-mapping/flood-sar.html)

## Data handoff

- `scenario.json` defines the scenario ID and schema version, title, public basemap style URL, map bounds, supported zoom range, and two stages, `initial` and `closure`. Each stage lists the visible feature IDs, its active route ID, and the scenario update time in ISO 8601 UTC.
- `features.geojson` is one GeoJSON FeatureCollection. Give each feature a stable ID and properties for `kind`, `label`, `source`, and `observedAt` in ISO 8601 UTC when known. Include a scenario start point, a demo refuge, both route lines, a bridge closure feature, and a flood footprint. Use longitude then latitude.
- `sources.md` records where the basemap and scenario inputs came from, their attribution, and which features were simulated. The basemap provider must permit offline downloads. [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/)

Use `start`, `refuge`, and `closure` for points, `route` for line strings, and `flood` for polygons or multipolygons. The optional `context` kind draws schematic lines. Bounds use `[west, south, east, north]`. Set `basemapStyleUrl` to `null` for schematic-only development or to an HTTPS style URL for a downloadable basemap.

## Prototype code layout

- `lib/main.dart` starts the app and opens the flood demo.
- `lib/flood_demo/flood_demo_screen.dart` owns the active stage, replay and reset actions, and status UI.
- `lib/flood_demo/flood_demo_map.dart` renders the active stage and handles offline map preparation.
- `lib/flood_demo/flood_scenario.dart` loads and validates the bundled files, then resolves the visible features and active route. Keep this logic independent of map widgets so `test/` can check parsing and route selection directly.

## Implementation order

1. **Prove iOS and offline tiles first.** From `app/`, scaffold with `flutter create --project-name saol --platforms=ios .`. Use the `maplibre` Dart package and commit the resulting dependency lockfile. Once Emin provides the style and bounds, use MapLibre's `OfflineManager` to download one bounded region at a small zoom range. Show when the download is complete and give the user a retry action if it fails. Before building the full UI, verify the same style renders after force-closing and reopening on the iPhone in airplane mode with Wi-Fi off. [Flutter iOS setup](https://docs.flutter.dev/platform-integration/ios/setup) · [MapLibre offline regions](https://maplibre.org/flutter-maplibre/docs/offline/)
2. **Build the flood flow.** Load the scenario from Flutter assets and render the refuge, hazards, and active route. Label the screen **Flood demo** and make source and time available when a feature is selected. **Replay flood update** activates the closure and the prepared detour together. Store the active stage locally and restore it on launch. **Reset demo** restores the initial stage and keeps the downloaded map.
3. **Handle offline entry.** Show whether the map area has been downloaded. If someone launches offline before setup, explain that a connection is needed to download the basemap and keep the bundled refuge and route summary readable. Keep the displayed scenario update time fixed across relaunches. The app uses the labeled scenario start point for the baseline.
4. **Rehearse and hand off.** Run `flutter analyze` and the targeted scenario tests. Install a release build on the iPhone and run the acceptance checks with the phone disconnected from the Mac. Emin adds the final demo sequence and the inputs needed to reproduce it to this plan.

## Acceptance checks

- [ ] A fresh install can download the demo area on Wi-Fi. The map has attribution and shows the initial route, demo refuge, and scenario start point.
- [ ] Replaying the update visibly marks the simulated closure, selects the detour, and shows the correct feature source and time.
- [ ] With airplane mode on and Wi-Fi off, force-close and relaunch. The basemap still draws across the supported area and zoom range. The detour, refuge, and update time match the last loaded stage.
- [ ] Reset the demo while disconnected. The initial route returns and the downloaded basemap still draws.
- [ ] An offline launch without a downloaded map explains the missing basemap while keeping the refuge and route summary readable.

## Follow-on work

After the baseline passes on the iPhone, consider device location or a foreground BLE connection to an ESP32. Show a live water reading as a point observation with its own source and timestamp. Route changes in the baseline come from the replayed closure. Kinéis carries field reports to the backend in the proposed architecture. Sending fresh updates from that backend to an offline phone is a separate integration. See the [system architecture](../README.md).
