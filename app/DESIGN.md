# SAOL mobile design rules

SAOL helps a civilian find a refuge and understand why a route changed. Use the map as the main view and keep the destination, route status, and age of the data readable without interacting with the map.

## Screen hierarchy

1. Place **Flood demo** and the update timestamp above the map. Keep the demo label visible in every stage.
2. Give the map most of the screen. Frame the route and refuge together. Keep map attribution in view and clear of controls.
3. Put the destination, active route, and reason for a detour in a panel below the map. The current action belongs below that summary. Use **Replay flood update** in the initial stage and **Reset demo** after replay.
4. Let users tap map features or open the same details from the panel. Show the feature name, source, and observation time. Use **Time unavailable** when the source lacks a timestamp.

## Visual language

Use warm white `#F7F6F0` for the app background and dark ink `#182923` for text. Use the platform system font with 24 sp for the screen title, 18 sp for the route heading, 16 sp for controls and body text, and 13 sp for secondary details. Use 16 logical pixels for the main margins and let text wrap at larger system text sizes.

| Map element | Appearance |
| --- | --- |
| Active route | Solid teal `#086C63` with a pale outline. Use the route label to identify the detour. |
| Flood footprint | Translucent blue `#2265A4` fill and a visible outline. Identify it as a flood area in the details. |
| Bridge closure | Rust `#AE3327` with a closure symbol and the label **Simulated closure**. |
| Refuge and start | Use a house symbol for the refuge and a distinct ring for the labeled **Demo starting point**. |

Use a quiet basemap so these marks remain easy to read. Pair each color with a symbol, line treatment, or text. Support at least 44 × 44 logical pixels for touch targets, keep the primary action clear of the system safe area, and expose the active route and update state to VoiceOver.

## Offline and replay states

| State | What the screen shows |
| --- | --- |
| Map setup required | Keep the destination and route summary visible. Prompt for Wi-Fi and offer **Download map**. |
| Download in progress or failed | Show progress near the map. On failure, keep the route summary readable and offer **Retry download**. |
| Map downloaded | Show **Offline map ready**. Format the scenario timestamp consistently and show its time zone. |
| Flood update replayed | Change the route and closure together. Explain **Detour avoids the simulated bridge closure** and display the replayed data timestamp. |

Keep the map viewpoint steady during replay so the route change is easy to see. Use the saved data timestamp after a relaunch. Keep **Follow official emergency instructions** visible as part of the demo route summary.
