import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { alertServiceFromEnv } from '../src/alerts.ts';
import { vonageProvider } from '../src/senders/vonage.ts';

type Captured = { url: string; init: RequestInit };
const captured: Captured[] = [];
const fakeFetch = (status: number, body: unknown) =>
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    captured.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  });

afterEach(() => {
  mock.restoreAll();
  captured.length = 0;
});

const vonage = vonageProvider({ apiKey: 'key', apiSecret: 'secret', smsFrom: 'SAOL' });

describe('Vonage SMS', () => {
  it('sends the text to the number without + or spaces', async () => {
    fakeFetch(200, { 'message-count': '1', messages: [{ status: '0', 'message-id': 'msg-1' }] });
    const { sid } = await vonage.send('+353 87 555 0142', 'Bridge closed');
    assert.equal(sid, 'msg-1');
    assert.equal(captured[0].url, 'https://rest.nexmo.com/sms/json');
    const form = new URLSearchParams(String(captured[0].init.body));
    assert.equal(form.get('to'), '353875550142');
    assert.equal(form.get('from'), 'SAOL');
    assert.equal(form.get('text'), 'Bridge closed');
    assert.equal(form.get('api_key'), 'key');
  });

  it("reports Vonage's reason when a message is refused", async () => {
    fakeFetch(200, { messages: [{ status: '29', 'error-text': 'Non White-listed Destination - rejected' }] });
    await assert.rejects(vonage.send('+353855550199', 'Hi'), /Non White-listed Destination.*status 29/);
  });
});

describe('alert settings', () => {
  const contacts = 'Emin=+353875550142';

  it('use Vonage when its keys are set', () => {
    const service = alertServiceFromEnv({ VONAGE_API_KEY: 'k', VONAGE_API_SECRET: 's', ALERT_CONTACTS: contacts });
    assert.equal(service.provider, 'Vonage');
    assert.equal(service.configured, true);
  });

  it('are off without the Vonage keys', () => {
    const service = alertServiceFromEnv({ ALERT_CONTACTS: contacts });
    assert.equal(service.configured, false);
    assert.equal(service.provider, null);
  });
});
