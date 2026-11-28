// Ring the SAOL app on every connected phone: a simulated call, no phone network.
// The app rings until answered, then shows and speaks the message.

import { useState } from 'react';
import { KeyRequiredError, ringPhones } from '../api/client';
import { SMS_LIMIT } from './alertMessage';

interface Props {
  initialMessage: string;
  onNeedKey(): void;
  onClose(): void;
}

export function CallDialog({ initialMessage, onNeedKey, onClose }: Props) {
  const [message, setMessage] = useState(initialMessage);
  const [ringing, setRinging] = useState(false);
  const [rang, setRang] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const limit = SMS_LIMIT;

  const ring = async () => {
    setRinging(true);
    setError(null);
    try {
      setRang(await ringPhones(message.trim()));
    } catch (e) {
      if (e instanceof KeyRequiredError) onNeedKey();
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRinging(false);
    }
  };

  return (
    <div className="key-prompt-backdrop" onClick={onClose}>
      <form
        className="key-prompt alert-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="call-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
        onSubmit={(e) => { e.preventDefault(); void ring(); }}
      >
        <h2 id="call-title">Ring phones</h2>

        {rang === null ? (
          <>
            <p className="muted small">
              Simulated call: every phone with the SAOL app open and connected rings. When answered, the app shows
              the message. Free, and no phone network is involved.
            </p>
            <label className="alert-message">
              <span className="muted small">Message (optional)</span>
              <textarea rows={4} value={message} maxLength={limit} onChange={(e) => setMessage(e.target.value)}
                placeholder="What should they know or do?" />
              <span className="muted small">{message.length}/{limit}</span>
            </label>
            {error && <p className="alert-text small">{error}</p>}
            <div className="form-actions">
              <button type="submit" className="button-primary" disabled={ringing}>
                {ringing ? 'Ringing…' : 'Ring phones'}
              </button>
              <button type="button" className="button-quiet" onClick={onClose}>Cancel</button>
            </div>
          </>
        ) : (
          <>
            <p className="small" aria-live="polite">
              {rang === 0
                ? 'No phone with the SAOL app is connected right now. Open the app and check it shows the server as live.'
                : `Ringing ${rang} ${rang === 1 ? 'phone' : 'phones'} (simulated call).`}
            </p>
            <div className="form-actions">
              <button type="button" className="button-primary" onClick={onClose}>Done</button>
              <button type="button" className="button-quiet" onClick={() => setRang(null)}>Ring again</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
