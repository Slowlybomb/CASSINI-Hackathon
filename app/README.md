# SAOL mobile app

This Flutter iOS prototype replays a simulated flood update and shows the route to a demo refuge.

## Kherson scenario

The bundled scenario is set in Kherson, Ukraine, after the Kakhovka dam was destroyed on 6 June 2023. The flood footprint is observed data from UNOSAT / ICEYE, 7 June 2023. The start point, refuge, routes, bridge closure and update times are simulated. A demo route starts in Zabalka and crosses the Pankrativskyi Bridge to a refuge at Svobody Square. Replaying the flood update closes the bridge and switches to a detour via Traktorna Street.

The scenario files are in [`assets/scenarios/flood_demo/`](assets/scenarios/flood_demo/). [`sources.md`](assets/scenarios/flood_demo/sources.md) lists every input, the basemaps and their terms, and the expected result of each stage. To view the scenario in a browser, see [`preview/index.html`](assets/scenarios/flood_demo/preview/index.html). The preview is a separate tool and isn't bundled with the app.

The scenario uses the OpenFreeMap road map, which the app downloads for offline use. Without a downloaded map, the app still shows the route, refuge and hazards over its schematic background.

## Run on an iPhone

Install Flutter and Xcode, then run these commands from this directory.

```sh
flutter pub get
flutter analyze
flutter test
flutter devices
```

Enable Developer Mode on the iPhone and select your signing team for the Runner target in `ios/Runner.xcworkspace`. Use a bundle identifier available to that team. Launch with `flutter run --release -d <device-id>`.

## Demo walkthrough

Use the bundled Kherson scenario. The expected values come from [`sources.md`](assets/scenarios/flood_demo/sources.md#expected-demo-results).

1. **Prepare on Wi-Fi.** Install the app and open it. Tap **Download map** and wait for **Offline map ready**. The map shows the **Demo starting point**, the refuge at Svobody Square, the initial route over the Pankrativskyi Bridge, and blue observed flood areas to the south. The update time is 7 June 2023, 14:00 UTC.
2. **Map → Satellite.** Switch to **Satellite**. The camera, route, refuge and flood areas stay in place, and the attribution changes to the Copernicus Sentinel credit. Switch back to **Map**. If Satellite is unavailable, the control says so and the road map stays in use.
3. **Replay.** Tap **Replay flood update**. A **Simulated closure** marker appears on the bridge, the route changes to the detour via Traktorna Street, and the screen shows "Detour avoids the simulated bridge closure." with the update time 7 June 2023, 16:30 UTC. Tap the closure and the flood area to show each one's source and time.
4. **Airplane-mode relaunch.** Turn on airplane mode with Wi-Fi off. Force-close the app and open it again. The road map still draws across the area, and the detour, closure and 16:30 UTC update time are unchanged.
5. **Reset offline.** Tap **Reset demo** while still offline. The initial route returns and the road map still draws.

Step 2 depends on the Map and Satellite control, which is still being built. Until then, skip it.

See [PLAN.md](PLAN.md) for device acceptance checks and the scenario handoff. See [DESIGN.md](DESIGN.md) for the UI rules.
