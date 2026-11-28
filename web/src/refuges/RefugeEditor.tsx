// Details-panel form for a new or existing refuge. Changes are sent on Save.

import { useState } from 'react';
import { capitalise, REFUGE_STATUSES, type Position, type RefugeFields, type RefugeStatus } from '../api/types';

interface Props {
  /** The saved refuge, or the starting values for a new one. */
  initial: RefugeFields;
  isNew: boolean;
  onSave(fields: RefugeFields): Promise<void>;
  onDelete?(): Promise<void>;
  onCancel(): void;
}

export function RefugeEditor({ initial, isNew, onSave, onDelete, onCancel }: Props) {
  const [name, setName] = useState(initial.name);
  const [capacity, setCapacity] = useState(initial.capacity === null ? '' : String(initial.capacity));
  const [status, setStatus] = useState<RefugeStatus>(initial.status);
  const [saving, setSaving] = useState(false);
  const [lon, lat] = initial.position as Position;

  const submit = async () => {
    if (!name.trim()) return;
    setSaving(true);
    await onSave({
      name: name.trim(),
      position: initial.position,
      capacity: capacity === '' ? null : Math.max(0, Math.round(Number(capacity))),
      status,
    });
    setSaving(false);
  };

  return (
    <form className="editor" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="muted small">{isNew ? 'New refuge' : 'Refuge'}</p>

      <label>
        <span>Name</span>
        <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. School No. 12" />
      </label>

      <label>
        <span>Capacity</span>
        <input type="number" min={0} placeholder="People" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
      </label>

      <fieldset>
        <legend>Status</legend>
        <div className="segmented">
          {REFUGE_STATUSES.map((s) => (
            <button key={s} type="button" aria-pressed={status === s} className={status === s ? 'is-selected' : ''} onClick={() => setStatus(s)}>
              {capitalise(s)}
            </button>
          ))}
        </div>
      </fieldset>

      <p className="muted small">
        {lat.toFixed(5)}, {lon.toFixed(5)}{!isNew && ' · drag the marker to move it'}
      </p>

      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={saving || !name.trim()}>
          {saving ? 'Saving…' : isNew ? 'Save refuge' : 'Save'}
        </button>
        <button type="button" className="button-quiet" onClick={onCancel}>Cancel</button>
        {onDelete && (
          <button type="button" className="button-quiet button-danger" onClick={() => void onDelete()}>Remove</button>
        )}
      </div>
    </form>
  );
}
