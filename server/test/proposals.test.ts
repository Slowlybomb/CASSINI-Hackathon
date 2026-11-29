import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApi } from '../src/http.ts';
import { Store } from '../src/store.ts';

const server = createApi(new Store(':memory:'));
let base = '';

before(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

type Body = { id?: string; error?: string; features?: { id: string; properties: { status: string } }[];
  incidents?: { features: { id: string }[] }; revision?: number };

const call = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Body };
};

const ids = (collection?: { features: { id: string }[] }) => collection?.features.map((f) => f.id) ?? [];

describe('proposed incidents', () => {
  let proposalId = '';

  before(async () => {
    const { status, body } = await call('POST', '/incidents', {
      type: 'bridge_closed', severity: 'high', status: 'proposed', title: 'Bridge possibly cut off',
      geometry: { type: 'Point', coordinates: [32.5953, 46.6263] },
    });
    assert.equal(status, 201);
    proposalId = body.id ?? '';
  });

  it('are hidden from phones', async () => {
    assert.ok(!ids((await call('GET', '/incidents')).body as { features: { id: string }[] }).includes(proposalId));
    assert.ok(!ids((await call('GET', '/updates?since=0')).body.incidents).includes(proposalId));
  });

  it('are shown to the dashboard when it asks', async () => {
    assert.ok(ids((await call('GET', '/updates?since=0&proposed=1')).body.incidents).includes(proposalId));
    const listed = (await call('GET', '/incidents?status=proposed')).body.features ?? [];
    assert.deepEqual(listed.map((f) => f.properties.status), ['proposed']);
  });

  it('reach phones once confirmed', async () => {
    const { body: before } = await call('GET', '/updates?since=0');
    await call('PATCH', `/incidents/${proposalId}`, { status: 'active' });
    const { body } = await call('GET', `/updates?since=${before.revision}`);
    assert.deepEqual(ids(body.incidents), [proposalId]);
  });

  it('cannot be turned back into a proposal', async () => {
    const { status, body } = await call('PATCH', `/incidents/${proposalId}`, { status: 'proposed' });
    assert.equal(status, 400);
    assert.match(body.error ?? '', /active, resolved/);
  });

  it('can be dismissed, which hides them from phones', async () => {
    const { body } = await call('POST', '/incidents', {
      type: 'bridge_closed', severity: 'medium', status: 'proposed', title: 'Dismiss me',
      geometry: { type: 'Point', coordinates: [32.6, 46.6] },
    });
    assert.equal((await call('PATCH', `/incidents/${body.id}`, { status: 'dismissed' })).status, 200);
    assert.ok(!ids((await call('GET', '/updates?since=0')).body.incidents).includes(body.id ?? ''));
    assert.ok(!ids((await call('GET', '/incidents')).body as { features: { id: string }[] }).includes(body.id ?? ''));
  });

  it('reject an unknown status filter', async () => {
    assert.equal((await call('GET', '/incidents?status=maybe')).status, 400);
  });
});

describe('resetting suggestions', () => {
  it('puts confirmed and dismissed suggestions back up for review, and leaves other incidents alone', () => {
    const store = new Store(':memory:');
    const point = { type: 'Point' as const, coordinates: [32.6, 46.6] as [number, number] };
    const base = { type: 'bridge_closed' as const, severity: 'medium' as const, description: '', geometry: point };
    const confirmed = store.createIncident({ ...base, status: 'proposed', title: 'Confirmed' });
    const dismissed = store.createIncident({ ...base, status: 'proposed', title: 'Dismissed' });
    const pending = store.createIncident({ ...base, status: 'proposed', title: 'Still pending' });
    const manual = store.createIncident({ ...base, status: 'active', title: 'Added by hand' });
    store.updateIncident(confirmed.id, { status: 'active' });
    store.updateIncident(dismissed.id, { status: 'dismissed' });

    assert.equal(store.resetSuggestions(), 2);
    const status = (id: string) => store.getIncident(id)?.status;
    assert.deepEqual([status(confirmed.id), status(dismissed.id), status(pending.id), status(manual.id)],
      ['proposed', 'proposed', 'proposed', 'active']);
    assert.equal(store.resetSuggestions(), 0);
  });
});

describe('fire start incidents', () => {
  it('are accepted and reach phones with their type label', async () => {
    const { status, body } = await call('POST', '/incidents', {
      type: 'fire_start', severity: 'high', title: 'Fire start: light sensor',
      geometry: { type: 'Point', coordinates: [32.8, 46.552] },
    });
    assert.equal(status, 201);
    const updates = (await call('GET', '/updates?since=0')).body.incidents as unknown as
      { features: { id: string; properties: { typeLabel: string; kind: string } }[] };
    const feature = updates.features.find((f) => f.id === body.id);
    assert.equal(feature?.properties.typeLabel, 'Fire start');
    assert.equal(feature?.properties.kind, 'incident');
  });
});
