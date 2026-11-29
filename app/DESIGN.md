# SAOL mobile design rules

SAOL helps a civilian find an open refuge and avoid incidents that authorities have reported. Use the map as the main view and keep the number of open refuges and active incidents, and the age of the data, readable without interacting with the map.

## Full-screen map

1. Extend the map edge to edge behind the interface. Overlay controls along the edges inside the phone's safe areas. Keep the center clear for refuges, incidents, and map gestures. Use camera padding to frame them (or a route, once the server provides one) within the unobstructed area.
2. Keep the region name, data status, map mode control, and a one-line map download status in one compact overlay at the top. Use a glowing white dot with **Live updates**, grey with **Connecting…**, **Looking for the server…**, or **Offline · data from 14:09 UTC**, and red with **Reconnecting** when the server stops answering. Show connection status under the region name while the app finds and connects to the server automatically.
3. Keep a compact bottom overlay with the count of open refuges, incidents, and flood areas, a row of the most recent changes (time, type, and name; new ones outlined in rust), and **Follow official emergency instructions**. Syncing is automatic, so there is no refresh or connect button. Do not label screens or features as a demo or draft; label simulated inputs as **Simulated** where the data says so.
   Open refuges appear as a swipeable carousel of cards, nearest first, labelled **Nearest** and numbered (1/3). The card in view is the selected refuge: its walking route is drawn on the map and framed, with distance and walking time, and a red note when the only way crosses mapped flood water. Routes are remembered per refuge and recalculated only when hazards change.
4. Put a **How it works** chip under the top overlay. It opens one sheet that walks from the field sensor to the phone and tags each step **Working on this phone**, **Connected · live updates**, **Connected**, **Not connected**, or **In development**, using the real server state. Keep a round recenter button above the credit line on the right; it frames everything on the map.
5. Let users tap a marker, a recent change, or the info button to open details. Show one card per feature with its type, a **Reported**, **Observed**, **Simulated**, or **Estimate** chip from the data, its status (open or full with capacity; severity), its report and change times in UTC with how long ago, any description, and its source. List hazards first. Use **Time unavailable** when the source lacks a timestamp.

## Map modes and hazard data

- Offer **Map** and **Satellite** through one compact icon toggle in the top overlay, with tooltips and VoiceOver labels. Keep the camera position and every marker when switching. Save both basemaps automatically on Wi-Fi for offline use.
- Use **Map** as the default. If satellite imagery is unavailable, disable its toggle and keep the available map and data usable. Keep required attribution visible in both modes as one small line above the route panel.
- Ady is developing AI-assisted routing and hazard detection. Show its route and detected hazards as decision support, with the source and time available in the details. Clearly label estimated hazards. Use **Suggested route** for routing guidance and keep official emergency instructions visible.

## Visual language

Use a monochrome palette: a near-black overlay surface `#0E0E0E` at about 92% opacity, white text `#F2F2F2`, muted grey text `#A8A8A8`, a white primary button with black text, and grey `#3A3A3A` for the selected map mode. Reserve color for hazards on the map. Add a dark gradient behind the status bar so it stays readable over bright tiles. Use the platform system font with 16 sp for the title, 15 sp for the panel summary, 12 sp for secondary details, and 9 sp for the credit line. Use 12 logical pixels for the main margins and let text wrap at larger system text sizes.

| Map element | Appearance |
| --- | --- |
| Refuge | Black house symbol with a white outline. A full or closed refuge turns grey with a **Full** or **Closed** label chip. |
| Your location | Blue `#2F7FE0` dot with a white ring and a slowly pulsing halo, labelled **You are here**. Its details say the position is simulated until the app uses GPS. |
| Closure | Rust `#AE3327` circle with a closure symbol and a label chip with its type, such as **Bridge closed**. |
| Other incident | Rust warning symbol at a point; a dashed rust line with a white casing for a road; a translucent rust area with an outline for a polygon. |
| Route (when provided) | Solid black `#111111` with a white outline, drawn along its length when it changes. |
| Flood area | Translucent blue `#2265A4` fill and a visible outline, with a **Flood water · observed** (or **· simulated**) legend chip and its credit in the credit line. |
| Flood estimate or forecast | Faint lavender `#C8A2FF` fill and outline, with a **Flood forecast (AI)** legend chip. Never the same color as observed data. |
| Burnt land | Translucent dark red `#B3261E` fill with an `#E0573F` outline, with a **Burnt land · observed** (or **· simulated**) legend chip. |
| Fire forecast | Faint orange `#FF9F1C` fill and outline, with a **Fire forecast (AI)** legend chip. |

Under the header, show one **Map key** chip (a colour square per hazard layer on the map) next to **How it works**, both at least 44 points tall. The key opens as a sheet with each layer's name, whether it is observed or simulated, and its date. Keep the credit line to one line; tapping it shows every credit. The bottom summary lists only what is present, e.g. **Flood · Fire · 2 AI forecasts**.

Give point markers a white outline so they read on satellite imagery. Markers that just changed pulse.

Keep map marks readable over both road maps and satellite imagery. Pair each color with a symbol, line treatment, or text. Support at least 44 × 44 logical pixels for touch targets, keep controls inside the system safe areas, and expose the data status and new updates to VoiceOver.

## Emergency interface rules

- Keep the primary map screen usable without scrolling. Make the next action and the data status visible at a glance. Allow scrolling in details when content or larger text needs it.
- Use one overlay level for controls and one details panel at a time. Keep the overlay layout flat and avoid nested cards, stacked sheets, and extra navigation layers.
- Reuse existing buttons, mode controls, status labels, and panels. Keep labels, touch target sizes, spacing, and visual states consistent.
- Use plain, specific wording and familiar symbols. Keep logos only where attribution requires them. Leave out decorative badges, generic AI copy, and visual effects that compete with the map.

## Data and offline states

| State | What the screen shows |
| --- | --- |
| Looking for the server | **Looking for the server…** with a grey dot; bottom panel **Connecting to emergency services…** and a note to stay on the emergency Wi-Fi. |
| Offline with no data | **No data saved on this phone** and a note to connect to the emergency Wi-Fi. |
| Synced, nothing published | **None published yet** and a note that refuges and incidents appear as soon as authorities add them. |
| New change arrives | Vibrate, show a **New update** banner for about eight seconds with the most important change and how many more, and pulse the changed markers. Tapping the banner opens their details. |
| Server unreachable | Keep the last data on screen. Red dot, **Reconnecting · data from 14:09 UTC**, while the app searches the network again. |
| Maps waiting for Wi-Fi | Show **Connect to Wi-Fi to save maps** when online without Wi-Fi. When a basemap cannot load, ask for Wi-Fi and offer **Retry**. |
| Download in progress or failed | Show which basemap is saving and its progress in the status line. On failure, offer **Retry**. |
| No connection | Header **Offline · last synced at …**. Show **Offline · using saved maps**, or name the current basemap if it is missing. Keep the last suggested route visible and label the refuge **Last reported open**. Catch up when the connection returns. |

Keep the map viewpoint steady when new data arrives, except for the first data after an empty map, which the camera frames once. Keep **Follow official emergency instructions** visible in the bottom panel.
