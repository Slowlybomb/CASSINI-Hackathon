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

### Flood and fire timeline

One timeline in the top bar steps through the Kakhovka flood and the Oleshky Sands fire together, at the same times (UTC): 6 Jun 06:00, 12:00 and 18:00, 7 Jun 00:00, 7 Jun 13:01 (the ICEYE flood survey) and 8 Jun 08:57 (Sentinel-2 over the fire, the end). Each step is shown in two stages:

1. **Forecast.** Selecting a node, or the primary button, shows both AI forecasts for that time: the flood forecast in lavender, dashed, and the fire forecast in orange, dashed. They are drawn over the water and the burnt land seen at the previous step. The dashboard doesn't know yet where either will go.
2. **Reveal observed.** The observed water (blue) and burnt land (dark red) for that time replace the forecasts. What's left of a forecast, where it expected water or fire that didn't come, stays dashed.

Next to the timeline, one line per hazard shows **Confidence** before the reveal. After the reveal it shows **Covered**: the share of what was observed that the forecast covered, and the share of the forecast that was a false alarm. After the last reveal, chips compare the fire's areas: the forecast, the burnt land mapped from Sentinel-2, and EFFIS.

The last step shows the full extents: the ICEYE flood survey of 7 June, and all the land the fire had burnt by 8 June from both of its starts (the reported ignition on 6 June and a second start 2 km east on 7 June). **End replay** keeps both on the map and on phones. Flames mark the fire starts once they are known.

Bridge suggestions and other automatic incidents appear, on the map, in **To review** and on phones, only once the water shown has reached them. Incidents you add by hand always show.

Phones follow every step. They receive the water, the burnt land and both forecasts, route around them, and warn when the phone is within 2 km of a fire area. The flood frames before the survey are simulated from it ([`floods/frames.py`](../floods/README.md#flood-forecast-frames-framespy)). The fire frames before 8 June are simulated from the Sentinel-2 burn ([`fires/frames.py`](../fires/README.md)). The top bar labels simulated steps. Changing the step needs the authority key.

### Legend

The **On the map** box at the top right lists every layer in plain words, with its source and date:

- flood water
- flood forecast (AI)
- burnt land
- fire forecast (AI)
- the EFFIS outline (an independent EU check)
- fire starts

Select a row to hide or show that layer on this dashboard only. Hiding the flood water or the burnt land shows the whole forecast for the step in place of the part beyond what was observed, so the two can be compared.

| Area | Contents |
| --- | --- |
| **Map** | The observed flood footprint, AI estimates, incidents (coloured by severity) and refuges. Switch between **Map** and **Satellite**. |
| **Top bar** | The shared flood and fire timeline: step nodes, **Reveal observed** / next forecast, **End replay**, scores. |
| **Legend** | Each map layer, with source and date; select a row to hide it. |
| **Left panel** | Three tabs. **Overview**: connection, **Ring phones**, hazards. **Incidents**: suggestions to review (folded, with **Confirm all** / **Dismiss all**), active incidents most severe first, resolved ones folded. **Refuges**. Selecting an incident or refuge on the map opens its tab. |

Times are in UTC.

### Reviewing automatic proposals

Incidents suggested automatically, such as bridges the flood reached (from [`floods/bridges.py`](../floods/README.md#bridges-the-flood-reached-bridgespy)), appear under **Incidents → To review**. They're not on the map and not sent to phones.

- **Confirm** makes the incident active.
- **Dismiss** hides it.

Every time the server starts, all suggestions go back to **To review**, including confirmed and dismissed ones, so each demo starts the same way.
- Opening a proposal shows its reasoning and puts **Confirm**, **Dismiss**, and **Edit** at the top of the panel. To revise it before confirming, choose **Edit**, then **Confirm and save**.

Both need the authority key.

### Sending alerts

**Ring phones** in the left panel places a simulated call. It opens its own dialog with an optional message. It's free and works without Vonage. Every phone that has the SAOL app open and connected to the server rings with a pre-made sound, and Answer shows the message. See [server/README.md](../server/README.md#simulated-calls).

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
  alerts/    the Ring phones dialog (simulated app calls) and its message text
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
