// Details-panel form for a new or existing incident. Changes are sent on Save.

import { useState } from 'react';
import {
  capitalise,
  INCIDENT_STATUSES,
  INCIDENT_TYPE_LABELS,
  INCIDENT_TYPES,
  SEVERITIES,
  type IncidentFields,
  type IncidentStatus,
  type IncidentType,
  type Severity,
} from '../api/types';
import { SHAPE_LABELS } from '../editing/draft';

interface Props {
  /** The saved incident, or the starting values for a new one. */
  initial: IncidentFields;
  isNew: boolean;
  /** Shown for saved incidents, in UTC. */
  reportedAt?: string;
  onSave(fields: IncidentFields): Promise<void>;
  onDelete?(): Promise<void>;
  onCancel(): void;
}

export function IncidentEditor({ initial, isNew, reportedAt, onSave, onDelete, onCancel }: Props) {
  const [type, setType] = useState<IncidentType>(initial.type);
  const [severity, setSeverity] = useState<Severity>(initial.severity);
  // Saving a proposal confirms it: it becomes active unless set to resolved.
  const isProposal = initial.status === 'proposed';
  const [status, setStatus] = useState<IncidentStatus>(isProposal ? 'active' : initial.status);
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!title.trim()) return;
    setSaving(true);
    await onSave({ type, severity, status, title: title.trim(), description: description.trim(), geometry: initial.geometry });
    setSaving(false);
  };

  return (
    <form className="editor" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p className="muted small">
        {isNew ? 'New incident' : 'Incident'} · {SHAPE_LABELS[initial.geometry.type]}
        {reportedAt && ` · reported ${reportedAt}`}
      </p>

      <label>
        <span>Type</span>
        <select
          value={type}
          onChange={(e) => {
            const next = e.target.value as IncidentType;
            // Suggest a title from the type until the user writes their own.
            if (!title.trim() || title === INCIDENT_TYPE_LABELS[type]) setTitle(INCIDENT_TYPE_LABELS[next]);
            setType(next);
          }}
        >
          {INCIDENT_TYPES.map((t) => <option key={t} value={t}>{INCIDENT_TYPE_LABELS[t]}</option>)}
        </select>
      </label>

      <label>
        <span>Title</span>
        <input autoFocus required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Short summary" />
      </label>

      <fieldset>
        <legend>Severity</legend>
        <div className="segmented">
          {SEVERITIES.map((s) => (
            <button key={s} type="button" aria-pressed={severity === s} className={severity === s ? `is-selected severity-${s}` : ''} onClick={() => setSeverity(s)}>
              {capitalise(s)}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>Status</legend>
        <div className="segmented">
          {INCIDENT_STATUSES.map((s) => (
            <button key={s} type="button" aria-pressed={status === s} className={status === s ? 'is-selected' : ''} onClick={() => setStatus(s)}>
              {capitalise(s)}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="label-top">
        <span>Details</span>
        <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What's happening, access, who's on scene…" />
      </label>

      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={saving || !title.trim()}>
          {saving ? 'Saving…' : isNew ? 'Save incident' : isProposal ? 'Confirm and save' : 'Save'}
        </button>
        <button type="button" className="button-quiet" onClick={onCancel}>Cancel</button>
        {onDelete && (
          <button type="button" className="button-quiet button-danger" onClick={() => void onDelete()}>Delete</button>
        )}
      </div>
    </form>
  );
}
