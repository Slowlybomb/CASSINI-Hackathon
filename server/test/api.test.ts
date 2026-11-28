import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApi } from '../src/http.ts';
import { Store } from '../src/store.ts';

const store = new Store(':memory:');
const server = createApi(store);
let base = '';

before(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const call = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

describe('refuges API', () => {
  it('creates a refuge and returns it in the shared feature format', async () => {
    const { status, body } = await call('POST', '/refuges', { name: 'School No. 12', position: [32.61, 46.64], capacity: 400 });
    assert.equal(status, 201);
    assert.equal(body.type, 'Feature');
    assert.equal(body.properties.kind, 'refuge');
    assert.equal(body.properties.label, 'School No. 12');
    assert.equal(body.properties.status, 'open');
    assert.match(body.properties.observedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.deepEqual(body.geometry, { type: 'Point', coordinates: [32.61, 46.64] });
  });

  it('rejects invalid input with a clear message', async () => {
    const missing = await call('POST', '/refuges', { position: [32.61, 46.64] });
    assert.equal(missing.status, 400);
    assert.match(missing.body.error, /name/);
    const badStatus = await call('POST', '/refuges', { name: 'X', position: [32.61, 46.64], status: 'maybe' });
    assert.match(badStatus.body.error, /open, full, closed/);
    const outside = await call('POST', '/refuges', { name: 'X', position: [200, 46] });
    assert.equal(outside.status, 400);
  });

  it('updates and deletes', async () => {
    const { body: created } = await call('POST', '/refuges', { name: 'Gym', position: [32.6, 46.6] });
    const { body: updated } = await call('PATCH', `/refuges/${created.id}`, { status: 'full', capacity: 120 });
    assert.equal(updated.properties.status, 'full');
    assert.equal((await call('DELETE', `/refuges/${created.id}`)).status, 204);
    assert.equal((await call('GET', `/refuges/${created.id}`)).status, 404);
  });
});

describe('incidents API', () => {
  it('maps a bridge closure at a point to the existing closure kind', async () => {
    const { body } = await call('POST', '/incidents', {
      type: 'bridge_closed', severity: 'high', title: 'Bridge closed',
      geometry: { type: 'Point', coordinates: [32.60275, 46.64032] },
    });
    assert.equal(body.properties.kind, 'closure');
    assert.equal(body.properties.incidentType, 'bridge_closed');
    assert.equal(body.properties.status, 'active');
  });

  it('uses the incident kind for other types and for lines and areas', async () => {
    const { body: area } = await call('POST', '/incidents', {
      type: 'evacuation_needed', severity: 'critical', title: 'Evacuate Korabel', description: 'Rising water',
      geometry: { type: 'Polygon', coordinates: [[[32.58, 46.61], [32.6, 46.61], [32.6, 46.62], [32.58, 46.61]]] },
    });
    assert.equal(area.properties.kind, 'incident');
    const { body: line } = await call('POST', '/incidents', {
      type: 'road_closure', title: 'Road closed',
      geometry: { type: 'LineString', coordinates: [[32.6, 46.63], [32.61, 46.635]] },
    });
    assert.equal(line.properties.kind, 'incident');
  });

  it('rejects an open area ring', async () => {
    const { status, body } = await call('POST', '/incidents', {
      type: 'other', title: 'X',
      geometry: { type: 'Polygon', coordinates: [[[32.58, 46.61], [32.6, 46.61], [32.6, 46.62], [32.59, 46.62]]] },
    });
    assert.equal(status, 400);
    assert.match(body.error, /closed/);
  });

  it('filters by status', async () => {
    const { body: incident } = await call('POST', '/incidents', {
      type: 'flooded_road', title: 'Flooded', geometry: { type: 'Point', coordinates: [32.6, 46.6] },
    });
    await call('PATCH', `/incidents/${incident.id}`, { status: 'resolved' });
    const { body: active } = await call('GET', '/incidents?status=active');
    assert.ok(active.features.every((f: { properties: { status: string } }) => f.properties.status === 'active'));
    const { body: resolved } = await call('GET', '/incidents?status=resolved');
    assert.ok(resolved.features.some((f: { id: string }) => f.id === incident.id));
  });
});

describe('updates API for phones and dashboards', () => {
  it('prevents caches from serving a stale snapshot after a change notification', async () => {
    const response = await fetch(`${base}/updates`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await response.body?.cancel();
  });

  it('returns changes and deletions since a revision', async () => {
    const { body: start } = await call('GET', '/health');
    const { body: refuge } = await call('POST', '/refuges', { name: 'Library', position: [32.62, 46.64] });
    const { body: incident } = await call('POST', '/incidents', {
      type: 'people_trapped', severity: 'critical', title: 'Family on roof', geometry: { type: 'Point', coordinates: [32.59, 46.62] },
    });
    await call('DELETE', `/incidents/${incident.id}`);

    const { body } = await call('GET', `/updates?since=${start.revision}`);
    assert.equal(body.revision, start.revision + 3);
    assert.deepEqual(body.refuges.features.map((f: { id: string }) => f.id), [refuge.id]);
    assert.equal(body.incidents.features.length, 0);
    assert.deepEqual(body.deleted.incidents, [incident.id]);

    const { body: none } = await call('GET', `/updates?since=${body.revision}`);
    assert.equal(none.refuges.features.length + none.incidents.features.length + none.deleted.incidents.length, 0);
  });

  it('rejects a bad revision', async () => {
    assert.equal((await call('GET', '/updates?since=abc')).status, 400);
  });
});

describe('routing', () => {
  it('answers unknown paths and methods', async () => {
    assert.equal((await call('GET', '/nope')).status, 404);
    assert.equal((await call('PUT', '/refuges')).status, 405);
  });
});

describe('flood areas API', () => {
  const square = (lon: number, lat: number) => [[
    [lon, lat], [lon + 0.01, lat], [lon + 0.01, lat + 0.01], [lon, lat + 0.01], [lon, lat],
  ]];

  it('creates a flood area as a "flood" feature with its source and credit', async () => {
    const { status, body } = await call('POST', '/floods', {
      name: 'Observed flood water',
      geometry: { type: 'MultiPolygon', coordinates: [square(32.6, 46.6), square(32.7, 46.6)] },
      source: 'UNOSAT, ICEYE radar',
      observedAt: '2023-06-07T13:01:00Z',
      attribution: 'Flood extent: UNOSAT / ICEYE, CC BY-SA',
    });
    assert.equal(status, 201);
    assert.equal(body.properties.kind, 'flood');
    assert.equal(body.properties.label, 'Observed flood water');
    assert.equal(body.properties.observedAt, '2023-06-07T13:01:00Z');
    assert.equal(body.properties.attribution, 'Flood extent: UNOSAT / ICEYE, CC BY-SA');
    assert.equal(body.properties.simulated, false);
    assert.equal(body.geometry.type, 'MultiPolygon');
  });

  it('rejects an open ring and a point', async () => {
    const open = await call('POST', '/floods', {
      name: 'Bad', geometry: { type: 'Polygon', coordinates: [[[32.6, 46.6], [32.61, 46.6], [32.61, 46.61], [32.6, 46.62]]] },
    });
    assert.equal(open.status, 400);
    const point = await call('POST', '/floods', { name: 'Bad', geometry: { type: 'Point', coordinates: [32.6, 46.6] } });
    assert.equal(point.status, 400);
  });

  it('sends created and deleted flood areas to phones', async () => {
    const { body: start } = await call('GET', '/health');
    const { body: flood } = await call('POST', '/floods', { name: 'Riverbank', geometry: { type: 'Polygon', coordinates: square(32.5, 46.5) } });
    const { body: changes } = await call('GET', `/updates?since=${start.revision}`);
    assert.deepEqual(changes.floods.features.map((f: { id: string }) => f.id), [flood.id]);

    await call('DELETE', `/floods/${flood.id}`);
    const { body: after } = await call('GET', `/updates?since=${changes.revision}`);
    assert.equal(after.floods.features.length, 0);
    assert.deepEqual(after.deleted.floods, [flood.id]);
  });
});
