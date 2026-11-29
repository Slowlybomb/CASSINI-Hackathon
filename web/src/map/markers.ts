// HTML markers for point features, refuges and incidents.
//
// HTML markers work on every basemap, including the satellite style, which has no
// map fonts for text labels. Each marker pairs its colour with a symbol or text.

import type { ScenarioFeature } from '../data/types';
import { capitalise, INCIDENT_TYPE_LABELS, type Incident, type Refuge } from '../api/types';

const ICONS: Record<string, string> = {
  // House for the refuge
  refuge: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 11h3v9h5v-6h4v6h5v-9h3z"/></svg>',
  // No-entry symbol for a closure
  closure: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><rect x="6" y="10.5" width="12" height="3" fill="#fff"/></svg>',
  // Flame for a fire's ignition point
  ignition: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-6 1-9.5z"/></svg>',
  // Warning triangle for other incidents
  warning: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 1 21h22L12 2z"/><rect x="11" y="9" width="2" height="6" fill="#fff"/><rect x="11" y="17" width="2" height="2" fill="#fff"/></svg>',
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
    case 'ignition':
      element.innerHTML = `${ICONS.ignition}<span class="marker-chip">Fire start</span>`;
      break;
    default:
      element.innerHTML = '<span class="marker-dot"></span>';
  }
  return element;
}


function markerKind(feature: ScenarioFeature): string {
  return ['refuge', 'start', 'closure', 'ignition'].includes(feature.kind) ? feature.kind : 'other';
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
  const isFireStart = incident.type === 'fire_start';  // drawn like the fire replay's ignition points
  if (isFireStart) element.classList.add('marker-ignition');
  const icon = isFireStart ? ICONS.ignition : isClosure ? ICONS.closure : ICONS.warning;
  element.innerHTML = `${icon}<span class="marker-chip">${escapeHtml(incident.title)}</span>`;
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
