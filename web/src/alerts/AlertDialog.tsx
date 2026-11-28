// Send an SMS or place a phone call to chosen contacts, through the SAOL server.

import { useEffect, useState } from 'react';
import {
  KeyRequiredError,
  listAlertContacts,
  sendAlert,
  type AlertChannel,
  type AlertContact,
  type AlertResult,
} from '../api/client';
import { CALL_LIMIT, SMS_LIMIT } from './alertMessage';

interface Props {
  initialMessage: string;
  onNeedKey(): void;
  onClose(): void;
}

type Load = { state: 'loading' } | { state: 'off' } | { state: 'locked' } | { state: 'error'; message: string }
  | { state: 'ready'; provider: string; channels: AlertChannel[]; contacts: AlertContact[] };

export function AlertDialog({ initialMessage, onNeedKey, onClose }: Props) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [channel, setChannel] = useState<AlertChannel>('sms');
  const [message, setMessage] = useState(initialMessage);
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<AlertResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const limit = channel === 'sms' ? SMS_LIMIT : CALL_LIMIT;

  useEffect(() => {
    listAlertContacts().then(
      ({ configured, provider, channels, contacts }) => {
        if (!configured || channels.length === 0) return setLoad({ state: 'off' });
        setLoad({ state: 'ready', provider: provider ?? 'the provider', channels, contacts });
        setChannel(channels[0]);
        setChosen(new Set(contacts.map((c) => c.id)));
      },
      (e) => setLoad(e instanceof KeyRequiredError ? { state: 'locked' } : { state: 'error', message: String(e?.message ?? e) }),
    );
  }, []);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      setResults(await sendAlert(channel, [...chosen], message.trim()));
    } catch (e) {
      if (e instanceof KeyRequiredError) onNeedKey();
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const toggle = (id: string) => setChosen((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div className="key-prompt-backdrop" onClick={onClose}>
      <form
        className="key-prompt alert-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="alert-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
        onSubmit={(e) => { e.preventDefault(); void send(); }}
      >
        <h2 id="alert-title">Send alert</h2>

        {load.state === 'loading' && <p className="muted small">Loading contacts…</p>}
        {load.state === 'off' && (
          <p className="muted small">SMS and calls aren’t set up on the server. Add the Vonage settings to server/.env and restart it.</p>
        )}
        {load.state === 'locked' && (
          <p className="muted small">
            Sending alerts needs the authority key.{' '}
            <button type="button" className="button-quiet button-small-inline" onClick={onNeedKey}>Enter authority key</button>
          </p>
        )}
        {load.state === 'error' && <p className="alert-text small">{load.message}</p>}

        {load.state === 'ready' && !results && (
          <>
            <fieldset className="alert-recipients">
              <legend className="muted small">To</legend>
              {load.contacts.map((contact) => (
                <label key={contact.id} className="checkbox-row">
                  <input type="checkbox" checked={chosen.has(contact.id)} onChange={() => toggle(contact.id)} />
                  <span>{contact.name}</span>
                  <span className="muted small">{contact.number}</span>
                </label>
              ))}
            </fieldset>

            <div className="segmented" role="radiogroup" aria-label="How to send">
              {load.channels.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={channel === c} className={channel === c ? 'is-selected' : ''} onClick={() => setChannel(c)}>
                  {c === 'sms' ? 'SMS' : 'Phone call'}
                </button>
              ))}
            </div>

            <label className="alert-message">
              <span className="muted small">{channel === 'sms' ? 'Message' : 'Message (read aloud twice)'}</span>
              <textarea rows={4} value={message} maxLength={limit} onChange={(e) => setMessage(e.target.value)} placeholder="What should they know or do?" />
              <span className={`muted small${message.length > limit ? ' alert-text' : ''}`}>{message.length}/{limit}</span>
            </label>

            {error && <p className="alert-text small">{error}</p>}
            <p className="muted small">
              Sent through {load.provider}. Messages and calls cost money, and a free trial only reaches verified numbers.
              {!load.channels.includes('call') && ' Calls aren’t set up on the server.'}
            </p>

            <div className="form-actions">
              <button
                type="submit"
                className="button-primary"
                disabled={sending || chosen.size === 0 || !message.trim() || message.length > limit}
              >
                {sending ? 'Sending…' : channel === 'sms' ? `Send SMS (${chosen.size})` : `Call (${chosen.size})`}
              </button>
              <button type="button" className="button-quiet" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}

        {results && (
          <>
            <ul className="alert-results">
              {results.map((r) => (
                <li key={r.contactId} className={r.ok ? '' : 'alert-text'}>
                  {r.ok ? '✓' : '✗'} {r.name}: {r.ok ? (channel === 'sms' ? 'SMS sent' : 'calling') : r.error}
                </li>
              ))}
            </ul>
            <div className="form-actions">
              <button type="button" className="button-primary" onClick={onClose}>Done</button>
              <button type="button" className="button-quiet" onClick={() => setResults(null)}>Send another</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
