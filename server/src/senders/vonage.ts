// Sends SMS and places calls through Vonage (vonage.com, formerly Nexmo).
//
// Settings (server/.env):
//   VONAGE_API_KEY, VONAGE_API_SECRET   SMS. From the Vonage API dashboard home page.
//   VONAGE_SMS_FROM                     Sender name or number for SMS. Default "SAOL".
//   VONAGE_APPLICATION_ID,
//   VONAGE_PRIVATE_KEY_PATH,
//   VONAGE_VOICE_FROM                   Calls (optional). A Vonage application with
//                                       Voice turned on, its private key file, and a
//                                       Vonage number linked to it.
//
// On a free trial, Vonage only delivers to its verified test numbers, and adds
// "[FREE SMS DEMO, TEST MESSAGE]" to each SMS until the account is topped up.

import { createPrivateKey, randomUUID, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Channel, Provider } from '../alerts.ts';

const SMS_URL = 'https://rest.nexmo.com/sms/json';
const CALLS_URL = 'https://api.nexmo.com/v1/calls';

export interface VonageSettings {
  apiKey: string;
  apiSecret: string;
  smsFrom: string;
  voice?: { applicationId: string; privateKey: KeyObject; from: string };
}

/** Reads Vonage settings, or returns null if SMS isn't configured. Throws if a key file can't be read. */
export function vonageSettingsFromEnv(env: NodeJS.ProcessEnv, baseDir: string): VonageSettings | null {
  const apiKey = env.VONAGE_API_KEY?.trim();
  const apiSecret = env.VONAGE_API_SECRET?.trim();
  if (!apiKey || !apiSecret) return null;

  const applicationId = env.VONAGE_APPLICATION_ID?.trim();
  const keyPath = env.VONAGE_PRIVATE_KEY_PATH?.trim();
  const voiceFrom = digits(env.VONAGE_VOICE_FROM ?? '');
  const voice = applicationId && keyPath && voiceFrom
    ? {
      applicationId,
      privateKey: createPrivateKey(readFileSync(keyPath.startsWith('/') ? keyPath : `${baseDir}/${keyPath}`)),
      from: voiceFrom,
    }
    : undefined;

  return { apiKey, apiSecret, smsFrom: env.VONAGE_SMS_FROM?.trim() || 'SAOL', voice };
}

export function vonageProvider(settings: VonageSettings): Provider {
  return {
    name: 'Vonage',
    channels: settings.voice ? ['sms', 'call'] : ['sms'],
    send: (channel: Channel, to: string, message: string) =>
      channel === 'sms' ? sendSms(settings, to, message) : placeCall(settings, to, message),
  };
}

// ---------------------------------------------------------------------------
// SMS: https://developer.vonage.com/en/api/sms
// ---------------------------------------------------------------------------

async function sendSms(settings: VonageSettings, to: string, message: string): Promise<{ sid: string }> {
  const response = await fetch(SMS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      api_key: settings.apiKey,
      api_secret: settings.apiSecret,
      from: settings.smsFrom,
      to: digits(to),
      text: message,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json().catch(() => ({}))) as {
    messages?: { status?: string; 'message-id'?: string; 'error-text'?: string }[];
  };
  const result = body.messages?.[0];
  if (!response.ok || !result || result.status !== '0' || !result['message-id']) {
    throw new Error(`Vonage: ${result?.['error-text'] ?? `answered ${response.status}`}${result?.status ? ` (status ${result.status})` : ''}`);
  }
  return { sid: result['message-id'] };
}

// ---------------------------------------------------------------------------
// Calls: https://developer.vonage.com/en/api/voice — reads the message aloud.
// ---------------------------------------------------------------------------

async function placeCall(settings: VonageSettings, to: string, message: string): Promise<{ sid: string }> {
  if (!settings.voice) {
    throw new Error('Calls need VONAGE_APPLICATION_ID, VONAGE_PRIVATE_KEY_PATH and VONAGE_VOICE_FROM');
  }
  const response = await fetch(CALLS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${applicationToken(settings.voice.applicationId, settings.voice.privateKey)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      to: [{ type: 'phone', number: digits(to) }],
      from: { type: 'phone', number: settings.voice.from },
      ncco: [
        { action: 'talk', text: `SAOL alert. ${message}`, language: 'en-GB' },
        { action: 'talk', text: `Again: ${message}`, language: 'en-GB' },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json().catch(() => ({}))) as { uuid?: string; title?: string; detail?: string };
  if (!response.ok || !body.uuid) {
    throw new Error(`Vonage: ${body.detail ?? body.title ?? `answered ${response.status}`}`);
  }
  return { sid: body.uuid };
}

/** A short-lived JWT for the Voice API, signed with the application's private key (RS256). */
export function applicationToken(applicationId: string, privateKey: KeyObject, now = Date.now()): string {
  const issuedAt = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({
    application_id: applicationId,
    iat: issuedAt,
    exp: issuedAt + 300,
    jti: randomUUID(),
  }));
  const signature = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function base64url(text: string): string {
  return Buffer.from(text).toString('base64url');
}

/** "+353 87 555 0142" → "353875550142", the format Vonage expects. */
function digits(number: string): string {
  return number.replace(/\D/g, '');
}
