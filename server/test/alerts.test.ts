import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createAlertService, maskNumber, parseContacts, type Channel } from '../src/alerts.ts';
import { createApi } from '../src/http.ts';
import { Store } from '../src/store.ts';

// A fake provider: records what would be sent. Numbers ending in 0000 fail.
const sent: { channel: Channel; to: string; message: string }[] = [];
const fakeSender = async (channel: Channel, to: string, message: string) => {
  if (to.endsWith('0000')) throw new Error('Vonage: unverified number');
  sent.push({ channel, to, message });
  return { sid: `SM${sent.length}` };
};

const contacts = parseContacts('Emin = +353 87 111 2222, Gleb=+353855550199, Broken=+353870000000');
const KEY = 'alerts-test-key';
const provider = { name: 'Fake', channels: ['sms', 'call'] as Channel[], send: fakeSender };
const server = createApi(new Store(':memory:'), { writeKey: KEY, alerts: createAlertService(contacts, provider) });
let base = '';

before(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const call = async (method: string, body?: unknown, key: string | null = KEY) => {
  const response = await fetch(`${base}/alerts`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

describe('contacts', () => {
  it('are read from Name=+number pairs', () => {
    assert.deepEqual(contacts.map((c) => [c.id, c.name, c.number]), [
      ['emin', 'Emin', '+353871112222'],
      ['gleb', 'Gleb', '+353855550199'],
      ['broken', 'Broken', '+353870000000'],
    ]);
  });

  it('skip entries that are not a name and international number', () => {
    assert.equal(parseContacts('Nobody, Local=0871234567, =+353871112222').length, 0);
  });

  it('are listed with masked numbers only, and only with the key', async () => {
    assert.equal((await call('GET', undefined, null)).status, 401);
    const { body } = await call('GET');
    assert.equal(body.configured, true);
    const listed = body.contacts as { number: string }[];
    assert.equal(listed[1].number, maskNumber('+353855550199'));
    assert.ok(!JSON.stringify(body).includes('5550199'), 'full number must not be sent to clients');
  });
});

describe('sending', () => {
  it('sends an SMS to each chosen contact', async () => {
    sent.length = 0;
    const { status, body } = await call('POST', { channel: 'sms', contactIds: ['emin', 'gleb'], message: 'Critical: evacuate Korabel' });
    assert.equal(status, 200);
    assert.deepEqual(sent.map((s) => s.to), ['+353871112222', '+353855550199']);
    assert.ok((body.results as { ok: boolean }[]).every((r) => r.ok));
  });

  it('places a call', async () => {
    sent.length = 0;
    await call('POST', { channel: 'call', contactIds: ['gleb'], message: 'Bridge closed' });
    assert.deepEqual(sent, [{ channel: 'call', to: '+353855550199', message: 'Bridge closed' }]);
  });

  it('reports a failure per recipient without stopping the others', async () => {
    const { status, body } = await call('POST', { channel: 'sms', contactIds: ['broken', 'gleb'], message: 'Test' });
    assert.equal(status, 200);
    const results = body.results as { contactId: string; ok: boolean; error?: string }[];
    assert.equal(results.find((r) => r.contactId === 'broken')?.ok, false);
    assert.match(results.find((r) => r.contactId === 'broken')?.error ?? '', /unverified/);
    assert.equal(results.find((r) => r.contactId === 'gleb')?.ok, true);
  });

  it('answers 502 when every recipient fails', async () => {
    assert.equal((await call('POST', { channel: 'sms', contactIds: ['broken'], message: 'Test' })).status, 502);
  });

  it('rejects bad requests', async () => {
    assert.equal((await call('POST', { channel: 'sms', contactIds: ['gleb'], message: 'Test' }, null)).status, 401);
    assert.equal((await call('POST', { channel: 'fax', contactIds: ['gleb'], message: 'Test' })).status, 400);
    assert.equal((await call('POST', { channel: 'sms', contactIds: ['nobody'], message: 'Test' })).status, 400);
    assert.equal((await call('POST', { channel: 'sms', contactIds: [], message: 'Test' })).status, 400);
    assert.equal((await call('POST', { channel: 'sms', contactIds: ['gleb'], message: '' })).status, 400);
    assert.equal((await call('POST', { channel: 'sms', contactIds: ['gleb'], message: 'x'.repeat(321) })).status, 400);
  });
});

describe('not configured', () => {
  it('says so and refuses to send', async () => {
    const plain = createApi(new Store(':memory:'));
    await new Promise<void>((done) => plain.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(plain.address() as AddressInfo).port}/api/v1/alerts`;
    const listed = (await (await fetch(url)).json()) as { configured: boolean };
    assert.equal(listed.configured, false);
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel: 'sms', contactIds: ['x'], message: 'Hi' }) });
    assert.equal(response.status, 400);
    plain.closeAllConnections();
    plain.close();
  });
});
