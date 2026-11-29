// Checks request bodies before they reach the database.

import {
  type EstimateInput,
  type EstimateModel,
  type FloodAreaInput,
  type FloodGeometry,
  INCIDENT_STATUSES,
  REVIEWED_STATUSES,
  INCIDENT_TYPES,
  REFUGE_STATUSES,
  SEVERITIES,
  type IncidentGeometry,
  type IncidentInput,
  type Position,
  type RefugeInput,
  REPLAY_PHASES,
  type ReplayFrameInput,
  type ReplayHazard,
  type ReplayInfo,
  type ReplayStep,
} from './types.ts';

/** A request body that can't be accepted. Sent to the client as HTTP 400. */
export class InvalidInput extends Error {}

const MAX_TEXT = 2000;

/** A full refuge for POST. */
export function refugeInput(body: unknown): RefugeInput {
  const b = object(body);
  return {
    name: text(b.name, 'name', 120),
    position: position(b.position, 'position'),
    capacity: b.capacity === undefined ? null : capacity(b.capacity),
    status: b.status === undefined ? 'open' : oneOf(b.status, REFUGE_STATUSES, 'status'),
  };
}

/** Changed refuge fields for PATCH. */
export function refugePatch(body: unknown): Partial<RefugeInput> {
  const b = object(body);
  const patch: Partial<RefugeInput> = {};
  if (b.name !== undefined) patch.name = text(b.name, 'name', 120);
  if (b.position !== undefined) patch.position = position(b.position, 'position');
  if (b.capacity !== undefined) patch.capacity = capacity(b.capacity);
  if (b.status !== undefined) patch.status = oneOf(b.status, REFUGE_STATUSES, 'status');
  return nonEmpty(patch);
}

/** A full incident for POST. */
export function incidentInput(body: unknown): IncidentInput {
  const b = object(body);
  return {
    type: oneOf(b.type, INCIDENT_TYPES, 'type'),
    severity: b.severity === undefined ? 'medium' : oneOf(b.severity, SEVERITIES, 'severity'),
    status: b.status === undefined ? 'active' : oneOf(b.status, INCIDENT_STATUSES, 'status'),
    title: text(b.title, 'title', 160),
    description: b.description === undefined ? '' : text(b.description, 'description', MAX_TEXT, true),
    geometry: geometry(b.geometry),
    ...(b.reportedAt === undefined ? {} : { reportedAt: timestamp(b.reportedAt, 'reportedAt') }),
  };
}

/** Changed incident fields for PATCH. */
export function incidentPatch(body: unknown): Partial<IncidentInput> {
  const b = object(body);
  const patch: Partial<IncidentInput> = {};
  if (b.type !== undefined) patch.type = oneOf(b.type, INCIDENT_TYPES, 'type');
  if (b.severity !== undefined) patch.severity = oneOf(b.severity, SEVERITIES, 'severity');
  if (b.status !== undefined) patch.status = oneOf(b.status, REVIEWED_STATUSES, 'status');
  if (b.title !== undefined) patch.title = text(b.title, 'title', 160);
  if (b.description !== undefined) patch.description = text(b.description, 'description', MAX_TEXT, true);
  if (b.geometry !== undefined) patch.geometry = geometry(b.geometry);
  if (b.reportedAt !== undefined) patch.reportedAt = timestamp(b.reportedAt, 'reportedAt');
  return nonEmpty(patch);
}

/** Where a flood outline came from when the request doesn't say. */
export const DEFAULT_FLOOD_SOURCE = 'SAOL authority dashboard';

/** A full flood area for POST. */
export function floodAreaInput(body: unknown): FloodAreaInput {
  const b = object(body);
  return {
    name: text(b.name, 'name', 160),
    geometry: floodGeometry(b.geometry),
    source: b.source === undefined ? DEFAULT_FLOOD_SOURCE : text(b.source, 'source', MAX_TEXT),
    attribution: b.attribution === undefined || b.attribution === null ? null : text(b.attribution, 'attribution', 300),
    ...(b.observedAt === undefined ? {} : { observedAt: timestamp(b.observedAt, 'observedAt') }),
  };
}

/** Changed flood area fields for PATCH. */
export function floodAreaPatch(body: unknown): Partial<FloodAreaInput> {
  const b = object(body);
  const patch: Partial<FloodAreaInput> = {};
  if (b.name !== undefined) patch.name = text(b.name, 'name', 160);
  if (b.geometry !== undefined) patch.geometry = floodGeometry(b.geometry);
  if (b.source !== undefined) patch.source = text(b.source, 'source', MAX_TEXT);
  if (b.attribution !== undefined) {
    patch.attribution = b.attribution === null ? null : text(b.attribution, 'attribution', 300);
  }
  if (b.observedAt !== undefined) patch.observedAt = timestamp(b.observedAt, 'observedAt');
  return nonEmpty(patch);
}

/** A replay frame for PUT /flood-replay/frames/{n} or /fire-replay/frames/{n}. */
export function replayFrameInput(body: unknown): ReplayFrameInput {
  const b = object(body);
  if (typeof b.hoursAfter !== 'number' || !Number.isFinite(b.hoursAfter) || b.hoursAfter < 0) {
    throw new InvalidInput('hoursAfter must be a number of hours, 0 or more');
  }
  if (typeof b.simulated !== 'boolean') throw new InvalidInput('simulated must be true or false');
  const layer = (value: unknown) => (value === null || value === undefined ? null : floodGeometry(value));
  const share = (value: unknown, field: string) => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number' && value >= 0 && value <= 1) return value;
    throw new InvalidInput(`${field} must be a number from 0 to 1, or null`);
  };
  return {
    hoursAfter: b.hoursAfter,
    at: timestamp(b.at, 'at'),
    simulated: b.simulated,
    ...(b.observedAt === undefined || b.observedAt === null ? {} : { observedAt: timestamp(b.observedAt, 'observedAt') }),
    attribution: b.attribution === undefined || b.attribution === null ? null : text(b.attribution, 'attribution', 300),
    confidence: share(b.confidence, 'confidence'),
    coverage: share(b.coverage, 'coverage'),
    falseAlarm: share(b.falseAlarm, 'falseAlarm'),
    observed: layer(b.observed),
    forecast: layer(b.forecast),
    remainder: layer(b.remainder),
    prediction: layer(b.prediction),
  };
}

/** The replay step for POST /{hazard}-replay: `{ "frame", "phase" }`, or `{ "step": null }` to end it. */
export function replayStepInput(body: unknown, frames: number, hazard: ReplayHazard = 'flood'): ReplayStep | null {
  const b = object(body);
  if ('step' in b && b.step === null) return null;
  if (typeof b.frame !== 'number' || !Number.isInteger(b.frame) || b.frame < 0 || b.frame >= frames) {
    throw new InvalidInput(frames === 0
      ? `No ${hazard} replay frames are loaded. Run ${hazard}s/frames.py first.`
      : `frame must be a whole number from 0 to ${frames - 1}`);
  }
  return { frame: b.frame, phase: oneOf(b.phase, REPLAY_PHASES, 'phase') };
}

/** A replay's info for PUT /{hazard}-replay/info. */
export function replayInfoInput(body: unknown): ReplayInfo {
  const b = object(body);
  const comparison: Record<string, number | null> = {};
  if (b.comparison !== undefined && b.comparison !== null) {
    for (const [key, value] of Object.entries(object(b.comparison))) {
      if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(key)) throw new InvalidInput('comparison keys must be short names');
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
        throw new InvalidInput(`comparison.${key} must be a number or null`);
      }
      comparison[key] = value as number | null;
    }
    if (Object.keys(comparison).length > 20) throw new InvalidInput('comparison has too many entries');
  }
  let reference: ReplayInfo['reference'] = null;
  if (b.reference !== undefined && b.reference !== null) {
    const r = object(b.reference);
    reference = {
      label: text(r.label, 'reference.label', 160),
      source: text(r.source, 'reference.source', MAX_TEXT),
      observedAt: timestamp(r.observedAt, 'reference.observedAt'),
      attribution: r.attribution === undefined || r.attribution === null ? null : text(r.attribution, 'reference.attribution', 300),
      geometry: floodGeometry(r.geometry),
    };
  }
  let starts: ReplayInfo['starts'];
  if (b.starts !== undefined && b.starts !== null) {
    if (!Array.isArray(b.starts) || b.starts.length > 10) throw new InvalidInput('starts must be a list of up to 10');
    starts = b.starts.map((value, i) => {
      const start = object(value);
      return {
        position: position(start.position, `starts[${i}].position`),
        at: timestamp(start.at, `starts[${i}].at`),
        label: text(start.label, `starts[${i}].label`, 160),
      };
    });
  }
  return {
    title: text(b.title, 'title', 160),
    origin: b.origin === undefined || b.origin === null ? null : position(b.origin, 'origin'),
    startedAt: timestamp(b.startedAt, 'startedAt'),
    ...(starts ? { starts } : {}),
    comparison,
    reference,
  };
}

export function estimateInput(body: unknown, model: EstimateModel): EstimateInput {
  const b = object(body);
  const observedAt = acquisitionTime(b.observedAt, 'observedAt');
  const beforeObservedAt = model === 'flood-ensemble'
    ? acquisitionTime(b.beforeObservedAt, 'beforeObservedAt')
    : null;
  if (beforeObservedAt && beforeObservedAt >= observedAt) {
    throw new InvalidInput('beforeObservedAt must precede observedAt');
  }
  if (typeof b.simulated !== 'boolean') {
    throw new InvalidInput('simulated must be true or false');
  }
  return {
    observedAt,
    beforeObservedAt,
    source: text(b.source, 'source', MAX_TEXT),
    geometry: b.geometry === null ? null : floodGeometry(b.geometry),
    simulated: b.simulated,
  };
}

function acquisitionTime(value: unknown, field: string): string {
  const raw = timestamp(value, field);
  const normalized = new Date(raw).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(raw) || raw.slice(0, 19) !== normalized.slice(0, 19)) {
    throw new InvalidInput(`${field} must be a valid ISO 8601 UTC acquisition time`);
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// Field checks
// ---------------------------------------------------------------------------

function object(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  throw new InvalidInput('Expected a JSON object');
}

function nonEmpty<T extends object>(patch: T): T {
  if (Object.keys(patch).length === 0) throw new InvalidInput('Nothing to change');
  return patch;
}

function text(value: unknown, field: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string') throw new InvalidInput(`${field} must be text`);
  const trimmed = value.trim();
  if (!allowEmpty && trimmed === '') throw new InvalidInput(`${field} must not be empty`);
  if (trimmed.length > max) throw new InvalidInput(`${field} must be at most ${max} characters`);
  return trimmed;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T;
  throw new InvalidInput(`${field} must be one of: ${allowed.join(', ')}`);
}

function capacity(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000_000) return value;
  throw new InvalidInput('capacity must be a whole number of people, or null');
}

function position(value: unknown, field: string): Position {
  if (
    Array.isArray(value) && value.length === 2 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90
  ) {
    return [round(value[0]), round(value[1])];
  }
  throw new InvalidInput(`${field} must be [longitude, latitude]`);
}

function geometry(value: unknown): IncidentGeometry {
  const g = object(value);
  const coordinates = g.coordinates;
  switch (g.type) {
    case 'Point':
      return { type: 'Point', coordinates: position(coordinates, 'geometry.coordinates') };
    case 'LineString': {
      if (!Array.isArray(coordinates) || coordinates.length < 2) {
        throw new InvalidInput('A line needs at least 2 positions');
      }
      return { type: 'LineString', coordinates: coordinates.map((p) => position(p, 'geometry.coordinates')) };
    }
    case 'Polygon': {
      if (!Array.isArray(coordinates) || coordinates.length !== 1 || !Array.isArray(coordinates[0])) {
        throw new InvalidInput('An area needs one outer ring');
      }
      const ring = (coordinates[0] as unknown[]).map((p) => position(p, 'geometry.coordinates'));
      if (ring.length < 4) throw new InvalidInput('An area needs at least 3 corners');
      const [first, last] = [ring[0], ring[ring.length - 1]];
      if (first[0] !== last[0] || first[1] !== last[1]) throw new InvalidInput('An area ring must be closed');
      return { type: 'Polygon', coordinates: [ring] };
    }
    default:
      throw new InvalidInput('geometry must be a Point, LineString or Polygon');
  }
}

/** A polygon: an outer ring and optional holes, each closed with 4+ positions. */
function polygonRings(value: unknown): Position[][] {
  if (!Array.isArray(value) || value.length === 0) throw new InvalidInput('An area needs an outer ring');
  return value.map((ringValue) => {
    if (!Array.isArray(ringValue)) throw new InvalidInput('An area ring must be a list of positions');
    const ring = ringValue.map((p) => position(p, 'geometry.coordinates'));
    if (ring.length < 4) throw new InvalidInput('An area needs at least 3 corners');
    const [first, last] = [ring[0], ring[ring.length - 1]];
    if (first[0] !== last[0] || first[1] !== last[1]) throw new InvalidInput('An area ring must be closed');
    return ring;
  });
}

function floodGeometry(value: unknown): FloodGeometry {
  const g = object(value);
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: polygonRings(g.coordinates) };
  if (g.type === 'MultiPolygon') {
    if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) {
      throw new InvalidInput('A MultiPolygon needs at least one area');
    }
    return { type: 'MultiPolygon', coordinates: g.coordinates.map(polygonRings) };
  }
  throw new InvalidInput('A flood area must be a Polygon or MultiPolygon');
}

function timestamp(value: unknown, field: string): string {
  if (typeof value === 'string' && value.endsWith('Z') && value.includes('T') && !Number.isNaN(Date.parse(value))) {
    return value;
  }
  throw new InvalidInput(`${field} must be an ISO 8601 UTC time, e.g. 2023-06-07T16:30:00Z`);
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}
