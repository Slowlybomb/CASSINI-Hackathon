# SAOL mobile app

This Flutter iOS prototype replays a simulated flood update and shows the route to a demo refuge. The temporary river crossing, routes, and hazard data ship with the app. The schematic map works without a download. A scenario that supplies an offline-compatible basemap style URL exposes the map download controls.

## Run on an iPhone

Install Flutter and Xcode, then run these commands from this directory.

```sh
flutter pub get
flutter analyze
flutter test
flutter devices
```

Enable Developer Mode on the iPhone and select your signing team for the Runner target in `ios/Runner.xcworkspace`. Use a bundle identifier available to that team. Launch with `flutter run --release -d <device-id>`.

See [PLAN.md](PLAN.md) for device acceptance checks and the scenario handoff. See [DESIGN.md](DESIGN.md) for the UI rules.
