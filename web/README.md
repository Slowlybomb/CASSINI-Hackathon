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
```

## What it shows

The dashboard opens on an interactive satellite globe centered on Kherson. Drag to rotate the globe. Select the **Kherson flood** map pin or the matching camera button to fly into the affected area, and use **Globe** to zoom back out. Switch between **Map** and **Satellite** without moving the camera. The basemaps need an internet connection.

The simulated field feed runs on the incident's own timeline (7 June 2023, one incident minute per second). The bundled flood keeps its observation time on that timeline. Published flood areas appear alongside it in the live view, with their own observation times and sources. Refuges and incidents always show the latest server state, including when you look back at the simulated timeline.

| Area | Contents |
| --- | --- |
| **Map** | The observed flood footprint, incidents (coloured by severity), refuges, and field stations with their latest reading. Switch between **Map** and **Satellite**. |
| **Top bar** | **LIVE** and the incident clock, and a history slider for the simulated feed. **Back to live** returns to the present. |
| **Left panel** | Server connection, hazards, incidents (most severe first; resolved ones folded away) and refuges. |
| **Field reports** (right) | A slim tab by default. Open it for the latest reading per station. A station passing its alert level also raises a short alert at the top. |

Times are in UTC.

### Adding incidents and refuges

- **Incident:** **Add incident**, then choose **Point**, **Road / line** or **Area**.
  - For a point, click the map once.
  - For a line or area, click its points, then double-click, press Enter or **Finish**. **Undo point** removes the last one, and Escape cancels.
  - Then set the type, title, severity, status and details, and **Save incident**.
- **Refuge:** **Add refuge**, click the map, then set a name, capacity and status, and **Save refuge**.
- **Editing:** select an incident or refuge to edit, resolve or delete it. Drag a refuge or point incident to move it.

Nothing reaches the server, or the phones, until you save. When the server can't be reached, editing is disabled and the panel says so.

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
