// One details panel at a time: a feed hazard, a field station, a refuge or an
// incident, or the form for a new refuge or incident that's ready to save.

import type { ReactNode } from 'react';
import { INCIDENT_TYPE_LABELS, type IncidentFields } from '../api/types';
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
    return <Panel onClose={onDraftCancelled}><DraftForm draft={draft} server={server} onSaved={onDraftSaved} onCancel={onDraftCancelled} /></Panel>;
  }
  if (!selection || draft) return null;

  let content: ReactNode;
  switch (selection.type) {
    case 'feature':
      content = <FeatureDetails situation={situation} id={selection.id} />;
      break;
    case 'station':
      content = <StationDetails situation={situation} id={selection.id} />;
      break;
    case 'refuge': {
      const refuge = server.refuges.find((r) => r.id === selection.id);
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
      content = incident ? (
        <IncidentEditor
          key={`${incident.id}-${incident.updatedAt}`}
          initial={incident}
          isNew={false}
          reportedAt={formatUtc(new Date(incident.reportedAt))}
          onSave={async (fields) => { await server.updateIncident(incident.id, fields); }}
          onDelete={async () => { await server.deleteIncident(incident.id); onClose(); }}
          onCancel={onClose}
        />
      ) : <p className="muted">This incident has been removed.</p>;
      break;
    }
  }
  return <Panel onClose={onClose}>{content}</Panel>;
}

function Panel({ children, onClose }: { children: ReactNode; onClose(): void }) {
  return (
    <section className="details" aria-label="Details">
      <button className="details-close button-quiet" onClick={onClose} aria-label="Close details">×</button>
      {children}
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

function FeatureDetails({ situation, id }: { situation: Situation; id: string }) {
  const feature = situation.features.find((f) => f.id === id);
  if (!feature) return <p className="muted">This feature is no longer in the current update.</p>;
  return (
    <>
      <p className="muted small">{kindLabel(feature.kind)}</p>
      <h3>{feature.label} <ProvenanceChip provenance={provenanceOf(feature)} />
        {feature.estimated && feature.simulated && <> <ProvenanceChip provenance="Simulated" /></>}
      </h3>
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

function StationDetails({ situation, id }: { situation: Situation; id: string }) {
  const readings = situation.reports.filter((r) => r.stationId === id);
  const latest = readings[0];
  if (!latest) return <p className="muted">No readings from this station yet.</p>;
  return (
    <>
      <p className="muted small">Field station · water level</p>
      <h3>{latest.stationLabel} {latest.simulated && <span className="chip chip-simulated">Simulated</span>}</h3>
      <dl>
        <dt>Latest</dt>
        <dd>
          {latest.waterLevelCm} cm above normal at {formatUtc(latest.at)}
          {latest.threshold && <span className="alert-text"> · {latest.threshold}</span>}
        </dd>
        <dt>Delivery</dt>
        <dd>{latest.delivery}</dd>
        <dt>Readings</dt>
        <dd>
          <ol className="readings">
            {readings.slice(0, 12).map((r) => <li key={r.id}>{formatUtc(r.at)}: {r.waterLevelCm} cm</li>)}
          </ol>
        </dd>
      </dl>
    </>
  );
}
