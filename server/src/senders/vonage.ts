// Sends SMS through Vonage (vonage.com, formerly Nexmo).
//
// Settings (server/.env):
//   VONAGE_API_KEY, VONAGE_API_SECRET   from the Vonage API dashboard home page
//   VONAGE_SMS_FROM                     sender name or number. Default "SAOL".
//
// On a free trial, Vonage only delivers to its verified test numbers, and adds
// "[FREE SMS DEMO, TEST MESSAGE]" to each SMS until the account is topped up.

import type { Provider } from '../alerts.ts';

const SMS_URL = 'https://rest.nexmo.com/sms/json';

export interface VonageSettings {
  apiKey: string;
  apiSecret: string;
  smsFrom: string;
}

/** Reads Vonage settings, or returns null if they aren't set. */
export function vonageSettingsFromEnv(env: NodeJS.ProcessEnv): VonageSettings | null {
  const apiKey = env.VONAGE_API_KEY?.trim();
  const apiSecret = env.VONAGE_API_SECRET?.trim();
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret, smsFrom: env.VONAGE_SMS_FROM?.trim() || 'SAOL' };
}

export function vonageProvider(settings: VonageSettings): Provider {
  return { name: 'Vonage', send: (to, message) => sendSms(settings, to, message) };
}

// https://developer.vonage.com/en/api/sms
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

/** "+353 87 555 0142" → "353875550142", the format Vonage expects. */
function digits(number: string): string {
  return number.replace(/\D/g, '');
}
