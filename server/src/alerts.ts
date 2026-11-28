// Alerts by SMS to chosen team members.
//
// The messages go out through Vonage (src/senders/vonage.ts).
// Settings (server/.env, not committed):
//   ALERT_CONTACTS    who can be alerted: Name=+number pairs, e.g. Emin=+353…,Gleb=+353…
//   plus the Vonage settings (see src/senders/vonage.ts).
//
// Phone numbers stay on the server. Clients only see contact names and masked
// numbers, and send alerts by contact ID.

import { vonageProvider, vonageSettingsFromEnv } from './senders/vonage.ts';

export interface Contact {
  id: string;
  name: string;
  number: string;  // E.164, e.g. +353855550199
}

export interface AlertResult {
  contactId: string;
  name: string;
  ok: boolean;
  /** The provider's ID for the message. */
  sid?: string;
  error?: string;
}

/** Sends one SMS. Replaceable in tests. */
export type Sender = (to: string, message: string) => Promise<{ sid: string }>;

/** A messaging service: its name, what it can do, and how it sends. */
export interface Provider {
  name: string;
  send: Sender;
}

export interface AlertService {
  configured: boolean;
  provider: string | null;
  contacts: Contact[];
  send(contactIds: string[], message: string): Promise<AlertResult[]>;
}

export const MAX_SMS_LENGTH = 320;   // two SMS segments

/** Thrown for a request that can't be sent, e.g. an unknown contact. Sent as HTTP 400. */
export class InvalidAlert extends Error {}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/** Builds the service from settings. */
export function alertServiceFromEnv(env: NodeJS.ProcessEnv): AlertService {
  const contacts = parseContacts(env.ALERT_CONTACTS ?? '');
  const vonage = vonageSettingsFromEnv(env);
  return createAlertService(contacts, vonage ? vonageProvider(vonage) : undefined);
}

export function createAlertService(contacts: Contact[], provider?: Provider): AlertService {
  return {
    configured: provider !== undefined && contacts.length > 0,
    provider: provider?.name ?? null,
    contacts,
    async send(contactIds, message) {
      if (!provider) throw new InvalidAlert('SMS is not set up on this server');
      const text = typeof message === 'string' ? message.trim() : '';
      if (!text) throw new InvalidAlert('message must not be empty');
      if (text.length > MAX_SMS_LENGTH) throw new InvalidAlert(`message must be at most ${MAX_SMS_LENGTH} characters`);
      if (!Array.isArray(contactIds) || contactIds.length === 0) throw new InvalidAlert('Choose at least one recipient');

      const recipients = [...new Set(contactIds)].map((id) => {
        const contact = contacts.find((c) => c.id === id);
        if (!contact) throw new InvalidAlert(`Unknown recipient ${String(id)}`);
        return contact;
      });

      // Send to everyone; one failure doesn't stop the others.
      return Promise.all(recipients.map(async (contact): Promise<AlertResult> => {
        try {
          const { sid } = await provider.send(contact.number, text);
          return { contactId: contact.id, name: contact.name, ok: true, sid };
        } catch (error) {
          return { contactId: contact.id, name: contact.name, ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      }));
    },
  };
}

/** "Emin=+353 87 …, Gleb=+353…" → contacts. Skips entries that aren't Name=+number. */
export function parseContacts(text: string): Contact[] {
  const contacts: Contact[] = [];
  for (const entry of text.split(',')) {
    const match = /^\s*([^=\s][^=]*?)\s*=\s*(\+[\d\s]{6,20})\s*$/.exec(entry);
    if (!match) continue;
    const name = match[1];
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `contact-${contacts.length + 1}`;
    contacts.push({ id, name, number: match[2].replace(/\s+/g, '') });
  }
  return contacts;
}

/** "+353855550199" → "+353 •••• 0199", so clients can tell numbers apart without seeing them. */
export function maskNumber(number: string): string {
  return `${number.slice(0, 4)} •••• ${number.slice(-4)}`;
}
