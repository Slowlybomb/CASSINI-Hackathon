# SAOL server

The API and database behind SAOL. Authorities create and update **refuges** and **incidents** in the [dashboard](../web/README.md), and **flood areas** come from satellite or survey outlines. The [phone app](../app/README.md) downloads them and keeps them for offline use. This is the backend in the [system architecture](../README.md#system-architecture); field telemetry, data fusion and routing aren't part of it yet.

- Node.js 24 or later runs the TypeScript files directly. There's no build step and no runtime dependencies.
- The data is stored in SQLite, in `data/saol.db` (not committed).
- **No authentication yet.** Anyone who can reach the server can change data. Only run it on a network you trust.

## Run it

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
| `SAOL_KHERSON_DEMO` | `0`: set to `1` to enable the Kherson exercise controls on the dashboard. |
| `SAOL_ESTIMATE_TOKEN` | Unset. Set a private token to enable publishing model results. |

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
| `GET /incidents?status=active` | Incidents: `active`, `resolved`, or all if `status` is omitted |
| `POST /incidents` | Create: `{ "type", "title", "geometry", "severity"?, "status"?, "description"?, "reportedAt"? }` |
| `GET` / `PATCH` / `DELETE /incidents/{id}` | As for refuges |
| `GET /floods` | All flood areas, as a FeatureCollection |
| `POST /floods` | Create: `{ "name", "geometry", "source"?, "observedAt"?, "attribution"? }` → 201 Feature |
| `GET` / `PATCH` / `DELETE /floods/{id}` | As for refuges |
| `GET /updates?since={revision}` | Changes after a revision, including deletions. Omit `since` for a full snapshot. |
| `GET /events` | Server-sent events: `change` with `{ "revision" }` after every write |
| `GET /estimates` | Current published model estimates as a GeoJSON FeatureCollection. |
| `PUT /estimates/{model}/{region}` | Publish or clear one model layer. Requires `Authorization: Bearer <token>`. |
| `POST /demo/kherson` | With `SAOL_KHERSON_DEMO=1`, publish the exercise stage from `{ "stage": "initial" \| "closure" \| "off" }`. Returns the selected stage. |

Allowed values:

- Refuge `status`: `open` (default), `full`, `closed`.
- Incident `type`: `road_closure`, `bridge_closed`, `flooded_road`, `people_trapped`, `evacuation_needed`, `other`.
- `severity`: `low`, `medium` (default), `high`, `critical`.
- Incident `status`: `active` (default), `resolved`.
- `geometry`: a GeoJSON `Point`, `LineString` (2 or more positions) or `Polygon` (one closed ring of 3 or more corners).
- Flood area `geometry`: a `Polygon` (outer ring and optional holes) or a `MultiPolygon`. Request bodies may be up to 8 MB, for detailed outlines.

Errors come back as `{ "error": "message" }` with HTTP 400, 404, 405 or 413.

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
  "deleted":   { "refuges": ["id", …], "incidents": ["id", …], "floods": ["id", …] }
}
```

3. Replace stored features by `id`, remove the deleted IDs, and store the new `revision`. A resolved incident arrives as a change with `"status": "resolved"`, so hide it rather than delete it.

Polling `updates` whenever the phone has a connection is enough. While online, a phone can also listen to `GET /events` and fetch updates as soon as a `change` arrives. Everything stays in the phone's local storage, so the last known refuges and incidents remain available offline.

The dashboard reads a full snapshot of refuges, incidents, and flood areas from `GET /updates` when it connects or receives an event. Snapshot responses use `Cache-Control: no-store` so each refresh reads the current server state.

### Kherson exercise

Start the server with `SAOL_KHERSON_DEMO=1 npm start`. In the dashboard’s **Situation** panel, choose **Start exercise**, then **Publish bridge closure**. The phone receives the closure and replacement route together at one revision. **Reset exercise** restores the initial route and **End** removes the exercise features. The stage survives a server restart. Starting the server with the exercise disabled ends any previously published stage.

While enabled, `/updates` includes `demoStage`. A replay change also includes the current `scenario` FeatureCollection and `deleted.scenario` IDs to remove, including any superseded route. The exercise uses the shared historical fixture and keeps simulated points, routes, and closures separate from refuge and incident records entered through the dashboard. The archive flood outline retains its observation time and attribution.

### Model estimates

Use `ml/publish.py` to run inference and submit its output. The API accepts `flood-ensemble` and `fire-s2` for a lowercase region ID such as `kherson`. The request body supplies `geometry` (WGS84 Polygon, MultiPolygon or `null`), `source`, `observedAt` (the image acquisition in UTC), and a boolean `simulated`. Flood runs also supply `beforeObservedAt`. A null geometry clears a layer and sends its ID in `deleted.estimates`. A result older than the published acquisition returns HTTP 409. Use loopback or HTTPS when transmitting the publishing token.

The response includes the revision and a GeoJSON `feature` or `null`. `/updates` sends changed estimates in the `estimates` FeatureCollection. Model and region determine a stable ID so an updated layer replaces its earlier geometry. The server sets `estimated: true` and Copernicus attribution on the output.

## Code layout

```
src/
  main.ts        starts the server
  advertise.ts   announces the server to phones with Bonjour
  import-floods.ts  loads flood outlines from a GeoJSON file
  http.ts        routes, request handling, event stream
  store.ts       SQLite schema (version 2 adds flood areas), reads and writes, change tracking
  geojson.ts     records → shared GeoJSON features
  validation.ts  request body checks
  types.ts       record types and allowed values
test/            node:test specs for the store and the HTTP API
data/            the database file (not committed)
```

Every write takes the next value of one global revision counter. Deleted records are kept with `deletedAt` set, so `updates` can report deletions to phones that were offline.
