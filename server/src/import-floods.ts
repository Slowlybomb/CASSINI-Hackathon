// Sends flood outlines from a GeoJSON file to a running SAOL server, so phones
// get them with their next update.
//
//   npm run import-floods -- path/to/floods.geojson [http://localhost:8787]
//
// Imports every Polygon or MultiPolygon feature whose `kind` is "flood" or
// missing. Uses `label` (or `name`), `source`, `observedAt` and `attribution`
// from the feature's properties.

import { readFileSync } from 'node:fs';

const [file, server = 'http://localhost:8787'] = process.argv.slice(2);
if (!file) {
  console.error('Usage: npm run import-floods -- <file.geojson> [server URL]');
  process.exit(1);
}

type Json = Record<string, unknown>;
const data = JSON.parse(readFileSync(file, 'utf8')) as Json;
const features = (data.type === 'FeatureCollection' ? data.features : [data]) as Json[];

const floods = features.filter((feature) => {
  const geometry = feature.geometry as Json | null;
  const kind = (feature.properties as Json | null)?.kind;
  return (geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon') && (kind === undefined || kind === 'flood');
});
if (floods.length === 0) {
  console.error(`No flood polygons in ${file}`);
  process.exit(1);
}

let failed = 0;
for (const feature of floods) {
  const p = (feature.properties ?? {}) as Json;
  const body: Json = {
    name: p.label ?? p.name ?? 'Flood area',
    geometry: feature.geometry,
    ...(typeof p.source === 'string' ? { source: p.source } : {}),
    ...(typeof p.observedAt === 'string' ? { observedAt: p.observedAt } : {}),
    ...(typeof p.attribution === 'string' ? { attribution: p.attribution } : {}),
  };
  const response = await fetch(`${server.replace(/\/+$/, '')}/api/v1/floods`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // The authority key, if the server needs one (SAOL_WRITE_KEY in server/.env).
      ...(process.env.SAOL_WRITE_KEY ? { Authorization: `Bearer ${process.env.SAOL_WRITE_KEY.trim()}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const reply = (await response.json()) as Json;
  if (response.status === 201) {
    console.log(`Imported "${body.name}" as ${reply.id}`);
  } else {
    failed++;
    console.error(`Could not import "${body.name}": ${reply.error ?? response.status}`);
  }
}
process.exit(failed ? 1 : 0);
