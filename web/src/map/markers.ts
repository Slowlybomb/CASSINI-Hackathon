// HTML markers for point features and field stations.
//
// HTML markers work on every basemap, including the satellite style, which has no
// map fonts for text labels. Each marker pairs its colour with a symbol or text.

import type { FieldReport, ScenarioFeature } from '../data/types';
import { capitalise, INCIDENT_TYPE_LABELS, type Incident, type Refuge } from '../api/types';

const ICONS: Record<string, string> = {
  // House for the refuge
  refuge: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 11h3v9h5v-6h4v6h5v-9h3z"/></svg>',
  // No-entry symbol for a closure
  closure: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><rect x="6" y="10.5" width="12" height="3" fill="#fff"/></svg>',
  // Warning triangle for other incidents
  warning: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 1 21h22L12 2z"/><rect x="11" y="9" width="2" height="6" fill="#fff"/><rect x="11" y="17" width="2" height="2" fill="#fff"/></svg>',
  // Water drop for a field station
  station: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2s-7 8-7 12a7 7 0 0 0 14 0c0-4-7-12-7-12z"/></svg>',
};

/** Marker element for a point feature: refuge, start, closure or another point hazard. */
export function featureMarker(feature: ScenarioFeature, selected: boolean): HTMLElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = `marker marker-${markerKind(feature)}${selected ? ' is-selected' : ''}`;
  element.setAttribute('aria-label', feature.label);
  element.title = feature.label;

  switch (markerKind(feature)) {
    case 'refuge':
      element.innerHTML = ICONS.refuge;
      break;
    case 'closure':
      // DESIGN.md: closure symbol with a dark label chip.
      element.innerHTML = `${ICONS.closure}<span class="marker-chip">${feature.simulated ? 'Simulated closure' : 'Closure'}</span>`;
      break;
    case 'start':
      element.innerHTML = '<span class="marker-ring"></span>';
      break;
    default:
      element.innerHTML = '<span class="marker-dot"></span>';
  }
  return element;
}

/** Marker element for a field station, showing its latest reading. */
export function stationMarker(report: FieldReport, selected: boolean): HTMLElement {
  const element = document.createElement('button');
  element.type = 'button';
  const alert = report.threshold ? ' is-alert' : '';
  element.className = `marker marker-station${alert}${selected ? ' is-selected' : ''}`;
  element.setAttribute('aria-label', `${report.stationLabel}: ${report.waterLevelCm} cm`);
  element.title = report.stationLabel;
  element.innerHTML = `${ICONS.station}<span class="marker-chip">${report.waterLevelCm} cm</span>`;
  return element;
}

function markerKind(feature: ScenarioFeature): string {
  return ['refuge', 'start', 'closure'].includes(feature.kind) ? feature.kind : 'other';
}

/** Marker element for a refuge from the server, with its status. */
export function refugeMarker(refuge: Refuge, selected: boolean): HTMLElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = `marker marker-refuge marker-designated is-${refuge.status}${selected ? ' is-selected' : ''}`;
  element.setAttribute('aria-label', `Refuge ${refuge.name}, ${refuge.status}`);
  element.title = `${refuge.name} (${capitalise(refuge.status)}) · drag to move`;
  element.innerHTML = `${ICONS.refuge}<span class="marker-chip">${escapeHtml(refuge.name)} · ${capitalise(refuge.status)}</span>`;
  return element;
}

/** Marker element for an incident at a point, coloured by severity. */
export function incidentMarker(incident: Incident, selected: boolean): HTMLElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = `marker marker-incident severity-${incident.severity}${selected ? ' is-selected' : ''}`;
  element.setAttribute('aria-label', `${INCIDENT_TYPE_LABELS[incident.type]}: ${incident.title}, ${incident.severity}`);
  element.title = `${incident.title} (${capitalise(incident.severity)}) · drag to move`;
  const isClosure = incident.type === 'road_closure' || incident.type === 'bridge_closed';
  element.innerHTML = `${isClosure ? ICONS.closure : ICONS.warning}<span class="marker-chip">${escapeHtml(incident.title)}</span>`;
  return element;
}

/** Marker element for a refuge or point incident that hasn't been saved yet. */
export function draftMarker(kind: 'refuge' | 'incident'): HTMLElement {
  const element = document.createElement('div');
  element.className = 'marker marker-draft';
  element.innerHTML = `${kind === 'refuge' ? ICONS.refuge : ICONS.warning}<span class="marker-chip">Not saved</span>`;
  return element;
}

function escapeHtml(text: string): string {
  const span = document.createElement('span');
  span.textContent = text;
  return span.innerHTML;
}
