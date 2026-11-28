# SAOL mobile app

SAOL is a Flutter iPhone prototype for viewing a flood scenario and reopening a prepared refuge route when mobile data is unavailable. The Kherson exercise pairs an observed historical flood footprint with a simulated road closure so you can see why the displayed route changes.

## What you see on the map

| On screen | What it represents |
| --- | --- |
| **Map** | OpenFreeMap streets and place labels using OpenStreetMap data. |
| **Satellite** | EOxCloudless imagery made from 2023 Copernicus Sentinel-2 scenes. It provides visual context for the same area. |
| **Blue flood area** | Water observed by ICEYE radar and mapped by UNOSAT on 7 June 2023. This historical footprint stays visible in both map modes. |
| **Teal route, start, and refuge** | A prepared exercise route, a simulated starting point, and a simulated refuge. Follow official emergency instructions for real incidents. |
| **Simulated closure** | The Pankrativskyi Bridge closure introduced by the replay. Tap it or open **Route and hazard details** to see the source and timestamp. |

The top timestamp belongs to the simulated scenario stage. The feature details show the observation time supplied by that feature's source. The Sentinel-2 mosaic is background imagery from across 2023. The blue flood footprint comes from the dated ICEYE observation. [Scenario sources and attribution](assets/scenarios/flood_demo/sources.md)

To view the scenario in a browser without building the app, use the [scenario preview](assets/scenarios/flood_demo/preview/index.html). It is a separate tool and is not bundled with the app.

## Walk through the iPhone demo

1. **Open SAOL on Wi-Fi.** The initial route crosses the Pankrativskyi Bridge. Switch between **Map** and **Satellite** to see the same route and flood layer over different basemaps.
2. **Tap Download** in the top panel. The app saves both basemaps for the configured Kherson area and zoom range. Wait for **Offline maps ready** before disconnecting.
3. **Tap Replay, or 16:30 on the timeline.** The simulated bridge closure appears and pulses, a hazard report banner shows, the route changes to the prepared detour, and the stage timestamp advances from **14:00 to 16:30 UTC on 7 June 2023**. Both prepared routes avoid the observed flood footprint. The simulated bridge closure is the reason for the detour.
4. **Turn on airplane mode and switch Wi-Fi off.** Force-close SAOL from the app switcher and reopen it from the Home Screen. Check that the detour, closure, refuge, and timestamp persist. Switch between the saved basemaps to check both downloads.
5. **Tap Reset** to bring back the initial route and timestamp. The downloaded maps stay on the phone.

If neither basemap can open, the app draws the bundled route and hazards over a plain background. The download, Satellite mode, and replay were checked on the Pro Max simulator. The physical iPhone airplane-mode rehearsal is tracked in the [acceptance checklist](PLAN.md#acceptance-checks).

## How the prototype works

1. **Load the exercise.** [scenario.json](assets/scenarios/flood_demo/scenario.json) sets the Kherson map bounds, styles, attribution, and stages. [features.geojson](assets/scenarios/flood_demo/features.geojson) supplies the flood polygon, closure point, refuge, starting point, and two precomputed routes.
2. **Draw the current stage.** [FloodDemoScreen](lib/flood_demo/flood_demo_screen.dart) handles replay, reset, and feature details. [FloodDemoMap](lib/flood_demo/flood_demo_map.dart) uses MapLibre to draw the features listed for the active stage over the chosen basemap.
3. **Save the stage and maps.** [FloodStageStore](lib/flood_demo/flood_stage_store.dart) stores the selected stage per scenario on the phone. MapLibre manages the two offline regions. The [iOS map request handler](ios/Runner/MapNetworkProtocol.swift) serves the bundled satellite style, identifies SAOL to tile servers, and limits concurrent map requests.

Replay selects a route prepared before the demo. AI-assisted hazard detection and routing, the field telemetry uplink through Kinéis, and delivery of fresh updates to a disconnected phone are separate workstreams. [System architecture](../README.md#system-architecture)

## Run on an iPhone

With Flutter and Xcode installed, run these commands from `app/`.

```sh
flutter pub get
flutter analyze
flutter test
flutter devices
```

Connect and unlock the iPhone, enable **Developer Mode**, and open `ios/Runner.xcworkspace` in Xcode. Select your team under **Runner target → Signing & Capabilities** and use a bundle identifier available to that team. Replace `DEVICE_ID` with your iPhone's ID from `flutter devices`.

```sh
flutter run --release -d DEVICE_ID
```

If iOS asks you to trust the developer profile, open **Settings → General → VPN & Device Management** on the iPhone, select the developer profile, and tap **Trust**. Then open **SAOL** from the Home Screen.

If the map stays blank after switching between simulator and iPhone builds and the log mentions `objective_c.framework`, run `flutter clean` and build again.

See [PLAN.md](PLAN.md) for the scenario data contract and [DESIGN.md](DESIGN.md) for the map and accessibility rules.
