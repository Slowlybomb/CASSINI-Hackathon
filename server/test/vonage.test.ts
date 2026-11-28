import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { afterEach, describe, it, mock } from 'node:test';
import { alertServiceFromEnv } from '../src/alerts.ts';
import { applicationToken, vonageProvider } from '../src/senders/vonage.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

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

const smsOnly = vonageProvider({ apiKey: 'key', apiSecret: 'secret', smsFrom: 'SAOL' });
const withVoice = vonageProvider({
  apiKey: 'key', apiSecret: 'secret', smsFrom: 'SAOL',
  voice: { applicationId: 'app-123', privateKey, from: '447700900000' },
});

describe('Vonage SMS', () => {
  it('sends the text to the number without + or spaces', async () => {
    fakeFetch(200, { 'message-count': '1', messages: [{ status: '0', 'message-id': 'msg-1' }] });
    const { sid } = await smsOnly.send('sms', '+353 87 555 0142', 'Bridge closed');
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
    await assert.rejects(smsOnly.send('sms', '+353855550199', 'Hi'), /Non White-listed Destination.*status 29/);
  });
});

describe('Vonage calls', () => {
  it('are only offered with a Voice application set up', () => {
    assert.deepEqual(smsOnly.channels, ['sms']);
    assert.deepEqual(withVoice.channels, ['sms', 'call']);
  });

  it('read the message aloud through the Voice API', async () => {
    fakeFetch(201, { uuid: 'call-1', status: 'started' });
    const { sid } = await withVoice.send('call', '+353855550199', 'Evacuate Korabel');
    assert.equal(sid, 'call-1');
    assert.equal(captured[0].url, 'https://api.nexmo.com/v1/calls');
    const body = JSON.parse(String(captured[0].init.body));
    assert.deepEqual(body.to, [{ type: 'phone', number: '353855550199' }]);
    assert.match(body.ncco[0].text, /Evacuate Korabel/);
    assert.match((captured[0].init.headers as Record<string, string>).Authorization, /^Bearer /);
  });

  it('sign a JWT that the public key verifies', () => {
    const token = applicationToken('app-123', privateKey, Date.parse('2026-11-28T12:00:00Z'));
    const [header, payload, signature] = token.split('.');
    assert.ok(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url')));
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    assert.equal(claims.application_id, 'app-123');
    assert.equal(claims.exp - claims.iat, 300);
  });
});

describe('choosing the provider', () => {
  const contacts = 'Emin=+353875550142';
  it('uses Vonage when its keys are set', () => {
    const service = alertServiceFromEnv({ VONAGE_API_KEY: 'k', VONAGE_API_SECRET: 's', ALERT_CONTACTS: contacts }, '.');
    assert.equal(service.provider, 'Vonage');
    assert.deepEqual(service.channels, ['sms']);
  });

  it('is off without any provider settings', () => {
    const service = alertServiceFromEnv({ ALERT_CONTACTS: contacts }, '.');
    assert.equal(service.configured, false);
    assert.equal(service.provider, null);
  });
});
