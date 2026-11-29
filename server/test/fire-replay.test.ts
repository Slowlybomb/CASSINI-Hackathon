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

const square = (lon: number) => {
  const east = Math.round((lon + 0.01) * 1e6) / 1e6;
  return { type: 'Polygon', coordinates: [[[lon, 46.53], [east, 46.53], [east, 46.54], [lon, 46.54], [lon, 46.53]]] };
};

const frame = (hoursAfter: number, layers: { observed?: number; forecast?: number; remainder?: number; prediction?: number }, simulated = true) => ({
  hoursAfter,
  at: new Date(Date.UTC(2023, 5, 6, 8, 56) + hoursAfter * 3_600_000).toISOString().replace('.000', ''),
  simulated,
  attribution: 'Contains modified Copernicus Sentinel data 2023',
  confidence: 0.3,
  coverage: 0.7,
  falseAlarm: 0.6,
  observed: layers.observed === undefined ? null : square(layers.observed),
  forecast: layers.forecast === undefined ? null : square(layers.forecast),
  remainder: layers.remainder === undefined ? null : square(layers.remainder),
  prediction: layers.prediction === undefined ? null : square(layers.prediction),
});

const info = {
  title: 'Oleshky Sands fire',
  origin: [32.792, 46.5359],
  startedAt: '2023-06-06T08:56:00Z',
  comparison: { forecastHa: 1081, observedHa: 566, observedVsEffisIou: 0.25 },
  reference: {
    label: 'EFFIS burnt area (216540, 219342)',
    source: 'EFFIS burnt areas 2023',
    observedAt: '2023-06-09T00:09:00Z',
    attribution: 'EFFIS',
    geometry: square(32.9),
  },
};

const ids = (collection: { features: { id: string }[] }) => collection.features.map((f) => f.id);

describe('fire forecast replay', () => {
  let observedFlood = '';

  it('refuses steps until frames are loaded', async () => {
    observedFlood = (await call('POST', '/floods', { name: 'Observed flood', geometry: square(32.0) })).body.id;
    assert.deepEqual((await call('GET', '/fire-replay')).body, { step: null, frames: [] });
    const refused = await call('POST', '/fire-replay', { frame: 0, phase: 'forecast' });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /fires\/frames\.py/);
  });

  it('stores frames and info apart from the flood replay', async () => {
    await call('PUT', '/fire-replay/frames/0', frame(3, { observed: 32.1, forecast: 32.2, remainder: 32.3, prediction: 32.4 }));
    await call('PUT', '/fire-replay/frames/1', frame(48, { observed: 32.5, forecast: 32.6, remainder: 32.7, prediction: 32.8 }, false));
    assert.equal((await call('PUT', '/fire-replay/info', info)).status, 200);
    const { body } = await call('GET', '/fire-replay');
    assert.deepEqual(body.frames.map((f: { hoursAfter: number }) => f.hoursAfter), [3, 48]);
    assert.equal(body.info.title, 'Oleshky Sands fire');
    assert.deepEqual(body.info.origin, [32.792, 46.5359]);
    assert.equal(body.info.reference.label, 'EFFIS burnt area (216540, 219342)');
    assert.equal(body.info.reference.geometry, undefined, 'the outline is fetched separately');
    assert.equal(body.info.comparison, null, 'final scores wait for the last reveal');
    assert.deepEqual((await call('GET', '/flood-replay')).body.frames, []);
  });

  it('rejects malformed info', async () => {
    assert.equal((await call('PUT', '/fire-replay/info', { ...info, startedAt: 'yesterday' })).status, 400);
    assert.equal((await call('PUT', '/fire-replay/info', { ...info, comparison: { 'bad key': 1 } })).status, 400);
    assert.equal((await call('PUT', '/fire-replay/info', { ...info, reference: { ...info.reference, geometry: null } })).status, 400);
  });

  it('serves the reference outline and the whole forecast for the dashboard', async () => {
    const reference = (await call('GET', '/fire-replay/reference')).body.feature;
    assert.equal(reference.id, 'fire-replay-reference');
    assert.equal(reference.properties.reference, true);
    assert.equal(reference.properties.kind, 'fire');
    const prediction = (await call('GET', '/fire-replay/frames/1/prediction')).body.feature;
    assert.equal(prediction.id, 'fire-replay-prediction');
    assert.deepEqual(prediction.geometry, square(32.8));
  });

  it('sends the forecast in place of estimates, and keeps the observed flood', async () => {
    const since = (await call('GET', '/updates')).body.revision;
    await call('POST', '/fire-replay', { frame: 0, phase: 'forecast' });
    const updates = (await call('GET', `/updates?since=${since}`)).body;
    assert.deepEqual(ids(updates.fires), ['fire-replay-forecast']);
    const [forecast] = updates.fires.features;
    assert.equal(forecast.properties.kind, 'fire');
    assert.equal(forecast.properties.estimated, true);
    assert.deepEqual(forecast.geometry, square(32.2));
    assert.ok(updates.deleted.fires.includes('fire-replay-burnt'));
    assert.deepEqual(ids(updates.floods), [observedFlood]);
    assert.deepEqual(updates.fireReplay.step, { frame: 0, phase: 'forecast' });
  });

  it('reveals the burnt land and the final scores at the last frame', async () => {
    await call('POST', '/fire-replay', { frame: 1, phase: 'observed' });
    const updates = (await call('GET', '/updates')).body;
    const burnt = updates.fires.features.find((f: { id: string }) => f.id === 'fire-replay-burnt');
    assert.deepEqual(burnt.geometry, square(32.5));
    assert.equal(burnt.properties.simulated, false);
    assert.match(burnt.properties.description, /Sentinel-2/);
    const remainder = updates.fires.features.find((f: { id: string }) => f.id === 'fire-replay-forecast');
    assert.deepEqual(remainder.geometry, square(32.7));
    assert.equal(updates.fireReplay.info.comparison.observedVsEffisIou, 0.25);
  });

  it('steps both replays together', async () => {
    await call('PUT', '/flood-replay/frames/0', frame(3, { observed: 33.1, forecast: 33.2 }));
    await call('PUT', '/flood-replay/frames/1', frame(48, { observed: 33.3, forecast: 33.4 }, false));
    const since = (await call('GET', '/updates')).body.revision;
    await call('POST', '/flood-replay', { frame: 0, phase: 'forecast' });
    const updates = (await call('GET', `/updates?since=${since}`)).body;
    assert.deepEqual(updates.floodReplay.step, { frame: 0, phase: 'forecast' });
    assert.deepEqual(updates.fireReplay.step, { frame: 0, phase: 'forecast' });
    assert.deepEqual(ids(updates.estimates), ['flood-replay-forecast']);
    assert.deepEqual(ids(updates.fires), ['fire-replay-forecast']);
    assert.ok(updates.deleted.floods.includes(observedFlood), 'the replay water replaces the observed flood');

    // Revealing through the fire endpoint moves the flood too.
    await call('POST', '/fire-replay', { frame: 1, phase: 'observed' });
    const both = (await call('GET', '/updates')).body;
    assert.deepEqual(both.floodReplay.step, { frame: 1, phase: 'observed' });
    assert.deepEqual(ids(both.floods), ['flood-replay-water']);
    assert.ok(ids(both.fires).includes('fire-replay-burnt'));
  });

  it('ends: keeps the full burnt area and the observed flood', async () => {
    const since = (await call('GET', '/updates')).body.revision;
    await call('POST', '/fire-replay', { step: null });
    const updates = (await call('GET', `/updates?since=${since}`)).body;
    assert.deepEqual(ids(updates.fires), ['fire-observed']);
    const [burnt] = updates.fires.features;
    assert.deepEqual(burnt.geometry, square(32.5));
    assert.equal(burnt.properties.kind, 'fire');
    assert.equal(burnt.properties.simulated, false);
    assert.ok(updates.deleted.fires.includes('fire-replay-forecast'));
    assert.ok(updates.deleted.fires.includes('fire-replay-burnt'));
    assert.deepEqual(ids(updates.floods), [observedFlood]);
    assert.equal(updates.floodReplay.step, null);
  });

  it('stores a held frame\'s own observation time and the starts', async () => {
    await call('PUT', '/fire-replay/frames/1', { ...frame(48, { observed: 32.5 }, false), observedAt: '2023-06-07T13:01:00Z' });
    await call('PUT', '/fire-replay/info', {
      ...info, starts: [{ position: [32.838, 46.543], at: '2023-06-07T08:01:00Z', label: 'Second start' }],
    });
    const { body } = await call('GET', '/fire-replay');
    assert.equal(body.info.starts[0].label, 'Second start');
    await call('POST', '/fire-replay', { frame: 1, phase: 'observed' });
    const burnt = (await call('GET', '/updates')).body.fires.features.find((f: { id: string }) => f.id === 'fire-replay-burnt');
    assert.equal(burnt.properties.observedAt, '2023-06-07T13:01:00Z');
    await call('POST', '/fire-replay', { step: null });
  });

  it('clearing the frames removes the info too', async () => {
    assert.equal((await call('DELETE', '/fire-replay/frames')).status, 204);
    assert.deepEqual((await call('GET', '/fire-replay')).body, { step: null, frames: [] });
    assert.equal((await call('GET', '/fire-replay/reference')).body.feature, null);
    const updates = (await call('GET', '/updates')).body;
    assert.deepEqual(updates.fires.features, []);
  });
});
