// Loads and validates the shared scenario files.
//
// The rules follow FloodScenario.parse in app/lib/flood_demo/flood_scenario.dart,
// so a file the phone app accepts is accepted here and vice versa. One deliberate
// difference: kinds outside the contract (for example `fire` from AI detection)
// are accepted with any supported geometry, so new hazard types can be shown
// before the contract names them.

import type { Geometry } from 'geojson';
import {
  KNOWN_KINDS,
  type FeatureProperties,
  type Provenance,
  type Scenario,
  type ScenarioFeature,
  type ScenarioManifest,
  type Stage,
  type StageId,
} from './types';

export class ScenarioFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScenarioFormatError';
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Parses scenario.json and features.geojson text into a validated scenario. */
export function parseScenario(manifestText: string, featuresText: string): Scenario {
  const manifest = object(JSON.parse(manifestText)) as unknown as ScenarioManifest;
  if (manifest.schemaVersion !== 1) fail('Unsupported scenario schema version');

  const features = parseFeatureCollection(featuresText);
  validateMap(manifest);

  const stages = {
    initial: parseStage(manifest, features, 'initial'),
    closure: parseStage(manifest, features, 'closure'),
  };
  const { initial, closure } = stages;
  if (
    closure.route === initial.route ||
    closure.updatedAt <= initial.updatedAt ||
    !closure.features.some((f) => f.kind === 'closure' && !initial.features.includes(f))
  ) {
    fail('Replay needs a new closure and detour');
  }

  return { manifest, features, stages };
}

/** Parses a FeatureCollection, such as features.geojson or a file of AI estimates. */
export function parseFeatureCollection(text: string): Map<string, ScenarioFeature> {
  const collection = object(JSON.parse(text));
  if (collection.type !== 'FeatureCollection') fail('Expected a GeoJSON FeatureCollection');

  const features = new Map<string, ScenarioFeature>();
  for (const value of list(collection.features)) {
    const feature = parseFeature(object(value));
    if (features.has(feature.id)) fail(`Duplicate feature ID ${feature.id}`);
    features.set(feature.id, feature);
  }
  return features;
}

/** Observed, Simulated or Estimate, as the phone app shows it. Null when the data doesn't say. */
export function provenanceOf(feature: ScenarioFeature): Provenance | null {
  if (feature.estimated) return 'Estimate';
  if (feature.simulated === true) return 'Simulated';
  if (feature.simulated === false) return 'Observed';
  return null;
}

/** Hazards and incidents, as opposed to the response layer (routes, start, refuge). */
export function isHazard(feature: ScenarioFeature): boolean {
  return !['route', 'start', 'refuge', 'context'].includes(feature.kind);
}

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

function parseFeature(json: Record<string, unknown>): ScenarioFeature {
  const properties = object(json.properties) as FeatureProperties;
  const geometry = object(json.geometry) as unknown as Geometry;
  const id = string(json.id ?? properties.id);
  const kind = string(properties.kind);

  if (json.type !== 'Feature') fail(`Expected a GeoJSON feature for ${id}`);
  if (!geometryAllowed(kind, geometry.type)) fail(`Invalid geometry for feature ${id}`);
  validateGeometry(geometry);

  const { simulated, estimated, distanceM, durationS } = properties;
  if (simulated !== undefined && typeof simulated !== 'boolean') fail(`Invalid simulated flag for ${id}`);
  if (estimated !== undefined && typeof estimated !== 'boolean') fail(`Invalid estimated flag for ${id}`);
  if (distanceM !== undefined && !(number(distanceM) > 0)) fail(`Invalid distance for feature ${id}`);
  if (durationS !== undefined && !(number(durationS) > 0)) fail(`Invalid duration for feature ${id}`);

  return {
    id,
    kind,
    label: string(properties.label),
    source: string(properties.source),
    observedAt: properties.observedAt === undefined ? null : timestamp(properties.observedAt),
    simulated: simulated ?? null,
    estimated: estimated === true,
    distanceM: distanceM ?? null,
    durationS: durationS ?? null,
    geometry,
    properties,
  };
}

function geometryAllowed(kind: string, type: string): boolean {
  switch (kind) {
    case 'start':
    case 'refuge':
    case 'closure':
      return type === 'Point';
    case 'route':
    case 'context':
      return type === 'LineString';
    case 'flood':
      return type === 'Polygon' || type === 'MultiPolygon';
    default:
      // Not in the contract yet: accept any geometry the map can draw.
      return !(KNOWN_KINDS as readonly string[]).includes(kind) &&
        ['Point', 'LineString', 'Polygon', 'MultiPolygon'].includes(type);
  }
}

function validateGeometry(geometry: Geometry): void {
  if (!('coordinates' in geometry)) fail('Expected geometry coordinates');
  const coordinates = list(geometry.coordinates);
  switch (geometry.type) {
    case 'Point':
      position(coordinates);
      break;
    case 'LineString':
      line(coordinates, false);
      break;
    case 'Polygon':
      polygon(coordinates);
      break;
    case 'MultiPolygon':
      if (coordinates.length === 0) fail('Expected at least one polygon');
      coordinates.forEach((p) => polygon(list(p)));
      break;
    default:
      fail(`Unsupported geometry type ${geometry.type}`);
  }
}

function position(value: unknown): [number, number] {
  const coordinates = list(value);
  if (coordinates.length < 2 || coordinates.length > 3) fail('Expected longitude and latitude');
  const longitude = number(coordinates[0]);
  const latitude = number(coordinates[1]);
  if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) fail('Coordinate is out of range');
  return [longitude, latitude];
}

function line(coordinates: unknown[], ring: boolean): void {
  if (coordinates.length < (ring ? 4 : 2)) fail('Too few positions in geometry');
  const positions = coordinates.map(position);
  if (ring) {
    const [first, last] = [positions[0], positions[positions.length - 1]];
    if (first[0] !== last[0] || first[1] !== last[1]) fail('Polygon ring must be closed');
  }
}

function polygon(rings: unknown[]): void {
  if (rings.length === 0) fail('Expected a polygon ring');
  rings.forEach((ring) => line(list(ring), true));
}

// ---------------------------------------------------------------------------
// Stages and map settings
// ---------------------------------------------------------------------------

function parseStage(
  manifest: ScenarioManifest,
  features: Map<string, ScenarioFeature>,
  id: StageId,
): Stage {
  const entry = object(object(manifest.stages)[id]);
  const visible = list(entry.visibleFeatureIds).map((value) => {
    const featureId = string(value);
    const feature = features.get(featureId);
    if (!feature) fail(`Unknown feature ${featureId}`);
    return feature;
  });

  const route = features.get(string(entry.activeRouteId));
  if (!route || route.kind !== 'route' || !visible.includes(route)) {
    fail(`Invalid active route for ${id}`);
  }
  if (visible.filter((f) => f.kind === 'refuge').length !== 1) {
    fail(`Expected one refuge for ${id}`);
  }
  return { id, features: visible, route, updatedAt: timestamp(entry.updatedAt) };
}

function validateMap(manifest: ScenarioManifest): void {
  const bounds = list(manifest.bounds).map(number);
  const minZoom = number(manifest.minZoom);
  const maxZoom = number(manifest.maxZoom);
  const [west, south, east, north] = bounds;
  if (
    bounds.length !== 4 ||
    west < -180 || east > 180 || west >= east ||
    south < -85 || north > 85 || south >= north ||
    minZoom < 0 || maxZoom > 22 || minZoom > maxZoom
  ) {
    fail('Invalid scenario map bounds or zoom range');
  }
  for (const url of [manifest.basemapStyleUrl, manifest.satelliteStyleUrl]) {
    if (url == null) continue;
    if (!/^https:\/\/[^/]+/.test(string(url))) fail('Expected an HTTPS style URL');
  }
}

// ---------------------------------------------------------------------------
// JSON helpers
// ---------------------------------------------------------------------------

function fail(message: string): never {
  throw new ScenarioFormatError(message);
}

function object(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  fail('Expected a JSON object');
}

function list(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  fail('Expected a JSON array');
}

function string(value: unknown): string {
  if (typeof value === 'string' && value.trim() !== '') return value;
  fail('Expected a nonempty string');
}

function number(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  fail('Expected a finite number');
}

function timestamp(value: unknown): Date {
  const text = string(value);
  const date = new Date(text);
  if (Number.isNaN(date.getTime()) || !text.includes('T') || !text.endsWith('Z')) {
    fail('Expected an ISO 8601 UTC timestamp');
  }
  return date;
}
