// One details panel at a time: a hazard, a refuge or an
// incident, or the form for a new refuge or incident that's ready to save.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { capitalise, INCIDENT_TYPE_LABELS, type Incident, type IncidentFields } from '../api/types';
import type { ServerData } from '../api/useServerData';
import { formatDistance, formatRelative, formatUtc, kindLabel } from '../data/format';
import { provenanceOf } from '../data/scenario';
import type { Situation } from '../data/sources';
import { draftGeometry, isDrawing, type Draft } from '../editing/draft';
import { IncidentEditor } from '../incidents/IncidentEditor';
import type { Selection } from '../map/SituationMap';
import { RefugeEditor } from '../refuges/RefugeEditor';
import { ProvenanceChip } from './ProvenanceChip';

interface Props {
  situation: Situation;
  selection: Selection | null;
  draft: Draft | null;
  server: ServerData;
  onClose(): void;
  onDraftSaved(selection: Selection): void;
  onDraftCancelled(): void;
}

export function DetailsPanel({ situation, selection, draft, server, onClose, onDraftSaved, onDraftCancelled }: Props) {
  // A finished draft takes the panel until it's saved or cancelled.
  if (draft && !isDrawing(draft)) {
    return (
      <Panel title={draft.kind === 'incident' ? 'New incident' : 'New refuge'} onClose={onDraftCancelled}>
        <DraftForm draft={draft} server={server} onSaved={onDraftSaved} onCancel={onDraftCancelled} />
      </Panel>
    );
  }
  if (!selection || draft) return null;

  let content: ReactNode;
  let title: string;
  switch (selection.type) {
    case 'feature': {
      const feature = situation.features.find((f) => f.id === selection.id);
      title = feature?.label ?? 'Map feature';
      content = <FeatureDetails feature={feature} situation={situation} />;
      break;
    }
    case 'refuge': {
      const refuge = server.refuges.find((r) => r.id === selection.id);
      title = refuge?.name ?? 'Refuge';
      content = refuge ? (
        <RefugeEditor
          key={`${refuge.id}-${refuge.updatedAt}`}
          initial={refuge}
          isNew={false}
          onSave={async (fields) => { await server.updateRefuge(refuge.id, fields); }}
          onDelete={async () => { await server.deleteRefuge(refuge.id); onClose(); }}
          onCancel={onClose}
        />
      ) : <p className="muted">This refuge has been removed.</p>;
      break;
    }
    case 'incident': {
      const incident = server.incidents.find((i) => i.id === selection.id);
      if (incident) return <IncidentDetails key={incident.id} incident={incident} server={server} onClose={onClose} />;
      title = 'Incident';
      content = <p className="muted">This incident has been removed.</p>;
      break;
    }
  }
  return <Panel key={`${selection.type}:${selection.id}`} title={title} focusOnOpen onClose={onClose}>{content}</Panel>;
}

function IncidentDetails({ incident, server, onClose }: {
  incident: Incident;
  server: ServerData;
  onClose(): void;
}) {
  const [editing, setEditing] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const proposed = incident.status === 'proposed';

  const review = async (status: 'active' | 'dismissed') => {
    if (server.locked) {
      server.openKeyPrompt();
      return;
    }
    setReviewing(true);
    const saved = await server.updateIncident(incident.id, { status });
    setReviewing(false);
    if (saved && status === 'dismissed') onClose();
    if (saved && status === 'active') editButton.current?.focus({ preventScroll: true });
  };

  if (editing) {
    return (
      <Panel key="edit" title={incident.title} onClose={onClose}>
        <IncidentEditor
          initial={incident}
          isNew={false}
          reportedAt={formatUtc(new Date(incident.reportedAt))}
          onSave={async (fields) => {
            if (await server.updateIncident(incident.id, fields)) setEditing(false);
          }}
          onDelete={async () => { await server.deleteIncident(incident.id); onClose(); }}
          onCancel={() => setEditing(false)}
        />
      </Panel>
    );
  }

  return (
    <Panel key="preview" title={incident.title} onClose={onClose} focusOnOpen actions={
      <div className="details-actions" role="group" aria-label="Incident actions">
        {proposed && (
          <>
            <button type="button" className="button-primary" disabled={reviewing || server.connection !== 'online'}
              onClick={() => void review('active')}>Confirm</button>
            <button type="button" className="button-quiet" disabled={reviewing || server.connection !== 'online'}
              onClick={() => void review('dismissed')}>Dismiss</button>
          </>
        )}
        <button ref={editButton} type="button" className="button-quiet" disabled={reviewing}
          onClick={() => setEditing(true)} aria-label="Edit incident">Edit</button>
      </div>
    }>
      <div className="incident-preview">
        <p className="incident-summary">
          {capitalise(incident.severity)} severity · {capitalise(incident.status)}
        </p>
        {incident.description && <p className="incident-description">{incident.description}</p>}
      </div>
    </Panel>
  );
}

function Panel({ children, title, actions, focusOnOpen, onClose }: {
  children: ReactNode;
  title: string;
  actions?: ReactNode;
  focusOnOpen?: boolean;
  onClose(): void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (focusOnOpen) closeButton.current?.focus({ preventScroll: true });
  }, [focusOnOpen]);

  return (
    <section className="details" aria-labelledby="map-details-title" onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    }}>
      <div className="details-top">
        <div className="details-header">
          <h2 id="map-details-title">{title}</h2>
          <button ref={closeButton} className="details-close button-quiet" type="button" onClick={onClose}
            aria-label="Close details">Close</button>
        </div>
        {actions}
      </div>
      <div className="details-body" tabIndex={0}>{children}</div>
    </section>
  );
}

function DraftForm({ draft, server, onSaved, onCancel }: {
  draft: Draft;
  server: ServerData;
  onSaved(selection: Selection): void;
  onCancel(): void;
}) {
  if (draft.kind === 'refuge' && draft.position) {
    return (
      <RefugeEditor
        initial={{ name: '', position: draft.position, capacity: null, status: 'open' }}
        isNew
        onSave={async (fields) => {
          const created = await server.createRefuge(fields);
          if (created) onSaved({ type: 'refuge', id: created.id });
        }}
        onCancel={onCancel}
      />
    );
  }
  const geometry = draftGeometry(draft);
  if (!geometry) return null;
  const initial: IncidentFields = {
    type: geometry.type === 'Point' ? 'road_closure' : geometry.type === 'LineString' ? 'flooded_road' : 'evacuation_needed',
    severity: 'medium',
    status: 'active',
    title: '',
    description: '',
    geometry,
  };
  initial.title = INCIDENT_TYPE_LABELS[initial.type];
  return (
    <IncidentEditor
      initial={initial}
      isNew
      onSave={async (fields) => {
        const created = await server.createIncident(fields);
        if (created) onSaved({ type: 'incident', id: created.id });
      }}
      onCancel={onCancel}
    />
  );
}

function FeatureDetails({ situation, feature }: { situation: Situation; feature: Situation['features'][number] | undefined }) {
  if (!feature) return <p className="muted">This feature is no longer in the current update.</p>;
  return (
    <>
      <p className="muted small">{kindLabel(feature.kind)} <ProvenanceChip provenance={provenanceOf(feature)} />
        {feature.estimated && feature.simulated && <> <ProvenanceChip provenance="Simulated" /></>}
      </p>
      <dl>
        <dt>{feature.estimated ? 'Imagery acquired' : 'Time'}</dt>
        <dd>
          {feature.observedAt ? formatUtc(feature.observedAt) : 'Time unavailable'}
          {feature.properties.revision === undefined && feature.observedAt && situation.updatedAt && (
            <span className="muted"> · {formatRelative(feature.observedAt, situation.updatedAt)}</span>
          )}
        </dd>
        {typeof feature.properties.beforeObservedAt === 'string' && (
          <><dt>Baseline imagery</dt><dd>{feature.properties.beforeObservedAt}</dd></>
        )}
        {feature.distanceM && (<><dt>Length</dt><dd>{formatDistance(feature.distanceM)}</dd></>)}
        <dt>Source</dt>
        <dd>{feature.source}</dd>
        {feature.properties.license && (<><dt>Licence</dt><dd>{String(feature.properties.license)}</dd></>)}
      </dl>
    </>
  );
}
