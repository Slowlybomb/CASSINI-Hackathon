# SAOL mobile design rules

SAOL helps a civilian find a refuge and understand why a route changed. Use the map as the main view and keep the destination, route status, and age of the data readable without interacting with the map.

## Full-screen map

1. Extend the map edge to edge behind the interface. Overlay controls along the edges inside the phone's safe areas. Keep the center clear for the route, hazards, and map gestures. Use camera padding to frame the route and refuge within the unobstructed area.
2. Keep the data timestamp and connection or download status in a compact overlay at the top. Show **Flood demo** when using the replay scenario.
3. Keep the refuge, active route, and primary action in a compact bottom overlay. Explain a detour in one short line when relevant. In the replay scenario, use **Replay flood update** initially and **Reset demo** after replay.
4. Let users tap a map feature or open its details from the overlay. Show the feature name, source, and observation time in a single panel. Use **Time unavailable** when the source lacks a timestamp.

## Map modes and hazard data

- Offer **Map** and **Satellite** through one compact control at the edge of the screen. Use the provided mapping infrastructure for both basemaps. Keep the camera position, active route, refuge, and hazard overlays when switching.
- Use **Map** as the default. If satellite imagery is unavailable, explain that at the mode control and keep the available map and route usable. Keep required attribution visible in both modes.
- Ady is developing AI-assisted routing and hazard detection. Show its route and detected hazards as decision support, with the source and time available in the details. Clearly label replayed closures and estimated hazards. Use **Suggested route** for routing guidance and keep official emergency instructions visible.

## Visual language

Use warm white `#F7F6F0` for the app background and dark ink `#182923` for text. Use the platform system font with 24 sp for the screen title, 18 sp for the route heading, 16 sp for controls and body text, and 13 sp for secondary details. Use 16 logical pixels for the main margins and let text wrap at larger system text sizes.

| Map element | Appearance |
| --- | --- |
| Active route | Solid teal `#086C63` with a pale outline. Use the route label to identify the detour. |
| Flood footprint | Translucent blue `#2265A4` fill and a visible outline. Identify it as a flood area in the details. |
| Bridge closure | Rust `#AE3327` with a closure symbol and the label **Simulated closure**. |
| Refuge and start | Use a house symbol for the refuge and a distinct ring for the labeled **Demo starting point**. |

Keep map marks readable over both road maps and satellite imagery. Pair each color with a symbol, line treatment, or text. Support at least 44 × 44 logical pixels for touch targets, keep controls inside the system safe areas, and expose the active route and update state to VoiceOver.

## Emergency interface rules

- Keep the primary map screen usable without scrolling. Make the next action and the route status visible at a glance. Allow scrolling in details when content or larger text needs it.
- Use one overlay level for controls and one details panel at a time. Keep the overlay layout flat and avoid nested cards, stacked sheets, and extra navigation layers.
- Reuse existing buttons, mode controls, status labels, and panels. Keep labels, touch target sizes, spacing, and visual states consistent.
- Use plain, specific wording and familiar symbols. Keep logos only where attribution requires them. Leave out decorative badges, generic AI copy, and visual effects that compete with the map.

## Offline and replay states

| State | What the screen shows |
| --- | --- |
| Map setup required | Keep the destination and route summary visible. Prompt for Wi-Fi and offer **Download map**. |
| Download in progress or failed | Show progress near the map. On failure, keep the route summary readable and offer **Retry download**. |
| Map downloaded | Show **Offline map ready**. Format the scenario timestamp consistently and show its time zone. |
| Flood update replayed | Change the route and closure together. Explain **Detour avoids the simulated bridge closure** and display the replayed data timestamp. |

Keep the map viewpoint steady during replay so the route change is easy to see. Use the saved data timestamp after a relaunch. Keep **Follow official emergency instructions** visible as part of the demo route summary.
