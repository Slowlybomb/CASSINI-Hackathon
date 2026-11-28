# SAOL mobile design rules

SAOL helps a civilian find a refuge and understand why a route changed. Use the map as the main view and keep the destination, route status, and age of the data readable without interacting with the map.

## Full-screen map

1. Extend the map edge to edge behind the interface. Overlay controls along the edges inside the phone's safe areas. Keep the center clear for the route, hazards, and map gestures. Use camera padding to frame the route and refuge within the unobstructed area.
2. Keep the scenario title, data timestamp, map mode control, and a one-line connection or download status in one compact overlay at the top. Mark replayed scenarios **Simulated** next to the timestamp.
3. Keep the refuge, active route, route distance and walking time, and the replay timeline in a compact bottom overlay. The timeline shows the radar observation and each scenario stage with its UTC time; tapping a stage moves to it, and a compact **Replay** / **Reset** button sits beside it. Do not label screens or features as a demo or draft; label simulated inputs as **Simulated** instead.
4. Put a **How it works** chip beside the flood legend. It opens one sheet that walks from the field sensor to the phone and tags each step **Working on this phone**, **Observed data**, **Simulated in this replay**, or **In development**. Keep a round recenter button above the credit line on the right; it frames the whole route.
5. Let users tap a map feature, the legend, or the info button to open details. Show one card per feature with its type, an **Observed**, **Simulated**, or **Estimate** chip from the data, its time in UTC and relative to the current update, the route length where known, and its source. List hazards first. Use **Time unavailable** when the source lacks a timestamp.

## Map modes and hazard data

- Offer **Map** and **Satellite** through one compact icon toggle in the top overlay, with tooltips and VoiceOver labels. Keep the camera position, active route, refuge, and hazard overlays when switching. One **Download** action saves both basemaps for offline use.
- Use **Map** as the default. If satellite imagery is unavailable, disable its toggle and keep the available map and route usable. Keep required attribution visible in both modes as one small line above the route panel.
- Ady is developing AI-assisted routing and hazard detection. Show its route and detected hazards as decision support, with the source and time available in the details. Clearly label replayed closures and estimated hazards. Use **Suggested route** for routing guidance and keep official emergency instructions visible.

## Visual language

Use a monochrome palette: a near-black overlay surface `#0E0E0E` at about 92% opacity, white text `#F2F2F2`, muted grey text `#A8A8A8`, a white primary button with black text, and grey `#3A3A3A` for the selected map mode. Reserve color for hazards on the map. Add a dark gradient behind the status bar so it stays readable over bright tiles. Use the platform system font with 16 sp for the title, 15 sp for the route, 12 sp for secondary details, and 9 sp for the credit line. Use 12 logical pixels for the main margins and let text wrap at larger system text sizes.

| Map element | Appearance |
| --- | --- |
| Active route | Solid black `#111111` with a white outline. Use the route label to identify the detour. |
| Flood footprint | Translucent blue `#2265A4` fill and a visible outline. A legend chip under the top panel names the source and date and opens the details. |
| Bridge closure | Rust `#AE3327` with a closure symbol and a dark label chip reading **Simulated closure**. |
| Refuge and start | Use a house symbol for the refuge and a distinct ring for the starting point. Give point markers a white outline so they read on satellite imagery. |

Keep map marks readable over both road maps and satellite imagery. Pair each color with a symbol, line treatment, or text. Support at least 44 × 44 logical pixels for touch targets, keep controls inside the system safe areas, and expose the active route and update state to VoiceOver.

## Emergency interface rules

- Keep the primary map screen usable without scrolling. Make the next action and the route status visible at a glance. Allow scrolling in details when content or larger text needs it.
- Use one overlay level for controls and one details panel at a time. Keep the overlay layout flat and avoid nested cards, stacked sheets, and extra navigation layers.
- Reuse existing buttons, mode controls, status labels, and panels. Keep labels, touch target sizes, spacing, and visual states consistent.
- Use plain, specific wording and familiar symbols. Keep logos only where attribution requires them. Leave out decorative badges, generic AI copy, and visual effects that compete with the map.

## Offline and replay states

| State | What the screen shows |
| --- | --- |
| Map setup required | Keep the destination and route summary visible. Show **Not saved offline** with a **Download** action. When a basemap cannot load, ask for Wi-Fi and offer **Retry**. |
| Download in progress or failed | Show which basemap is saving and its progress in the status line. On failure, keep the route summary readable and offer **Retry**. |
| Map downloaded | Show **Offline maps ready** once both basemaps are saved. Format the scenario timestamp consistently and show its time zone. |
| No connection | Replace the status line with a white **Offline · using saved maps** badge, or **Offline · road map not saved** when the current basemap is missing. Hide download actions and retry a failed basemap when the connection returns. |
| Flood update replayed | Change the route and closure together. Draw the detour along its length, keep the previous route as a dashed grey line, pulse the closure marker, and vibrate. Show a **New hazard report** banner with the closure, its time, and **simulated satellite relay** for about seven seconds. Show the route distance, walking time, and extra distance of the detour. |

Keep the map viewpoint steady during replay so the route change is easy to see. Use the saved data timestamp after a relaunch. Keep **Follow official emergency instructions** visible as part of the route summary.
