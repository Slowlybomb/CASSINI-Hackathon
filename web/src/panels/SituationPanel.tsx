// Left panel: hazards from the feed, then incidents and refuges from the SAOL server.

import { useState } from 'react';
import {
  capitalise,
  INCIDENT_TYPE_LABELS,
  SEVERITY_ORDER,
  type Incident,
  type KhersonStage,
  type Refuge,
} from '../api/types';
import type { ConnectionState } from '../api/useServerData';
import { formatRelative, formatUtc, kindLabel } from '../data/format';
import { isHazard, provenanceOf } from '../data/scenario';
import type { Situation } from '../data/sources';
import { SHAPE_LABELS, type Shape } from '../editing/draft';
import type { Selection } from '../map/SituationMap';
import { ProvenanceChip } from './ProvenanceChip';

interface Props {
  situation: Situation;
  refuges: Refuge[];
  incidents: Incident[];
  connection: ConnectionState;
  /** The server needs the authority key for changes and none is entered. */
  locked: boolean;
  selection: Selection | null;
  estimatesConfigured: boolean;
  drawing: boolean;
  demoStage: KhersonStage | null;
  publishingReplay: boolean;
  onReplay(stage: KhersonStage): void;
  onSelect(selection: Selection): void;
  onAddRefuge(): void;
  onAddIncident(shape: Shape): void;
  onUnlock(): void;
  onSendAlert(): void;
  onRingPhones(): void;
  onConfirmProposal(id: string): void;
  onDismissProposal(id: string): void;
}

const SHAPES: Shape[] = ['Point', 'LineString', 'Polygon'];

export function SituationPanel(props: Props) {
  const { situation, refuges, incidents, connection, selection, estimatesConfigured, drawing, onSelect } = props;
  const [choosingShape, setChoosingShape] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const isSelected = (type: Selection['type'], id: string) => selection?.type === type && selection.id === id;
  const canEdit = connection === 'online' && !props.locked && !drawing;

  const hazards = situation.features.filter(isHazard);
  const active = incidents
    .filter((i) => i.status === 'active')
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.reportedAt.localeCompare(a.reportedAt));
  const resolved = incidents.filter((i) => i.status === 'resolved');
  const proposals = incidents
    .filter((i) => i.status === 'proposed')
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.title.localeCompare(b.title));

  const incidentRow = (incident: Incident) => (
    <li key={incident.id}>
      <button
        className={`list-row${isSelected('incident', incident.id) ? ' is-selected' : ''}${incident.status === 'resolved' ? ' is-resolved' : ''}`}
        onClick={() => onSelect({ type: 'incident', id: incident.id })}
      >
        <span className={`swatch swatch-severity-${incident.severity}`} aria-hidden="true" />
        <span className="list-row-text">
          <span className="list-row-title">{incident.title}</span>
          <span className="muted small">
            {INCIDENT_TYPE_LABELS[incident.type]} · {formatUtc(new Date(incident.reportedAt))}
          </span>
        </span>
        <span className={`chip chip-severity-${incident.severity}`}>{capitalise(incident.severity)}</span>
      </button>
    </li>
  );

  return (
    <aside className="panel panel-left" aria-label="Situation">
      <p className={`connection connection-${connection}`}>
        <span className="connection-dot" aria-hidden="true" />
        {connection === 'online' ? 'Connected to SAOL server' : connection === 'connecting' ? 'Connecting to SAOL server…' : 'SAOL server unreachable · refuges and incidents can’t be changed'}
      </p>
      <p className="lock-row">
        <span className="muted small">SMS to the team</span>
        <button className="button-quiet button-small-inline" disabled={connection !== 'online'} onClick={props.onSendAlert}>Send alert</button>
      </p>
      <p className="lock-row">
        <span className="muted small">Simulated call to app phones</span>
        <button className="button-quiet button-small-inline" disabled={connection !== 'online'} onClick={props.onRingPhones}>Ring phones</button>
      </p>
      {connection === 'online' && props.locked && (
        <p className="lock-row">
          <span className="muted small">Editing locked</span>
          <button className="button-quiet button-small-inline" onClick={props.onUnlock}>Enter authority key</button>
        </p>
      )}

      {props.demoStage !== null && (
        <section>
          <h2>Kherson exercise</h2>
          <p className="muted small" aria-live="polite">
            {props.demoStage === 'off' ? 'Ready to publish the simulated route.'
              : props.demoStage === 'initial' ? 'Initial route published to phones.'
              : 'Simulated closure and detour published to phones.'}
          </p>
          <div className="section-header">
            <button className="button-primary" disabled={!canEdit || props.publishingReplay}
              onClick={() => props.onReplay(props.demoStage === 'initial' ? 'closure' : 'initial')}>
              {props.demoStage === 'off' ? 'Start exercise'
                : props.demoStage === 'initial' ? 'Publish bridge closure' : 'Reset exercise'}
            </button>
            {props.demoStage !== 'off' && (
              <button className="button-quiet" disabled={!canEdit || props.publishingReplay}
                onClick={() => props.onReplay('off')}>End</button>
            )}
          </div>
        </section>
      )}

      <section>
        <h2>Hazards</h2>
        {hazards.length === 0 ? (
          <p className="muted empty">No hazards reported yet.</p>
        ) : (
          <ul className="list">
            {hazards.map((feature) => (
              <li key={feature.id}>
                <button
                  className={`list-row${isSelected('feature', feature.id) ? ' is-selected' : ''}`}
                  onClick={() => onSelect({ type: 'feature', id: feature.id })}
                >
                  <span className={`swatch swatch-${feature.estimated ? 'estimate' : feature.kind === 'flood' ? 'flood' : 'other'}`} aria-hidden="true" />
                  <span className="list-row-text">
                    <span className="list-row-title">{feature.label}</span>
                    <span className="muted small">
                      {kindLabel(feature.kind)}{feature.observedAt && ` · ${formatUtc(feature.observedAt)}`}
                    </span>
                    {feature.properties.revision === undefined && feature.observedAt && situation.updatedAt && (
                      <span className="muted small">{formatRelative(feature.observedAt, situation.updatedAt)}</span>
                    )}
                  </span>
                  <ProvenanceChip provenance={provenanceOf(feature)} />
                  {feature.estimated && feature.simulated && <ProvenanceChip provenance="Simulated" />}
                </button>
              </li>
            ))}
          </ul>
        )}
        {!estimatesConfigured && <p className="muted small empty">No model estimates yet.</p>}
      </section>

      <section>
        <div className="section-header">
          <h2>Incidents</h2>
          <button className="button-quiet" disabled={!canEdit} aria-expanded={choosingShape} onClick={() => setChoosingShape((c) => !c)}>
            {choosingShape ? 'Cancel' : 'Add incident'}
          </button>
        </div>
        {choosingShape && (
          <div className="shape-choice" role="group" aria-label="Incident shape">
            <span className="muted small">Mark it as</span>
            {SHAPES.map((shape) => (
              <button key={shape} className="button-quiet button-small-inline" onClick={() => { setChoosingShape(false); props.onAddIncident(shape); }}>
                {SHAPE_LABELS[shape]}
              </button>
            ))}
          </div>
        )}
        {proposals.length > 0 && (
          <div className="review-list" aria-label="Incidents to review">
            <p className="small review-heading">
              To review ({proposals.length}) <span className="muted">· suggested automatically, not shown on phones</span>
            </p>
            <ul className="list">
              {proposals.map((incident) => (
                <li key={incident.id} className="review-row">
                  <button
                    className={`list-row${isSelected('incident', incident.id) ? ' is-selected' : ''}`}
                    onClick={() => onSelect({ type: 'incident', id: incident.id })}
                  >
                    <span className={`swatch swatch-severity-${incident.severity}`} aria-hidden="true" />
                    <span className="list-row-text">
                      <span className="list-row-title">{incident.title}</span>
                      <span className="muted small">{INCIDENT_TYPE_LABELS[incident.type]} · proposed</span>
                    </span>
                  </button>
                  <span className="review-actions">
                    <button className="button-quiet button-small-inline" disabled={!canEdit}
                      onClick={() => props.onConfirmProposal(incident.id)}>Confirm</button>
                    <button className="button-quiet button-small-inline" disabled={!canEdit}
                      onClick={() => props.onDismissProposal(incident.id)}>Dismiss</button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {active.length === 0
          ? <p className="muted empty">No active incidents.</p>
          : <ul className="list">{active.map(incidentRow)}</ul>}
        {resolved.length > 0 && (
          <>
            <button className="text-button small" aria-expanded={showResolved} onClick={() => setShowResolved((s) => !s)}>
              {showResolved ? 'Hide' : 'Show'} resolved ({resolved.length})
            </button>
            {showResolved && <ul className="list">{resolved.map(incidentRow)}</ul>}
          </>
        )}
      </section>

      <section>
        <div className="section-header">
          <h2>Refuges</h2>
          <button className="button-quiet" disabled={!canEdit} onClick={props.onAddRefuge}>Add refuge</button>
        </div>
        {refuges.length === 0 ? (
          <p className="muted empty">No refuges designated yet.</p>
        ) : (
          <ul className="list">
            {refuges.map((refuge) => (
              <li key={refuge.id}>
                <button
                  className={`list-row${isSelected('refuge', refuge.id) ? ' is-selected' : ''}`}
                  onClick={() => onSelect({ type: 'refuge', id: refuge.id })}
                >
                  <span className="swatch swatch-refuge" aria-hidden="true" />
                  <span className="list-row-text">
                    <span className="list-row-title">{refuge.name}</span>
                    <span className="muted small">{refuge.capacity !== null ? `Capacity ${refuge.capacity}` : 'Capacity not set'}</span>
                  </span>
                  <span className={`chip chip-status-${refuge.status}`}>{capitalise(refuge.status)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="notice">Refuges and incidents are shared with the SAOL phone app. Follow official emergency instructions.</p>
      </section>
    </aside>
  );
}
