# SAOL situation dashboard

A web dashboard for authorities to follow a disaster: where the hazards are, what field stations report, and which evacuation route is issued. It is the **Emergency management dashboard** in the [system architecture](../README.md#system-architecture). It starts with the Kherson flood scenario that the [phone app](../app/README.md) also uses.

## Run it

Use Node.js 24 or later with the [SAOL server](../server/README.md). Open two terminals.

```sh
cd server && npm start     # API on http://localhost:8787
cd web && npm install && npm run dev   # dashboard on http://localhost:5173
```

The dashboard calls `/api` on its own address, and Vite forwards those requests to the server. To use a server on another machine, set `SAOL_API=http://<address>:8787` before `npm run dev`.

```sh
npm test           # data, feed, drafts and API conversion tests
npm run build      # type check and production build
npm run present    # build, then serve the production dashboard on port 4173
npm run tunnel     # public address via ngrok (see Presenting over ngrok)
```

## What it shows

The dashboard opens on an interactive satellite globe centered on Kherson. Drag to rotate the globe. Select the **Kherson flood** map pin or the matching camera button to fly into the affected area, and use **Globe** to zoom back out. Switch between **Map** and **Satellite** without moving the camera. The basemaps need an internet connection.

Select **3D Terrain** to tilt the view and show elevation and shaded relief beneath either basemap. From the globe, this brings you into Kherson. Refuges, hazard outlines and routes remain interactive. Select **Globe** to return to the overview. The 3D view uses [Mapterhorn elevation tiles](https://mapterhorn.com/data-access/) at their original vertical scale and needs an internet connection.

The simulated field feed runs on the incident's own timeline (7 June 2023, one incident minute per second). The bundled flood keeps its observation time on that timeline. Published flood areas appear alongside it in the live view, with their own observation times and sources. Refuges and incidents always show the latest server state, including when you look back at the simulated timeline.

| Area | Contents |
| --- | --- |
| **Map** | The observed flood footprint, incidents (coloured by severity), refuges, and field stations with their latest reading. Switch between **Map** and **Satellite**. |
| **Top bar** | **LIVE** and the incident clock, and a history slider for the simulated feed. **Back to live** returns to the present. |
| **Left panel** | Server connection, hazards, incidents (most severe first; resolved ones folded away) and refuges. |
| **Field reports** (right) | A slim tab by default. Open it for the latest reading per station. A station passing its alert level also raises a short alert at the top. |

Times are in UTC.

### Sending alerts

**Send alert** in the left panel texts team members through the SAOL server:
1. Choose recipients.
2. Edit the message. It's pre-filled from the selected incident or refuge.
3. Send. The dialog shows whether each SMS was sent.

It needs the authority key, and Vonage set up on the server: see [server/README.md](../server/README.md#alerts-by-sms).

**Ring app phones** in the same dialog places a simulated call. It's free and works without Vonage. Every phone that has the SAOL app open and connected to the server rings with a pre-made sound, and Answer shows the message. See [server/README.md](../server/README.md#simulated-calls).

### Adding incidents and refuges

- **Incident:** **Add incident**, then choose **Point**, **Road / line** or **Area**.
  - For a point, click the map once.
  - For a line or area, click its points, then double-click, press Enter or **Finish**. **Undo point** removes the last one, and Escape cancels.
  - Then set the type, title, severity, status and details, and **Save incident**.
- **Refuge:** **Add refuge**, click the map, then set a name, capacity and status, and **Save refuge**.
- **Editing:** select an incident or refuge to edit, resolve or delete it. Drag a refuge or point incident to move it.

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
| Bundled flood | `app/assets/scenarios/flood_demo/`, read in place | Observed by UNOSAT / ICEYE on 7 June 2023. |
| Published flood areas | The [SAOL server](../server/README.md) | Shown in the live dashboard and shared with phones. An imported copy of the bundled survey takes its place in the live view. |
| Incidents and refuges | The [SAOL server](../server/README.md) | Entered by authorities; shared with phones |
| Field reports | [`src/feed/stations.ts`](src/feed/stations.ts): three stations reporting every 10 incident minutes | **Simulated.** Delivery shows as "Simulated satellite relay" until Kinéis delivery is verified. |
| AI estimates | Revisioned SAOL API and optional `data/estimates/*.geojson` | Live published results and optional historical replay files. [Publish a model estimate](../ml/README.md#publish-an-estimate-to-saol) |
| Basemaps | The scenario's `basemapStyleUrl` and `satelliteStyleUrl` | As recorded in sources.md. |

## Code layout

```
src/
  alerts/    the Send alert dialog (SMS and simulated app calls) and its message text
  api/       SAOL server client: records, requests, live updates
  data/      scenario parsing and validation, event model, formatting
  editing/   drafts: refuges being placed and incidents being drawn
  feed/      event sources (observed hazards, simulated stations, estimates) and the live clock
  incidents/ the incident form
  map/       MapLibre map, layers, markers, basemaps and worker setup
  panels/    top bar, situation panel, field reports, drawing bar, alerts, details
  refuges/   the refuge form
  theme/     visual tokens and layout, adapted from app/DESIGN.md
test/        Vitest specs
data/        AI estimates (input data, not code)
```

Validation follows the scenario format the phone app used before it switched to server data (now validated per feature in `app/lib/data/map_feature.dart`). The dashboard also accepts hazard kinds the contract doesn't name yet, such as `fire` or `smoke`, and lists them as other hazards.

Routes are decision support. Follow official emergency instructions.
