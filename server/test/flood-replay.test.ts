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

/** A square area at `lon`, so each layer is recognisable. */
const square = (lon: number) => {
  const east = Math.round((lon + 0.01) * 1e6) / 1e6;
  return { type: 'Polygon', coordinates: [[[lon, 46.6], [east, 46.6], [east, 46.61], [lon, 46.61], [lon, 46.6]]] };
};

const frame = (hoursAfter: number, layers: { observed?: number; forecast?: number; remainder?: number; prediction?: number }, simulated = true) => ({
  hoursAfter,
  at: new Date(Date.UTC(2023, 5, 5, 23, 50) + hoursAfter * 3_600_000).toISOString().replace('.000', ''),
  simulated,
  attribution: 'Flood extent: UNOSAT / ICEYE, CC BY-SA',
  confidence: 0.88,
  coverage: 0.76,
  falseAlarm: 0.2,
  observed: layers.observed === undefined ? null : square(layers.observed),
  forecast: layers.forecast === undefined ? null : square(layers.forecast),
  remainder: layers.remainder === undefined ? null : square(layers.remainder),
  prediction: layers.prediction === undefined ? null : square(layers.prediction),
});

const ids = (collection: { features: { id: string }[] }) => collection.features.map((f) => f.id);

describe('flood forecast replay', () => {
  let observedFlood = '';

  it('starts with no frames and refuses steps until frames are loaded', async () => {
    const created = await call('POST', '/floods', { name: 'Observed flood', geometry: square(32.0) });
    observedFlood = created.body.id;
    assert.deepEqual((await call('GET', '/flood-replay')).body, { step: null, frames: [] });
    const refused = await call('POST', '/flood-replay', { frame: 0, phase: 'forecast' });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /floods\/frames\.py/);
  });

  it('stores frames and lists their times', async () => {
    assert.equal((await call('DELETE', '/flood-replay/frames')).status, 204);
    await call('PUT', '/flood-replay/frames/0', frame(3, { observed: 32.1, forecast: 32.2, remainder: 32.3, prediction: 32.6 }));
    await call('PUT', '/flood-replay/frames/1', frame(6, { observed: 32.4, forecast: 32.5 }, false));
    const { body } = await call('GET', '/flood-replay');
    assert.equal(body.step, null);
    assert.deepEqual(body.frames.map((f: { hoursAfter: number; simulated: boolean }) => [f.hoursAfter, f.simulated]), [[3, true], [6, false]]);
    // Not running: phones still get the observed flood.
    const updates = (await call('GET', '/updates')).body;
    assert.deepEqual(ids(updates.floods), [observedFlood]);
  });

  it('serves the whole forecast for comparison, apart from what phones receive', async () => {
    const { body } = await call('GET', '/flood-replay/frames/0/prediction');
    assert.equal(body.feature.id, 'flood-replay-prediction');
    assert.deepEqual(body.feature.geometry, square(32.6));
    assert.equal(body.feature.properties.estimated, true);
    assert.equal((await call('GET', '/flood-replay/frames/1/prediction')).body.feature, null, 'no prediction uploaded');
    assert.equal((await call('GET', '/flood-replay/frames/7/prediction')).status, 404);
    const updates = (await call('GET', '/updates')).body;
    assert.ok(!JSON.stringify(updates).includes('flood-replay-prediction'));
  });

  it('rejects bad frames and steps', async () => {
    assert.equal((await call('PUT', '/flood-replay/frames/2', { ...frame(9, {}), hoursAfter: -1 })).status, 400);
    assert.equal((await call('PUT', '/flood-replay/frames/2', { ...frame(9, {}), confidence: 88 })).status, 400);
    assert.equal((await call('PUT', '/flood-replay/frames/2', { ...frame(9, {}), observed: { type: 'Point', coordinates: [32, 46] } })).status, 400);
    assert.equal((await call('POST', '/flood-replay', { frame: 2, phase: 'forecast' })).status, 400);
    assert.equal((await call('POST', '/flood-replay', { frame: 0, phase: 'later' })).status, 400);
  });

  it('shows the first forecast with no water yet, in place of the observed flood', async () => {
    const before = (await call('GET', '/health')).body.revision;
    const set = await call('POST', '/flood-replay', { frame: 0, phase: 'forecast' });
    assert.deepEqual(set.body.step, { frame: 0, phase: 'forecast' });

    const updates = (await call('GET', `/updates?since=${before}`)).body;
    assert.deepEqual(ids(updates.floods), []);
    assert.deepEqual(ids(updates.estimates), ['flood-replay-forecast']);
    const forecast = updates.estimates.features[0];
    assert.deepEqual(forecast.geometry, square(32.2));
    assert.equal(forecast.properties.kind, 'flood');
    assert.equal(forecast.properties.estimated, true);
    assert.equal(forecast.properties.simulated, true);
    assert.equal(forecast.properties.observedAt, '2023-06-06T02:50:00Z');
    assert.ok(updates.deleted.floods.includes(observedFlood), 'the observed flood is hidden');
    assert.ok(updates.deleted.floods.includes('flood-replay-water'));
    assert.deepEqual(updates.floodReplay.step, { frame: 0, phase: 'forecast' });
    // Confidence is known before the reveal; the measured scores aren't sent yet.
    assert.equal(forecast.properties.confidence, 0.88);
    assert.match(forecast.properties.description, /confidence 88% \(simulated\)/);
    const [first] = updates.floodReplay.frames;
    assert.deepEqual([first.confidence, first.coverage, first.falseAlarm], [0.88, null, null]);
  });

  it('reveals the observed water and keeps only the forecast beyond it', async () => {
    const before = (await call('GET', '/health')).body.revision;
    await call('POST', '/flood-replay', { frame: 0, phase: 'observed' });
    const updates = (await call('GET', `/updates?since=${before}`)).body;
    assert.deepEqual(updates.floods.features.map((f: { id: string; geometry: unknown }) => [f.id, f.geometry]),
      [['flood-replay-water', square(32.1)]]);
    assert.equal(updates.floods.features[0].properties.simulated, true);
    assert.deepEqual(updates.estimates.features[0].geometry, square(32.3));
    const [first, second] = updates.floodReplay.frames;
    assert.deepEqual([first.coverage, first.falseAlarm], [0.76, 0.2], 'measured once revealed');
    assert.equal(second.coverage, null, 'later frames still hidden');
    assert.match(updates.estimates.features[0].properties.description, /covered 76% of the observed water/);
  });

  it("shows the next forecast over the previous frame's water, and drops an empty layer", async () => {
    await call('POST', '/flood-replay', { frame: 1, phase: 'forecast' });
    const before = (await call('GET', '/health')).body.revision;
    const forecast = (await call('GET', '/updates')).body;
    assert.deepEqual(forecast.floods.features[0].geometry, square(32.1), 'previous frame water');
    assert.deepEqual(forecast.estimates.features[0].geometry, square(32.5));

    await call('POST', '/flood-replay', { frame: 1, phase: 'observed' });
    const revealed = (await call('GET', `/updates?since=${before}`)).body;
    assert.deepEqual(revealed.floods.features[0].geometry, square(32.4));
    assert.equal(revealed.floods.features[0].properties.simulated, false, 'the last frame is the survey');
    assert.deepEqual(ids(revealed.estimates), []);
    assert.ok(revealed.deleted.estimates.includes('flood-replay-forecast'), 'no remainder: forecast removed');
  });

  it('keeps the observed flood hidden when it changes during the replay', async () => {
    const before = (await call('GET', '/health')).body.revision;
    await call('PATCH', `/floods/${observedFlood}`, { name: 'Observed flood, updated' });
    const updates = (await call('GET', `/updates?since=${before}`)).body;
    assert.deepEqual(ids(updates.floods), []);
    assert.ok(updates.deleted.floods.includes(observedFlood));
  });

  it('ends: removes the replay layers and sends the observed flood again', async () => {
    const before = (await call('GET', '/health')).body.revision;
    await call('POST', '/flood-replay', { step: null });
    const updates = (await call('GET', `/updates?since=${before}`)).body;
    assert.deepEqual(ids(updates.floods), [observedFlood]);
    assert.ok(updates.deleted.floods.includes('flood-replay-water'));
    assert.ok(updates.deleted.estimates.includes('flood-replay-forecast'));
    assert.equal(updates.floodReplay.step, null);
  });

  it('ends when the frames are cleared', async () => {
    await call('POST', '/flood-replay', { frame: 0, phase: 'forecast' });
    await call('DELETE', '/flood-replay/frames');
    assert.deepEqual((await call('GET', '/flood-replay')).body, { step: null, frames: [] });
  });

  it('needs the authority key to step the replay', async () => {
    const locked = createApi(new Store(':memory:'), { writeKey: 'secret' });
    await new Promise<void>((done) => locked.listen(0, '127.0.0.1', done));
    try {
      const url = `http://127.0.0.1:${(locked.address() as AddressInfo).port}/api/v1/flood-replay`;
      const response = await fetch(url, { method: 'POST', body: JSON.stringify({ step: null }) });
      assert.equal(response.status, 401);
    } finally {
      locked.closeAllConnections();
      locked.close();
    }
  });
});

describe('incidents during the flood replay', () => {
  const gated = new Store(':memory:');
  const api = createApi(gated);
  let url = '';
  before(async () => {
    await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(api.address() as AddressInfo).port}/api/v1`;
  });
  after(() => {
    api.closeAllConnections();
    api.close();
  });
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${url}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
  /** Water from 32.10 east to `east`, 46.60 to 46.61. */
  const water = (east: number) => ({
    type: 'Polygon', coordinates: [[[32.1, 46.6], [east, 46.6], [east, 46.61], [32.1, 46.61], [32.1, 46.6]]],
  });
  const point = (lon: number) => ({ type: 'Point', coordinates: [lon, 46.605] });
  const frameWith = (observed: object, hoursAfter: number) => ({
    hoursAfter, at: '2023-06-06T02:50:00Z', simulated: true, observed, forecast: null, remainder: null,
  });
  const titles = (updates: { incidents: { features: { properties: { label: string } }[] } }) =>
    updates.incidents.features.map((f) => f.properties.label).sort();

  it('shows a suggestion only once the water shown has reached it', async () => {
    await send('PUT', '/flood-replay/frames/0', frameWith(water(32.11), 3));
    await send('PUT', '/flood-replay/frames/1', frameWith(water(32.14), 6));
    const suggestion = (title: string, lon: number) =>
      send('POST', '/incidents', { type: 'bridge_closed', title, geometry: point(lon), status: 'proposed' });
    await suggestion('Near the dam', 32.105);       // in the first frame's water
    await suggestion('Downstream', 32.13);           // reached in the second frame
    await suggestion('Bridge over the channel', 32.1435); // 270 m from the final water, as close as it gets
    await suggestion('Far away', 33.0);              // not near the flood at all
    await send('POST', '/incidents', { type: 'people_trapped', title: 'Reported by hand', geometry: point(32.13) });

    const at = async (step: object) => {
      const before = (await send('GET', '/health')).revision;
      await send('POST', '/flood-replay', step);
      return send('GET', `/updates?proposed=1&since=${before}`);
    };
    const first = await at({ frame: 0, phase: 'forecast' });
    assert.deepEqual(titles(first), ['Far away', 'Reported by hand'], 'no water yet');
    assert.equal(first.deleted.incidents.length, 3);

    assert.deepEqual(titles(await at({ frame: 0, phase: 'observed' })), ['Far away', 'Near the dam', 'Reported by hand']);
    assert.deepEqual(titles(await at({ frame: 1, phase: 'forecast' })), ['Far away', 'Near the dam', 'Reported by hand'],
      'the forecast alone reveals nothing');
    assert.deepEqual(titles(await at({ frame: 1, phase: 'observed' })),
      ['Bridge over the channel', 'Downstream', 'Far away', 'Near the dam', 'Reported by hand']);
  });

  it('hides a suggestion that changes before the water reaches it, and shows all when the replay ends', async () => {
    await send('POST', '/flood-replay', { frame: 0, phase: 'observed' });
    const before = (await send('GET', '/health')).revision;
    const downstream = (await send('GET', '/incidents?status=all')).features.find(
      (f: { properties: { label: string } }) => f.properties.label === 'Downstream');
    await send('PATCH', `/incidents/${downstream.id}`, { severity: 'high' });
    const updates = await send('GET', `/updates?proposed=1&since=${before}`);
    assert.deepEqual(titles(updates), []);
    assert.ok(updates.deleted.incidents.includes(downstream.id));

    const ended = await send('GET', `/updates?proposed=1&since=${(await send('GET', '/health')).revision}`);
    assert.deepEqual(titles(ended), []);
    await send('POST', '/flood-replay', { step: null });
    assert.equal(titles(await send('GET', '/updates?proposed=1')).length, 5);
  });
});
