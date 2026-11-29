# SAOL server

The API and database behind SAOL. Authorities create and update **refuges** and **incidents** in the [dashboard](../web/README.md), and **flood areas** come from satellite or survey outlines. The [phone app](../app/README.md) downloads them and keeps them for offline use. This is the backend in the [system architecture](../README.md#system-architecture); field telemetry, data fusion and routing aren't part of it yet.

- Node.js 24 or later runs the TypeScript files directly. There's no build step and no runtime dependencies.
- The data is stored in SQLite, in `data/saol.db` (not committed).
- **Authority key for changes.** Reading is open. Adding, changing and deleting need the key in `SAOL_WRITE_KEY` (see below). Without a key set, anyone who can reach the server can change data, so set one before any public address such as ngrok.

## Run it

To run it for a demo, use **`server/run.sh`**: it restarts the server (putting the bridge suggestions back up for review) and loads the data the first time. See **[RUNNING.md](RUNNING.md)** for setup, the manual steps and troubleshooting.

```sh
npm install     # type-checking tools only
npm start       # http://localhost:8787, reachable from phones on the same Wi-Fi
npm test
npm run typecheck
```

On start, the server prints its address, for example `http://172.20.10.12:8787`, and announces itself on the local network with Bonjour as `_saol._tcp`. Phones on the same Wi-Fi find it by themselves; nobody types the address. The first time, macOS may ask whether Node may accept incoming connections. Allow it.

To load flood outlines from a GeoJSON file into the running server:

```sh
npm run import-floods -- ../app/assets/scenarios/flood_demo/features.geojson
```

It sends every Polygon or MultiPolygon feature whose `kind` is `flood` (or missing), with its `label`, `source`, `observedAt` and `attribution`. Phones receive them with their next update.

| Setting | Default |
| --- | --- |
| `PORT` | `8787` |
| `HOST` | `0.0.0.0` (all network interfaces) |
| `DB_PATH` | `server/data/saol.db` |
| `ADVERTISE` | `1`: announce the server to phones with Bonjour (`dns-sd` on macOS, `avahi-publish` on Linux). `0` turns it off. |
| `ALERT_CONTACTS`, `VONAGE_*` | Not set: SMS alerts are off. See *Alerts by SMS* below. |
| `SAOL_WRITE_KEY` | Not set: changes are open. When set, POST, PATCH and DELETE need `Authorization: Bearer <key>` and otherwise get 401. `GET /health` reports `writeProtected`. |
| `SAOL_KHERSON_DEMO` | `0`: set to `1` to enable the Kherson exercise controls on the dashboard. |
| `SAOL_ESTIMATE_TOKEN` | Unset. Set a private token to enable publishing model results. |

Settings can also go in `server/.env`, which isn't committed; `npm start` and `npm run import-floods` read it. Copy `.env.example` and make a key with `openssl rand -hex 16`. Give it only to the people who edit in the dashboard. The phone app only reads, so it doesn't need it.

## API

Base path: `/api/v1`. Responses use the shared GeoJSON feature format from [app/PLAN.md](../app/PLAN.md#data-handoff). Times are ISO 8601 UTC.

| Method and path | Does |
| --- | --- |
| `GET /health` | `{ "ok": true, "revision": 12 }` |
| `GET /refuges` | All refuges, as a FeatureCollection |
| `POST /refuges` | Create: `{ "name", "position": [lon, lat], "capacity"?, "status"? }` → 201 Feature |
| `GET /refuges/{id}` | One refuge |
| `PATCH /refuges/{id}` | Change any of the fields above |
| `DELETE /refuges/{id}` | 204 |
| `GET /incidents?status=active` | Incidents: `active`, `resolved`, `proposed`, `dismissed` or `all`. Without `status`: active and resolved only. |
| `POST /incidents` | Create: `{ "type", "title", "geometry", "severity"?, "status"?, "description"?, "reportedAt"? }` |
| `GET` / `PATCH` / `DELETE /incidents/{id}` | As for refuges |
| `GET /floods` | All flood areas, as a FeatureCollection |
| `POST /floods` | Create: `{ "name", "geometry", "source"?, "observedAt"?, "attribution"? }` → 201 Feature |
| `GET` / `PATCH` / `DELETE /floods/{id}` | As for refuges |
| `GET /updates?since={revision}` | Changes after a revision, including deletions. Omit `since` for a full snapshot. |
| `GET /events` | Server-sent events: `change` with `{ "revision" }` after every write, `call` for a [simulated call](#simulated-calls) |
| `GET /estimates` | Current published model estimates as a GeoJSON FeatureCollection. |
| `PUT /estimates/{model}/{region}` | Publish or clear one model layer. Requires `Authorization: Bearer <token>`. |
| `GET /flood-replay` | The flood forecast replay: `{ "step": { "frame", "phase" } \| null, "frames": [{ "frame", "hoursAfter", "at", "simulated" }] }` |
| `POST /flood-replay` | Show a step, `{ "frame": 2, "phase": "forecast" \| "observed" }`, or end the replay with `{ "step": null }`. Returns the replay. |
| `PUT /flood-replay/frames/{n}` | Add or replace frame `n` (from `floods/frames.py`): `{ "hoursAfter", "at", "simulated", "attribution"?, "confidence"?, "coverage"?, "falseAlarm"?, "observed", "forecast", "remainder", "prediction"? }`. Scores are 0 to 1; layers a Polygon, MultiPolygon or `null`. |
| `GET /flood-replay/frames/{n}/prediction` | `{ "feature" }`: the whole AI forecast for frame `n`, not cut against the water, or `null`. For the dashboard's real-flood-off comparison; never sent to phones. |
| `DELETE /flood-replay/frames` | Remove every frame and end the replay. 204 |
| `GET` / `POST /fire-replay`, `PUT /fire-replay/frames/{n}`, `GET /fire-replay/frames/{n}/prediction`, `DELETE /fire-replay/frames` | The same for the [fire forecast replay](#fire-forecast-replay) (from `fires/frames.py`). `GET /fire-replay` adds `info`. Deleting the frames also removes the info. |
| `PUT /{flood,fire}-replay/info` | A replay's info: `{ "title", "origin": [lon, lat] \| null, "startedAt", "comparison"?: { "name": number \| null, … }, "reference"?: { "label", "source", "observedAt", "attribution"?, "geometry" } \| null }` |
| `GET /{flood,fire}-replay/reference` | `{ "feature" }`: the reference outline (e.g. EFFIS) with `reference: true`, or `null`. For the dashboard only; never sent to phones. |
| `POST /demo/kherson` | With `SAOL_KHERSON_DEMO=1`, publish the exercise stage from `{ "stage": "initial" \| "closure" \| "off" }`. Returns the selected stage. |

Allowed values:

- Refuge `status`: `open` (default), `full`, `closed`.
- Incident `type`: `road_closure`, `bridge_closed`, `flooded_road`, `people_trapped`, `evacuation_needed`, `fire_start`, `other`. `fire_start` is where a fire began; the dashboard draws it with the flame marker. [`sensors/`](../sensors/README.md) files them from the demo light sensor.
- `severity`: `low`, `medium` (default), `high`, `critical`.
- Incident `status`: `active` (default), `resolved`, or `proposed` when created. A **proposal** is a suggestion made automatically (e.g. by `floods/bridges.py`). An authority confirms it (`active` or `resolved`) or rejects it (`dismissed`); it can't be set back to `proposed` through the API. `/updates` and `GET /incidents` leave out `proposed` and `dismissed`, so phones never see them; the dashboard asks for them with `/updates?proposed=1`.
- **Every server start puts all suggestions back to `proposed`**, whether they were confirmed, resolved or dismissed, so each run of a demo starts with them up for review. Incidents created any other way are left alone.
- `geometry`: a GeoJSON `Point`, `LineString` (2 or more positions) or `Polygon` (one closed ring of 3 or more corners).
- Flood area `geometry`: a `Polygon` (outer ring and optional holes) or a `MultiPolygon`. Request bodies may be up to 8 MB, for detailed outlines.

Errors come back as `{ "error": "message" }` with HTTP 400, 401 (authority key missing or wrong), 404, 405 or 413.

### Features sent to phones

```json
{
  "type": "Feature",
  "id": "0b6f…",
  "geometry": { "type": "Point", "coordinates": [32.60275, 46.64032] },
  "properties": {
    "id": "0b6f…",
    "kind": "closure",
    "label": "Pankrativskyi Bridge closed",
    "source": "SAOL authority dashboard",
    "observedAt": "2026-11-28T14:09:12Z",
    "simulated": false,
    "incidentType": "bridge_closed",
    "typeLabel": "Bridge closed",
    "severity": "high",
    "status": "active",
    "description": "",
    "createdAt": "2026-11-28T14:09:12Z",
    "updatedAt": "2026-11-28T14:09:12Z",
    "revision": 7
  }
}
```

| Record | `kind` | Geometry | Extra properties |
| --- | --- | --- | --- |
| Refuge | `refuge` | Point | `status`, `capacity` |
| Road or bridge closure at a point | `closure` | Point | `incidentType`, `typeLabel`, `severity`, `status`, `description` |
| Any other incident, or a closure drawn as a line or area | `incident` | Point, LineString or Polygon | as above |
| Flood area | `flood` | Polygon or MultiPolygon | `attribution` when the outline's license requires a credit |

**Phone app:** the app parses these features in `app/lib/data/map_feature.dart` and syncs them in `app/lib/data/sync_controller.dart`, as described in the data handoff in [app/PLAN.md](../app/PLAN.md#data-handoff).

### Keeping a phone up to date

1. On first connection, call `GET /updates?since=0` and store everything, plus the returned `revision`.
2. Later, call `GET /updates?since=<stored revision>`:

```json
{
  "revision": 15,
  "refuges":   { "type": "FeatureCollection", "features": [ /* created or changed */ ] },
  "incidents": { "type": "FeatureCollection", "features": [ /* created or changed, including resolved */ ] },
  "floods":    { "type": "FeatureCollection", "features": [ /* created or changed */ ] },
  "deleted":   { "refuges": ["id", …], "incidents": ["id", …], "floods": ["id", …], "estimates": [...], "fires": [...] }
}
```

3. Replace stored features by `id`, remove the deleted IDs, and store the new `revision`. A resolved incident arrives as a change with `"status": "resolved"`, so hide it rather than delete it.

Polling `updates` whenever the phone has a connection is enough. While online, a phone can also listen to `GET /events` and fetch updates as soon as a `change` arrives. Everything stays in the phone's local storage, so the last known refuges and incidents remain available offline.

The dashboard reads a full snapshot of refuges, incidents, and flood areas from `GET /updates` when it connects or receives an event. Snapshot responses use `Cache-Control: no-store` so each refresh reads the current server state.

### Flood forecast replay

The dashboard steps through frames after the Kakhovka dam breach: for each, the AI forecast first, then the observed water. [`floods/frames.py`](../floods/README.md#flood-forecast-frames-framespy) builds and uploads the frames. The step is stored in the database and survives a restart.

While a step is shown, `/updates` sends the replay's two layers **in place of** the observed flood areas and the model estimates, which it lists in `deleted`. Phones need no changes to draw it:

| `id` | Group | Shows |
| --- | --- | --- |
| `flood-replay-water` | `floods`, `kind: "flood"` | The water observed at the frame (before the reveal: at the previous frame). `simulated: true` except for the survey frame. |
| `flood-replay-forecast` | `estimates`, `kind: "flood"`, `estimated: true`, `simulated: true` | Before the reveal: the forecast for the frame, without water already shown. After: the forecast beyond the observed water. Left out when empty. |

Both carry `observedAt` (the frame's time), `updatedAt` (when the step changed) and `replayFrame`. The forecast also carries `confidence` (0 to 1), and its `description` states it and, after the reveal, how much of the water it covered. In `floodReplay.frames`, `confidence` is always sent; `coverage` and `falseAlarm` only for frames already revealed, so the dashboard can't show the answer early. Ending the replay deletes both and sends the observed flood areas and estimates again. Every `/updates` response includes `floodReplay` with the step and frame times. `GET /floods` and `GET /estimates` always return the real records. **Incidents follow the water.** While the replay runs, automatic suggestions (incidents created as `proposed`, such as the bridges from `floods/bridges.py`, whether confirmed since or not) appear only once the water shown has reached them, and are listed in `deleted.incidents` until then. A bridge is stored as a point but was judged on its whole length, so the rule is relative: a suggestion is reached at the first frame whose water comes within 150 m of as close as the final flood gets to it. Suggestions more than 2 km from the final flood, and incidents entered by hand, always show. When the replay ends, every incident is sent again. On the Kakhovka data the 19 bridges appear 0, 1, 2, 4, 11, 16 and 19 at a time across the steps.

Don't run the Kherson exercise at the same time: its archive flood outline would show alongside the replay.

### Fire forecast replay

The same steps for the Oleshky Sands fire of 6 to 8 June 2023: for each frame after the fire's detection, the spread forecast first, then the burnt land. [`fires/frames.py`](../fires/README.md) builds and uploads the frames and the replay's info. **Both replays share one step** on one clock ([`floods/timeline.py`](../floods/timeline.py)): step `n` shows frame `n` of each, and `POST /flood-replay` and `POST /fire-replay` both set it. Frames carry an optional `observedAt` when their observed layer is older than the frame (the flood survey held to the last step).

While a step is shown, `/updates` sends the fire's two layers in a `fires` group, next to the flood replay's layers. Model estimates are hidden and listed in `deleted.estimates`. Without flood frames, the observed flood stays. Outside the replay, `fires` holds `fire-observed`: the full burnt area of the last frame, so ending the replay keeps it.

| `id` | Group | Shows |
| --- | --- | --- |
| `fire-replay-burnt` | `fires`, `kind: "fire"` | Burnt land at the frame (before the reveal: at the previous frame). `simulated: false` only for the +48 h frame, the Sentinel-2 image of 8 June. |
| `fire-replay-forecast` | `fires`, `kind: "fire"`, `estimated: true`, `simulated: true` | Before the reveal: the forecast for the frame, without land already shown burnt. After: the forecast beyond the burnt land. Left out when empty. |

Both carry the same properties as the flood replay's layers. When either replay changes, the layers no longer shown are listed in `deleted.fires`, `deleted.floods` and `deleted.estimates`. Every `/updates` response includes `fireReplay`, shaped like `floodReplay` plus `info`: `{ "title", "origin", "startedAt", "starts": [{ "position", "at", "label" }], "comparison", "reference": { "label", "observedAt" } \| null }`. `comparison` (forecast, Sentinel-2 and EFFIS areas in hectares, and their overlaps) is `null` until the last frame is revealed. The reference outline itself comes from `GET /fire-replay/reference`. Older apps ignore the `fires` group.

### Kherson exercise

Start the server with `SAOL_KHERSON_DEMO=1 npm start`. In the dashboard’s **Situation** panel, choose **Start exercise**, then **Publish bridge closure**. The phone receives the closure and replacement route together at one revision. **Reset exercise** restores the initial route and **End** removes the exercise features. The stage survives a server restart. Starting the server with the exercise disabled ends any previously published stage.

While enabled, `/updates` includes `demoStage`. A replay change also includes the current `scenario` FeatureCollection and `deleted.scenario` IDs to remove, including any superseded route. The exercise uses the shared historical fixture and keeps simulated points, routes, and closures separate from refuge and incident records entered through the dashboard. The archive flood outline retains its observation time and attribution.

### Model estimates

Use `ml/publish.py` to run inference and submit its output. The API accepts `flood-ensemble` and `fire-s2` for a lowercase region ID such as `kherson`. The request body supplies `geometry` (WGS84 Polygon, MultiPolygon or `null`), `source`, `observedAt` (the image acquisition in UTC), and a boolean `simulated`. Flood runs also supply `beforeObservedAt`. A null geometry clears a layer and sends its ID in `deleted.estimates`. A result older than the published acquisition returns HTTP 409. Use loopback or HTTPS when transmitting the publishing token.

The response includes the revision and a GeoJSON `feature` or `null`. `/updates` sends changed estimates in the `estimates` FeatureCollection. Model and region determine a stable ID so an updated layer replaces its earlier geometry. The server sets `estimated: true` and Copernicus attribution on the output. Use `SAOL_ESTIMATE_TOKEN` for these requests and `SAOL_WRITE_KEY` for dashboard changes and alerts.

## Alerts by SMS

The dashboard's **Send alert** button texts chosen team members. The server sends the messages through [Vonage](https://www.vonage.com/communications-apis/), so the credentials and the phone numbers never reach a browser.

| Setting | Meaning |
| --- | --- |
| `ALERT_CONTACTS` | Who can be alerted: `Name=+number` pairs separated by commas, e.g. `Emin=+35387…,Gleb=+35385…` |
| `VONAGE_API_KEY`, `VONAGE_API_SECRET` | From the Vonage API dashboard home page (dashboard.nexmo.com) |
| `VONAGE_SMS_FROM` | Sender name or number. Default `SAOL`. |

**Vonage free trial:**
- Messages only go to verified test numbers. Add each recipient under **Numbers → Test numbers**; a PIN goes to the phone.
- Each SMS gets "[FREE SMS DEMO, TEST MESSAGE]" added until the account is topped up.

Restart the server after changing settings; on start it says whether SMS alerts are on.

| Method and path | Does |
| --- | --- |
| `GET /alerts` | `{ "configured", "provider", "contacts": [{ "id": "gleb", "name": "Gleb", "number": "+353 •••• 0199" }] }`. Numbers are masked. |
| `POST /alerts` | `{ "contactIds": ["gleb"], "message": "…" }` → `{ "results": [{ "contactId", "name", "ok", "error"? }] }` |

- **Key:** both endpoints need the authority key, reading included, because messages cost money and reveal who's on the team.
- **Message length:** a message is at most 320 characters, which is two SMS.
- **Errors:** each recipient succeeds or fails on its own. The answer is 200 if any succeeded, 502 if all failed, with Vonage's reason per recipient.

SMS needs the mobile phone network. It suits alerting known responders while the network is up, not public warnings: public warnings in the EU go out through cell broadcast (EU-Alert).

## Simulated calls

The dashboard's **Ring phones** button rings the SAOL app on every phone listening to `GET /events`. The phone network isn't used, and the call costs nothing. The app shows a full-screen incoming call and loops a ring tone (`app/assets/sounds/ringtone.wav`) until the call is answered or declined. Answer plays the pre-made attention message (`app/assets/sounds/attention.m4a`) once and shows the typed message. A phone only rings while the app is open and connected to this server.

| Method and path | Does |
| --- | --- |
| `POST /calls` | `{ "message": "…" }` (optional, at most 320 characters) → `{ "id", "phones" }`, where `phones` is how many apps were listening (dashboards, which connect with `/events?client=dashboard`, aren't counted). Needs the authority key. |

Each listening app receives `event: call` with `data: { "id", "message", "at", "simulated": true }`.

## Code layout

```
run.sh           starts or restarts the server for a demo, loading data the first time
src/
  main.ts        starts the server
  auth.ts        the authority key for changes
  alerts.ts      SMS alerts: contacts, checks, sending
  senders/       vonage.ts: sends SMS through Vonage
  advertise.ts   announces the server to phones with Bonjour
  flood-replay.ts  the forecast replays' layers for /updates (flood and fire)
  flood-arrival.ts when the replay's water reaches each automatic incident suggestion
  import-floods.ts  loads flood outlines from a GeoJSON file
  http.ts        routes, request handling, event stream
  store.ts       SQLite schema, reads and writes, change tracking
  geojson.ts     records → shared GeoJSON features
  validation.ts  request body checks
  types.ts       record types and allowed values
test/            node:test specs for the store and the HTTP API
data/            the database file (not committed)
```

Every write takes the next value of one global revision counter. Deleted records are kept with `deletedAt` set, so `updates` can report deletions to phones that were offline.
