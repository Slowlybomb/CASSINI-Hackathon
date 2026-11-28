// Dialog asking for the authority key the SAOL server needs for changes.

import { useState } from 'react';

interface Props {
  onSubmit(key: string): void;
  onCancel(): void;
}

export function KeyPrompt({ onSubmit, onCancel }: Props) {
  const [key, setKey] = useState('');

  return (
    <div className="key-prompt-backdrop" onClick={onCancel}>
      <form
        className="key-prompt"
        role="dialog"
        aria-modal="true"
        aria-labelledby="key-prompt-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) onSubmit(key);
        }}
      >
        <h2 id="key-prompt-title">Authority key</h2>
        <p className="muted small">
          This server only accepts changes from authorities. Enter the key you were given.
          It is kept until this tab closes.
        </p>
        <input
          autoFocus
          type="password"
          autoComplete="off"
          aria-label="Authority key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <div className="form-actions">
          <button type="submit" className="button-primary" disabled={!key.trim()}>Unlock editing</button>
          <button type="button" className="button-quiet" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
