# Working in the SAOL repository

This guidance applies across the repository.

## Repository structure

- [README.md](README.md) describes the SAOL system, its architecture, and the current implementation status.
- [app/](app/) is the Flutter workspace. Keep Dart code in `app/lib/`, runtime assets in `app/assets/`, tests in `app/test/`, and iOS runner configuration in `app/ios/`. Register runtime assets in `app/pubspec.yaml` and commit `app/pubspec.lock`.
- [app/PLAN.md](app/PLAN.md) contains the current mobile app plan, work assignments, data handoff, and acceptance checks.
- [app/DESIGN.md](app/DESIGN.md) defines the mobile app's layout, map symbols, accessibility, and offline states.
- [web/](web/) is the emergency management dashboard for authorities (React, TypeScript, Vite, MapLibre). It reads the scenario files from `app/assets/` and never copies them. Run `npm test` and `npm run build` from `web/` for dashboard changes.
- [ml/](ml/) holds the Earth observation hazard models (ONNX) and the Copernicus data pipeline. Run models with `python ml/predict.py`, and record test scores in `ml/README.md` and each model's `.json` card.
- [server/](server/) is the SAOL API and SQLite database for refuges and incidents, used by the dashboard and the phone app. It runs TypeScript directly on Node.js 24 or later. Run `npm test` and `npm run typecheck` from `server/` for server changes, and update its README when the API changes.
- [floods/](floods/) fetches the observed Kakhovka flood extent from UNOSAT and loads it into the server (`python floods/fetch.py`). Python dependencies are in the root `requirements.txt`.
- [fires/](fires/) builds the fire forecast replay (Oleshky Sands, June 2023) from Sentinel-2, ERA5 and EFFIS and loads it into the server (`python fires/frames.py`). It needs `ml/requirements.txt` and Copernicus credentials for the first download. Run `python -m unittest fires/test_spread.py` for spread model changes.
- [sensors/](sensors/) turns the demo Arduino light sensor, plugged into the Mac by USB, into Fire start incidents on the map (`python sensors/light_fire.py`, or `--test` without an Arduino).

## Development rules

- Keep changes within the component they affect. Update the relevant documentation when a change affects a shared data format, a system interface, or a documented capability.
- Preserve offline access to the mobile app's local maps and route information. Verify changes to map preparation, launch, or saved route state on a physical iPhone in airplane mode with Wi-Fi off.
- Track the source and observation time of hazard data. Label simulated inputs and routes clearly. Use `satellite-delivered` only when Kinéis delivery has been verified. Treat routes as decision support and defer to official emergency instructions.
- Respect data and map licenses and display the required attribution. Keep private tokens and signing credentials out of the repository.
- Reserve test-driven development for changes where regressions would damage the core demo, such as route selection, hazard data handling, or restoring offline state. Use direct checks for routine UI, configuration, and documentation changes.
- Run `flutter analyze` and `flutter test` from `app/` for Flutter code changes.
