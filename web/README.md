# SAOL situation dashboard

A web dashboard for authorities to follow a disaster: where the hazards are, which incidents and refuges are active, and alerts to the team. It is the **Emergency management dashboard** in the [system architecture](../README.md#system-architecture). It covers the Kakhovka dam breach of June 2023, along the Dnipro from the Zaporizhzhia nuclear power plant to the Black Sea.

## Run it

Use Node.js 24 or later with the [SAOL server](../server/README.md). Open two terminals.

```sh
cd server && npm start     # API on http://localhost:8787
cd web && npm install && npm run dev   # dashboard on http://localhost:5173
```

The dashboard calls `/api` on its own address, and Vite forwards those requests to the server. To use a server on another machine, set `SAOL_API=http://<address>:8787` before `npm run dev`.

```sh
npm test           # data, estimates, drafts and API conversion tests
npm run build      # type check and production build
npm run present    # build, then serve the production dashboard on port 4173
npm run tunnel     # public address via ngrok (see Presenting over ngrok)
```

## What it shows

The dashboard opens on an interactive satellite globe centered on the lower Dnipro. Drag to rotate the globe. Select the **Kakhovka dam breach** map pin or the matching camera button to fly into the affected area, from the nuclear power plant to the sea, and use **Globe** to zoom back out. Switch between **Map** and **Satellite** without moving the camera. The basemaps need an internet connection.

Select **3D Terrain** to tilt the view and show elevation and shaded relief beneath either basemap. From the globe, this frames the lower Dnipro. Refuges, hazard outlines and routes remain interactive. Select **Globe** to return to the overview. The 3D view needs an internet connection. [Mapterhorn elevation tiles](https://mapterhorn.com/data-access/)

The SAOL server supplies observed flood areas from UNOSAT's 7 June 2023 survey. Refuges and incidents always show the latest server state. [Flood fetcher](../floods/README.md)

### Flood forecast timeline

The top bar has a node for each frame after the dam breach: +3 h, +6 h, +12 h, +18 h, +24 h, and +37.2 h, the time of the ICEYE survey. Each frame is shown in two steps:

1. **Forecast.** Selecting a node, or the primary button, shows the AI forecast for that frame (lavender, dashed) over the water observed at the previous frame (blue). The dashboard doesn't know yet where the water will go.
2. **Reveal observed.** The observed water for the frame replaces it. Where the water went past the forecast, only the water shows. What's left of the forecast, where it expected water that didn't come, stays in lavender.

Next to the timeline, **Confidence** is the forecast's own confidence for the frame, shown before the reveal (simulated). After the reveal, **Covered** is measured: the share of the observed water the forecast covered, and the share of the forecast where no water came (false alarm).

**Real flood on / off** hides the observed water on this dashboard only, and shows the whole AI forecast for the frame instead of the part beyond the water, to compare the two. Phones keep the normal view.

Bridge suggestions and other automatic incidents appear, on the map, in **To review** and on phones, only once the water shown has reached them. Incidents you add by hand always show.

The button then moves to the next frame's forecast. **End replay** shows the full observed flood again. Phones follow every step: the server sends the replay's layers in place of the observed flood and the model estimates.

Only the last frame is observed. The earlier frames and every forecast are **simulated** from that survey by [`floods/frames.py`](../floods/README.md#flood-forecast-frames-framespy), and the top bar says so. Changing the step needs the authority key.

### Fire forecast timeline

When fire frames are loaded ([`fires/frames.py`](../fires/README.md)), a **Flood / Fire** switch appears next to the timeline. **Fire** shows the Oleshky Sands fire of 6 June 2023, south of the Dnipro. A flame marks the reported ignition, and starting the replay moves the map to the fire. The frames are +3, +6, +12, +24 and +48 h after the first satellite detection (08:56 UTC). Each frame works like a flood frame:

1. **Forecast.** The spread model's forecast in orange, dashed, over the land burnt by the previous frame in dark red. **Confidence** is the share of the area any of the 12 ensemble runs burns that at least 80% of them agree on.
2. **Reveal observed.** The burnt land for the frame. **Covered** and **false alarm** are measured against it.

The +48 h burnt land is the Sentinel-2 image of 8 June 08:57 UTC (burn scar mapped by the `fire_s2` model). Earlier frames are simulated. **EFFIS on / off** draws the European Forest Fire Information System's outline of the same fire in cyan, an independent European check. After the last reveal, chips compare the areas: the forecast, the Sentinel-2 burn and EFFIS, and how much of EFFIS the forecast covered. **Real burn on / off** works like **Real flood on / off**.

Only one replay runs at a time. Switching to the other hazard while a replay runs ends it. During the fire replay the observed flood stays on the map, and phones receive the burnt land and forecast, route around them, and warn when the phone is within 2 km.

| Area | Contents |
| --- | --- |
| **Map** | The observed flood footprint, AI estimates, incidents (coloured by severity) and refuges. Switch between **Map** and **Satellite**. |
| **Top bar** | The forecast timeline (**Flood** or **Fire**): frame nodes, **Reveal observed** / next forecast, **End replay**, the observed-layer and EFFIS toggles. |
| **Left panel** | Server connection, hazards, incidents (most severe first; resolved ones folded away) and refuges. |

Times are in UTC.

### Reviewing automatic proposals

Incidents suggested automatically, such as bridges the flood reached (from [`floods/bridges.py`](../floods/README.md#bridges-the-flood-reached-bridgespy)), appear under **Incidents → To review**. They're not on the map and not sent to phones.

- **Confirm** makes the incident active.
- **Dismiss** hides it.

Every time the server starts, all suggestions go back to **To review**, including confirmed and dismissed ones, so each demo starts the same way.
- Opening a proposal shows its reasoning and puts **Confirm**, **Dismiss**, and **Edit** at the top of the panel. To revise it before confirming, choose **Edit**, then **Confirm and save**.

Both need the authority key.

### Sending alerts

**Send alert** in the left panel texts team members through the SAOL server:
1. Choose recipients.
2. Edit the message. It's pre-filled from the selected incident or refuge.
3. Send. The dialog shows whether each SMS was sent.

It needs the authority key, and Vonage set up on the server: see [server/README.md](../server/README.md#alerts-by-sms).

**Ring phones**, under Send alert in the side panel, places a simulated call. It opens its own dialog with an optional message. It's free and works without Vonage. Every phone that has the SAOL app open and connected to the server rings with a pre-made sound, and Answer shows the message. See [server/README.md](../server/README.md#simulated-calls).

### Adding incidents and refuges

- **Incident:** **Add incident**, then choose **Point**, **Road / line** or **Area**.
  - For a point, click the map once.
  - For a line or area, click its points, then double-click, press Enter or **Finish**. **Undo point** removes the last one, and Escape cancels.
  - Then set the type, title, severity, status and details, and **Save incident**.
- **Refuge:** **Add refuge**, click the map, then set a name, capacity and status, and **Save refuge**.
- **Editing:** select an incident to read its report, then choose **Edit** to update, resolve or delete it. Select a refuge to edit it. Drag a refuge or point incident to move it. Use **Close** or Escape from inside the details panel to return to the map.

Nothing reaches the server, or the phones, until you save. When the server can't be reached, editing is disabled and the panel says so.

## Presenting over ngrok

[ngrok](https://ngrok.com) gives the dashboard a public HTTPS address. The dashboard's production server forwards `/api` to the SAOL server, so **one address serves both**: open the dashboard from any device, and give the same address to the phone app. Phones on mobile data can then sync too.

**One-time setup**

1. Install ngrok and sign in: `brew install ngrok`, create a free account at ngrok.com, then `ngrok config add-authtoken <your token>`. Your free plan includes one fixed address, shown in the ngrok dashboard under *Domains*, for example `your-name.ngrok-free.app`.
2. Set the authority key, so strangers who see the address can't change data. In `server/`, copy `.env.example` to `.env` and set `SAOL_WRITE_KEY` to the output of `openssl rand -hex 16`. Share it only with presenters.

**On the day**, in three terminals:

```sh
cd server && npm start                                         # API, with the key from server/.env
cd web && npm run present                                      # build + serve the dashboard on port 4173
cd web && NGROK_URL=https://your-name.ngrok-free.app npm run tunnel
```

- **Dashboard:** open `https://your-name.ngrok-free.app`. On the free plan, the first visit in each browser shows ngrok's warning page; click **Visit Site**. Press **Enter authority key** in the left panel before editing. The key is kept until the tab closes.
- **Phones:** enter `https://your-name.ngrok-free.app` in the app's server setting. Bonjour discovery doesn't reach across ngrok, so type the address. The app only reads, so it needs no key.
- **Rehearse:** use a phone on mobile data with Wi-Fi off. Add an incident in the dashboard, check that it reaches the phone, then run the airplane-mode check.
- **Keep it running:** keep the Mac awake (`caffeinate -dimsu` in a fourth terminal); the tunnel stops if the Mac sleeps. Restart the tunnel shortly before presenting. The venue network only needs to allow outgoing HTTPS.

On the free plan, ngrok allows about 1 GB of traffic a month. Map tiles load directly from OpenFreeMap rather than through the tunnel, so a presentation uses far less. The dev server (`npm run dev`) also accepts ngrok addresses, but `npm run present` is faster and more stable for an audience.

## Where the data comes from

| Data | Source | Status |
| --- | --- | --- |
| Flood area | The [SAOL server](../server/README.md), loaded by [`floods/fetch.py`](../floods/README.md) | Observed by UNOSAT / ICEYE on 7 June 2023, from the dam to the sea. Shared with phones. |
| Incidents and refuges | The [SAOL server](../server/README.md) | Entered by authorities; shared with phones |
| AI estimates | Revisioned SAOL API and optional `data/estimates/*.geojson` | Live published results and optional historical replay files. [Publish a model estimate](../ml/README.md#publish-an-estimate-to-saol) |
| Basemaps | The scenario's `basemapStyleUrl` and `satelliteStyleUrl` | As recorded in sources.md. |

## Code layout

```
src/
  alerts/    the Send alert dialog (SMS and simulated app calls) and its message text
  api/       SAOL server client: records, requests, live updates
  data/      scenario parsing and validation, event model, formatting
  editing/   drafts: refuges being placed and incidents being drawn
  feed/      AI estimate files and the forecast replay steps (flood and fire)
  incidents/ the incident form
  map/       MapLibre map, layers, markers, basemaps and worker setup
  panels/    top bar, situation panel, drawing bar, alerts, details
  refuges/   the refuge form
  theme/     visual tokens and layout, adapted from app/DESIGN.md
test/        Vitest specs
data/        AI estimates (input data, not code)
```

Validation follows the scenario format the phone app used before it switched to server data (now validated per feature in `app/lib/data/map_feature.dart`). The dashboard also accepts hazard kinds the contract doesn't name yet, such as `fire` or `smoke`, and lists them as other hazards.

Routes are decision support. Follow official emergency instructions.
