import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApi } from '../src/http.ts';
import { Store } from '../src/store.ts';

const KEY = 'test-authority-key';
const server = createApi(new Store(':memory:'), { writeKey: KEY });
let base = '';

before(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const call = (method: string, path: string, key?: string, body?: unknown) =>
  fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(key === undefined ? {} : { Authorization: `Bearer ${key}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const refuge = { name: 'School No. 12', position: [32.61, 46.64] };

describe('authority key', () => {
  it('is reported by /health', async () => {
    const body = (await (await call('GET', '/health')).json()) as { writeProtected: boolean };
    assert.equal(body.writeProtected, true);
  });

  it('refuses writes without the key', async () => {
    const response = await call('POST', '/refuges', undefined, refuge);
    assert.equal(response.status, 401);
    assert.match(((await response.json()) as { error: string }).error, /Authority key/);
  });

  it('refuses writes with the wrong key', async () => {
    assert.equal((await call('POST', '/refuges', 'wrong', refuge)).status, 401);
  });

  it('accepts writes with the key, and checks it on change and delete', async () => {
    const created = await call('POST', '/refuges', KEY, refuge);
    assert.equal(created.status, 201);
    const { id } = (await created.json()) as { id: string };
    assert.equal((await call('PATCH', `/refuges/${id}`, undefined, { status: 'full' })).status, 401);
    assert.equal((await call('PATCH', `/refuges/${id}`, KEY, { status: 'full' })).status, 200);
    assert.equal((await call('DELETE', `/refuges/${id}`)).status, 401);
    assert.equal((await call('DELETE', `/refuges/${id}`, KEY)).status, 204);
  });

  it('keeps reading open for phones and viewers', async () => {
    assert.equal((await call('GET', '/refuges')).status, 200);
    assert.equal((await call('GET', '/updates?since=0')).status, 200);
  });

  it('allows the Authorization header in browsers', async () => {
    const response = await call('OPTIONS', '/refuges');
    assert.match(response.headers.get('access-control-allow-headers') ?? '', /Authorization/);
  });
});
