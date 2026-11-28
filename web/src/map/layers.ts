// Map layers for areas and lines. Points are HTML markers (see markers.ts).
//
// Three sources:
//   situation  hazards from the feed: the observed flood and AI estimates
//   incidents  incident lines and areas from the SAOL server
//   draft      the incident being drawn, with its corner points

import type { FeatureCollection } from 'geojson';
import type { FilterSpecification, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import type { Incident, Severity } from '../api/types';
import type { ScenarioFeature } from '../data/types';
import { draftGeometry, type Draft } from '../editing/draft';

export const SOURCES = ['situation', 'incidents', 'draft'] as const;
export type SourceId = (typeof SOURCES)[number];
export type LayerData = Record<SourceId, FeatureCollection>;

export const SEVERITY_COLORS: Record<Severity, string> = {
  critical: '#AE3327',
  high: '#D9822B',
  medium: '#E5A823',
  low: '#8A8A8A',
};

const COLORS = {
  flood: '#2265A4',
  estimate: '#C8A2FF',
  otherHazard: '#D9822B',
  route: '#111111',
  routeCasing: '#FFFFFF',
  selected: '#FFFFFF',
  draft: '#FFFFFF',
};

const isPolygon: FilterSpecification = ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]];
const isLine: FilterSpecification = ['==', ['geometry-type'], 'LineString'];
const isPoint: FilterSpecification = ['==', ['geometry-type'], 'Point'];
const isEstimate: FilterSpecification = ['==', ['get', 'estimated'], true];
const notEstimate: FilterSpecification = ['!=', ['get', 'estimated'], true];
const isSelected: FilterSpecification = ['==', ['get', 'selected'], true];
const severityColor = [
  'match', ['get', 'severity'],
  'critical', SEVERITY_COLORS.critical,
  'high', SEVERITY_COLORS.high,
  'medium', SEVERITY_COLORS.medium,
  SEVERITY_COLORS.low,
] as unknown as string;

/** Layers in drawing order: later layers draw on top. */
const LAYERS: LayerSpecification[] = [
  // Observed flood: translucent blue fill with a visible outline.
  { id: 'flood-fill', type: 'fill', source: 'situation',
    filter: ['all', isPolygon, ['==', ['get', 'kind'], 'flood'], notEstimate],
    paint: { 'fill-color': COLORS.flood, 'fill-opacity': 0.4 } },
  { id: 'flood-line', type: 'line', source: 'situation',
    filter: ['all', isPolygon, ['==', ['get', 'kind'], 'flood'], notEstimate],
    paint: { 'line-color': COLORS.flood, 'line-width': 1.5 } },
  // Feed hazards outside the contract (e.g. fire, smoke).
  { id: 'other-hazard-fill', type: 'fill', source: 'situation',
    filter: ['all', isPolygon, ['!=', ['get', 'kind'], 'flood'], notEstimate],
    paint: { 'fill-color': COLORS.otherHazard, 'fill-opacity': 0.3 } },
  // Model estimates: faint fill and a dashed outline, so they never look observed.
  { id: 'estimate-fill', type: 'fill', source: 'situation', filter: ['all', isPolygon, isEstimate],
    paint: { 'fill-color': COLORS.estimate, 'fill-opacity': 0.15 } },
  { id: 'estimate-line', type: 'line', source: 'situation', filter: ['all', isPolygon, isEstimate],
    paint: { 'line-color': COLORS.estimate, 'line-width': 2, 'line-dasharray': [2, 2] } },
  // Suggested routes from the feed, if any.
  { id: 'route-casing', type: 'line', source: 'situation', filter: ['all', isLine, ['==', ['get', 'kind'], 'route']],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLORS.routeCasing, 'line-width': 9 } },
  { id: 'route', type: 'line', source: 'situation', filter: ['all', isLine, ['==', ['get', 'kind'], 'route']],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLORS.route, 'line-width': 5 } },

  // Incident areas and lines, coloured by severity.
  { id: 'incident-area', type: 'fill', source: 'incidents', filter: isPolygon,
    paint: { 'fill-color': severityColor, 'fill-opacity': 0.25 } },
  { id: 'incident-area-outline', type: 'line', source: 'incidents', filter: isPolygon,
    paint: { 'line-color': severityColor, 'line-width': 2 } },
  { id: 'incident-line-casing', type: 'line', source: 'incidents', filter: isLine,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': 9 } },
  { id: 'incident-line', type: 'line', source: 'incidents', filter: isLine,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': severityColor, 'line-width': 5, 'line-dasharray': [2, 1] } },

  // Selection highlight.
  { id: 'selected-outline', type: 'line', source: 'situation', filter: ['all', isSelected, ['!=', ['geometry-type'], 'Point']],
    paint: { 'line-color': COLORS.selected, 'line-width': 3 } },
  { id: 'incident-selected', type: 'line', source: 'incidents', filter: isSelected,
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLORS.selected, 'line-width': 3 } },

  // The shape being drawn.
  { id: 'draft-fill', type: 'fill', source: 'draft', filter: isPolygon,
    paint: { 'fill-color': COLORS.draft, 'fill-opacity': 0.15 } },
  { id: 'draft-line', type: 'line', source: 'draft', filter: ['any', isLine, isPolygon],
    paint: { 'line-color': COLORS.draft, 'line-width': 2, 'line-dasharray': [2, 2] } },
  { id: 'draft-vertex', type: 'circle', source: 'draft', filter: isPoint,
    paint: { 'circle-radius': 5, 'circle-color': '#111111', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 } },
];

/** Layers that open details when clicked. */
export const CLICKABLE_LAYERS = ['flood-fill', 'other-hazard-fill', 'estimate-fill', 'incident-area', 'incident-line'];

/** Adds the sources and layers. Call again after every style change. */
export function addLayers(map: MapLibreMap, data: LayerData): void {
  for (const id of SOURCES) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: data[id] });
  }
  for (const layer of LAYERS) {
    if (!map.getLayer(layer.id)) map.addLayer(layer);
  }
}

// ---------------------------------------------------------------------------
// Data for each source
// ---------------------------------------------------------------------------

/** Feed hazards without point markers, flagged for styling. */
export function situationData(features: ScenarioFeature[], selectedId: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: features
      .filter((f) => f.geometry.type !== 'Point')
      .map((f) => ({
        type: 'Feature',
        id: f.id,
        geometry: f.geometry,
        properties: { id: f.id, kind: f.kind, estimated: f.estimated, selected: f.id === selectedId },
      })),
  };
}

/** Active incident lines and areas. Point incidents are markers. */
export function incidentData(incidents: Incident[], selectedId: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: incidents
      .filter((i) => i.status === 'active' && i.geometry.type !== 'Point')
      .map((i) => ({
        type: 'Feature',
        id: i.id,
        geometry: i.geometry,
        properties: { id: i.id, severity: i.severity, selected: i.id === selectedId },
      })),
  };
}

/** The draft shape and its corner points. */
export function draftData(draft: Draft | null): FeatureCollection {
  if (!draft || draft.kind !== 'incident' || draft.shape === 'Point') return { type: 'FeatureCollection', features: [] };
  const geometry = draftGeometry(draft);
  return {
    type: 'FeatureCollection',
    features: [
      ...(geometry ? [{ type: 'Feature' as const, geometry, properties: {} }] : []),
      ...draft.points.map((p) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: p }, properties: {} })),
    ],
  };
}
