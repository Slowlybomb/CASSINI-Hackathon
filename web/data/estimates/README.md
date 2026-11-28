# AI estimates

For live estimates that also sync to the phone, use the [model publisher](../../../ml/README.md#publish-an-estimate-to-saol). Use this folder for historical replay files bundled with the dashboard.

Put model output for the dashboard here as `.geojson` files: one GeoJSON FeatureCollection per file. The dashboard loads every `*.geojson` file in this folder, shows each feature on the map and in the hazard list from its `observedAt` time, and marks it **Estimate**.

Use the shared feature properties from [`app/PLAN.md`](../../../app/PLAN.md#data-handoff):

| Property | Required | Example |
| --- | --- | --- |
| `id` | Yes, unique | `"estimate-flood-spread-1800"` |
| `kind` | Yes | `"flood"` for predicted flood spread. New hazard types such as `"smoke"` or `"fire"` are shown as other hazards. |
| `label` | Yes | `"Estimated flood spread, 18:00 UTC"` |
| `source` | Yes | The model name and version and its input data, e.g. `"SAOL flood model v0.1 (Sentinel-1, 7 Jun 2023)"` |
| `observedAt` | Yes | Time of the input data, ISO 8601 UTC: `"2023-06-07T17:00:00Z"` |
| `estimated` | Yes, `true` | Files with a feature that isn't `estimated: true` are rejected, so model output is never shown as observed. |

Geometry: Polygon or MultiPolygon for areas, LineString for lines (for example a smoke plume axis), Point for spot hazards. Coordinates are longitude then latitude.

The dashboard draws estimates with a faint fill and a dashed outline, so they never look like observed data.

No sample file is committed yet. The first one should come from Ady's model, not be invented.
