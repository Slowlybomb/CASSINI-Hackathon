// Send an SMS to chosen contacts, or ring the SAOL app on connected phones
// (a simulated call), through the SAOL server.

import { useEffect, useState } from 'react';
import {
  KeyRequiredError,
  listAlertContacts,
  ringPhones,
  sendAlert,
  type AlertContact,
  type AlertResult,
} from '../api/client';
import { SMS_LIMIT } from './alertMessage';

interface Props {
  initialMessage: string;
  onNeedKey(): void;
  onClose(): void;
}

type Load = { state: 'loading' } | { state: 'off' } | { state: 'locked' } | { state: 'error'; message: string }
  | { state: 'ready'; provider: string; contacts: AlertContact[] };

export function AlertDialog({ initialMessage, onNeedKey, onClose }: Props) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(initialMessage);
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<AlertResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rang, setRang] = useState<number | null>(null);
  const limit = SMS_LIMIT;

  useEffect(() => {
    listAlertContacts().then(
      ({ configured, provider, contacts }) => {
        if (!configured) return setLoad({ state: 'off' });
        setLoad({ state: 'ready', provider: provider ?? 'the provider', contacts });
        setChosen(new Set(contacts.map((c) => c.id)));
      },
      (e) => setLoad(e instanceof KeyRequiredError ? { state: 'locked' } : { state: 'error', message: String(e?.message ?? e) }),
    );
  }, []);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      setResults(await sendAlert([...chosen], message.trim()));
    } catch (e) {
      if (e instanceof KeyRequiredError) onNeedKey();
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const ring = async () => {
    setSending(true);
    setError(null);
    try {
      setRang(await ringPhones(message.trim()));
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
          <p className="muted small">SMS isn’t set up on the server. Add the Vonage settings to server/.env and restart it.</p>
        )}
        {load.state === 'locked' && (
          <p className="muted small">
            Sending alerts needs the authority key.{' '}
            <button type="button" className="button-quiet button-small-inline" onClick={onNeedKey}>Enter authority key</button>
          </p>
        )}
        {load.state === 'error' && <p className="alert-text small">{load.message}</p>}

        {(load.state === 'ready' || load.state === 'off') && !results && rang === null && (
          <>
            {load.state === 'ready' && <fieldset className="alert-recipients">
              <legend className="muted small">To</legend>
              {load.contacts.map((contact) => (
                <label key={contact.id} className="checkbox-row">
                  <input type="checkbox" checked={chosen.has(contact.id)} onChange={() => toggle(contact.id)} />
                  <span>{contact.name}</span>
                  <span className="muted small">{contact.number}</span>
                </label>
              ))}
            </fieldset>}


            <label className="alert-message">
              <span className="muted small">Message</span>
              <textarea rows={4} value={message} maxLength={limit} onChange={(e) => setMessage(e.target.value)} placeholder="What should they know or do?" />
              <span className={`muted small${message.length > limit ? ' alert-text' : ''}`}>{message.length}/{limit}</span>
            </label>

            {error && <p className="alert-text small">{error}</p>}
            {load.state === 'ready' && (
              <p className="muted small">
                Sent through {load.provider}. Messages cost money, and a free trial only reaches verified numbers.
              </p>
            )}
            <p className="muted small">
              Ring app phones plays a simulated call on every phone with the SAOL app open and connected. It is free and shows the message when answered.
            </p>

            <div className="form-actions">
              {load.state === 'ready' && (
                <button
                  type="submit"
                  className="button-primary"
                  disabled={sending || chosen.size === 0 || !message.trim() || message.length > limit}
                >
                  {sending ? 'Sending…' : `Send SMS (${chosen.size})`}
                </button>
              )}
              <button
                type="button"
                className={load.state === 'ready' ? 'button-quiet' : 'button-primary'}
                disabled={sending || message.length > limit}
                onClick={() => void ring()}
              >
                Ring app phones
              </button>
              <button type="button" className="button-quiet" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}

        {rang !== null && (
          <>
            <p className="small">
              {rang === 0
                ? 'No phone with the SAOL app is connected right now.'
                : `Ringing ${rang} ${rang === 1 ? 'phone' : 'phones'} (simulated call).`}
            </p>
            <div className="form-actions">
              <button type="button" className="button-primary" onClick={onClose}>Done</button>
              <button type="button" className="button-quiet" onClick={() => setRang(null)}>Back</button>
            </div>
          </>
        )}

        {results && (
          <>
            <ul className="alert-results">
              {results.map((r) => (
                <li key={r.contactId} className={r.ok ? '' : 'alert-text'}>
                  {r.ok ? '✓' : '✗'} {r.name}: {r.ok ? 'SMS sent' : r.error}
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
