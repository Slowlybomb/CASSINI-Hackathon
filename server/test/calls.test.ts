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

const ring = (body: unknown, key: string | null = KEY) =>
  fetch(`${base}/calls`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify(body),
  });

/** Reads the event stream until `count` events have arrived. */
async function readEvents(stream: ReadableStream<Uint8Array>, count: number): Promise<{ event: string; data: unknown }[]> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const events: { event: string; data: unknown }[] = [];
  let text = '';
  while (events.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = text.indexOf('\n\n')) >= 0) {
      const block = text.slice(0, end);
      text = text.slice(end + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) events.push({ event, data: JSON.parse(data) });
    }
  }
  await reader.cancel();
  return events;
}

describe('simulated calls', () => {
  it('need the authority key', async () => {
    assert.equal((await ring({ message: 'Evacuate' }, null)).status, 401);
  });

  it('reject a message longer than 320 characters', async () => {
    assert.equal((await ring({ message: 'x'.repeat(321) })).status, 400);
  });

  it('ring every phone listening to /events', async () => {
    const events = await fetch(`${base}/events`);
    const received = readEvents(events.body!, 2);
    // A dashboard listening too is not counted as a phone.
    const dashboard = new AbortController();
    void fetch(`${base}/events?client=dashboard`, { signal: dashboard.signal }).catch(() => {});
    // Wait until the stream is registered: its hello event has been written.
    await new Promise((done) => setTimeout(done, 50));

    const response = await ring({ message: '  Go to School No. 12  ' });
    assert.equal(response.status, 200);
    const reply = (await response.json()) as { id: string; phones: number };
    assert.equal(reply.phones, 1);
    dashboard.abort();

    const [hello, call] = await received;
    assert.equal(hello.event, 'hello');
    assert.equal(call.event, 'call');
    const data = call.data as { id: string; message: string; simulated: boolean };
    assert.equal(data.id, reply.id);
    assert.equal(data.message, 'Go to School No. 12');
    assert.equal(data.simulated, true);
  });
});
