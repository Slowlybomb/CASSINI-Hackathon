# SAOL mobile app

SAOL is a Flutter iPhone app that shows refuges, incidents, flood areas and fire areas published by emergency services on a map of Kherson, and keeps them available when mobile data and the internet are down. Authorities enter the data in the [dashboard](../web/README.md); the phone downloads it from the [SAOL server](../server/README.md).

## What you see on the map

| On screen | What it represents |
| --- | --- |
| **Map** | OpenFreeMap streets and place labels using OpenStreetMap data. |
| **Satellite** | EOxCloudless imagery made from 2023 Copernicus Sentinel-2 scenes, for visual context. |
| **House markers** | Refuges from the server. A grey house with **Full** or **Closed** is not taking people. |
| **Red markers, lines and areas** | Active incidents from the server: closures, flooded roads, people trapped and more. Resolved incidents are hidden. |
| **Blue areas** | Flood areas from the server, such as outlines traced from satellite radar, with their source and credit. |
| **Purple areas** | Flood estimates and forecasts from the server (AI): flooded land detected on satellite images, or where the flood replay's forecast expects water. Tap for the imagery date and model source. The phone keeps these estimates available offline. |
| **Dark red areas** | Burnt land: the Oleshky Sands fire of 6 to 8 June 2023, mapped from Sentinel-2. During the replay, steps before 8 June are **simulated**; the details say so. After the replay, the full burnt area by 8 June stays on the map. |
| **Orange areas** | Fire forecast (AI): where the spread model expects the fire next, during the replay. |
| **Map key** | One chip with a colour square for each hazard layer on the map. Tap it for the key: **Flood water**, **Flood forecast (AI)**, **Burnt land**, **Fire forecast (AI)**, each marked observed or simulated, with its date. Tap a row for that layer's details and source. |
| **Credit line** | One line of map and data credits above the bottom panel; tap it to read them all. |
| **Fire warning** | When the phone is within 2 km of burnt land or the fire forecast: **Mapped fire area · 1.2 km away**, or **Location is inside a mapped fire area**. |
| **New update banner** | Appears when the server reports a change; the changed markers pulse. |
| **Show route** | Frames the suggested route to the displayed refuge when the server provides one. |

The dot under the region name shows the connection: a glowing white dot for **Live updates**, grey while connecting or offline, red when the server stopped answering. **How it works** shows which parts of the system are connected. Tap any marker, a recent change, or the info button for the source, status, and report time.

## Connect to the server

The app connects by itself. Start the server on a laptop (`cd server && npm start`) and put the iPhone on the same Wi-Fi. The server announces itself with Bonjour, and the app finds it, downloads everything, and then hears about each change instantly, checking again every 30 seconds. Allow local network access the first time iOS asks. If the laptop moves to another network, the app finds the server at its new address and keeps its saved data.

If the network blocks Bonjour, developers can provide a server address at build time with `--dart-define=SAOL_SERVER_URL=http://172.20.10.12:8787`. The app allows plain HTTP only to local network addresses.

## Use it offline

1. Open the app on Wi-Fi. It automatically saves the road and satellite maps for the Kherson area. Wait for **Offline maps ready** in the top panel.
2. Let the app sync with the server once to save the latest refuges, incidents, and flood areas.
3. Turn on airplane mode. The header shows **Offline**, and the last refuges, incidents, and maps stay on screen, including after a force-close and relaunch. When the connection returns, the app catches up with every change it missed.

## Follow the flood and fire replay

When an authority steps through the [flood and fire timeline](../web/README.md#flood-and-fire-timeline) on the dashboard, the phone follows each step. It shows the forecast flood and fire, then what was observed. Suggested routes avoid flood water, burnt land and the fire forecast, and the fire warning appears within 2 km. When the replay ends, the observed flood and the full burnt area remain. The map area reaches south and east to the Oleshky Sands forest (W 32.45, S 46.49, E 32.82, N 46.73), so maps saved before this change download again.

## Present the Kherson exercise

Enable the [server’s Kherson exercise](../server/README.md#kherson-exercise), then start it from the dashboard. Tap **Show route** on the phone before publishing the simulated bridge closure. The phone shows the detour and explains the added distance. Tap the blue flood area or its legend to see the 2023 radar observation. Once **Offline maps ready** is visible, turn on airplane mode, switch Wi-Fi off, and reopen the app to show the saved route and last sync time.

## How the app works

1. **Region.** [region.json](assets/config/region.json) sets the Kherson bounds, zoom range, and the two basemaps with their credits. Basemap sources and licenses are in [sources.md](assets/config/sources.md).
2. **Sync.** [ServerDiscovery](lib/data/server_discovery.dart) finds the server with the native [Bonjour browser](ios/Runner/ServerDiscovery.swift). [SyncController](lib/data/sync_controller.dart) asks the server for changes since the last revision it saw (`GET /api/v1/updates?since=N`), listens to `GET /api/v1/events` while online, and saves the result with [LocalStore](lib/data/local_store.dart) so it survives an offline relaunch. [MapFeature](lib/data/map_feature.dart) validates every feature before it is drawn.
3. **Map.** [HazardMapScreen](lib/hazard_map/hazard_map_screen.dart) owns the panels, banner, and connectivity status. [HazardMap](lib/hazard_map/hazard_map.dart) draws the features with MapLibre and manages the offline basemaps. The [iOS map request handler](ios/Runner/MapNetworkProtocol.swift) serves the bundled satellite style, identifies SAOL to tile servers, and limits concurrent map requests.

The app receives emergency features, including the opt-in Kherson exercise, from the server. The browser preview uses the same [historical scenario files](assets/scenarios/flood_demo/sources.md). On-demand routing and field telemetry through Kinéis are separate workstreams. [System architecture](../README.md#system-architecture)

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
