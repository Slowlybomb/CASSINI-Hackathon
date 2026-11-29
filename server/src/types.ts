// Records stored by the server.

export const REFUGE_STATUSES = ['open', 'full', 'closed'] as const;
export type RefugeStatus = (typeof REFUGE_STATUSES)[number];

export const INCIDENT_TYPES = [
  'road_closure',
  'bridge_closed',
  'flooded_road',
  'people_trapped',
  'evacuation_needed',
  'fire_start',   // e.g. reported by a field sensor (sensors/)
  'other',
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

/**
 * `proposed`: suggested automatically (e.g. a bridge the flood reached) and waiting
 * for an authority to confirm it. `dismissed`: a suggestion an authority rejected.
 * Phones receive neither. Every server start puts suggestions back to `proposed`.
 */
export const INCIDENT_STATUSES = ['active', 'resolved', 'proposed', 'dismissed'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
/** A reviewed incident can be active, resolved or dismissed, but never go back to proposed. */
export const REVIEWED_STATUSES = ['active', 'resolved', 'dismissed'] as const;
/** Statuses phones never receive. */
export const UNPUBLISHED_STATUSES: readonly IncidentStatus[] = ['proposed', 'dismissed'];

export type Position = [number, number];  // [longitude, latitude]

/** Geometry an incident can have: a point, a road line, or an area. */
export type IncidentGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'Polygon'; coordinates: Position[][] };

/** Fields every stored record has. Times are ISO 8601 UTC. */
export interface RecordMeta {
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Global change counter at the last write; used by GET /updates?since=. */
  revision: number;
}

export interface Refuge extends RecordMeta {
  name: string;
  position: Position;
  capacity: number | null;
  status: RefugeStatus;
}

export interface Incident extends RecordMeta {
  type: IncidentType;
  severity: Severity;
  status: IncidentStatus;
  title: string;
  description: string;
  geometry: IncidentGeometry;
  /** When the incident was reported. Defaults to the time it was created. */
  reportedAt: string;
  /** Created as an automatic suggestion (e.g. a bridge the flood reached), whatever review made of it. */
  suggested: boolean;
}

/** Geometry a flood area can have: one area, or several separate areas. */
export type FloodGeometry =
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };

/** Land under water, observed by satellite, drone or people on the ground. */
export interface FloodArea extends RecordMeta {
  name: string;
  geometry: FloodGeometry;
  /** Where the outline came from, e.g. "UNOSAT, ICEYE radar 7 June 2023". */
  source: string;
  /** When the water was observed. Defaults to the time it was created. */
  observedAt: string;
  /** Credit the data license requires, shown on the map. */
  attribution: string | null;
}

export type RefugeInput = Pick<Refuge, 'name' | 'position' | 'capacity' | 'status'>;
export type IncidentInput = Pick<Incident, 'type' | 'severity' | 'status' | 'title' | 'description' | 'geometry'> & {
  reportedAt?: string;
};
export type FloodAreaInput = Pick<FloodArea, 'name' | 'geometry' | 'source' | 'attribution'> & {
  observedAt?: string;
};

export const ESTIMATE_MODELS = ['flood-ensemble', 'fire-s2'] as const;
export type EstimateModel = (typeof ESTIMATE_MODELS)[number];

export interface EstimateInput {
  geometry: FloodGeometry | null;
  source: string;
  observedAt: string;
  beforeObservedAt: string | null;
  simulated: boolean;
}

export interface Estimate extends EstimateInput {
  id: string;
  model: EstimateModel;
  regionId: string;
  revision: number;
  updatedAt: string;
}

/**
 * Forecast replays: frames after an event starts, each with the AI forecast shown
 * first and what was observed revealed after. The flood replay follows the
 * Kakhovka dam breach (floods/frames.py); the fire replay follows the Oleshky
 * Sands fire of the same days (fires/frames.py). Both run on one shared clock
 * (floods/timeline.py): step n shows frame n of each.
 */
export const REPLAY_HAZARDS = ['flood', 'fire'] as const;
export type ReplayHazard = (typeof REPLAY_HAZARDS)[number];

export const REPLAY_PHASES = ['forecast', 'observed'] as const;
export type ReplayPhase = (typeof REPLAY_PHASES)[number];

/** The frame on show, and whether what was observed at it has been revealed. */
export interface ReplayStep {
  frame: number;
  phase: ReplayPhase;
}

/**
 * One frame, its layers already cut against each other by floods/frames.py or
 * fires/frames.py:
 * - `observed`: the flood water, or the burnt land, observed at this frame
 * - `forecast`: the AI forecast minus the previous frame's observed area
 * - `remainder`: the AI forecast minus this frame's observed area
 * - `prediction`: the whole AI forecast, for the dashboard's comparison view
 */
export interface ReplayFrameInput {
  /** Hours after the event started (the dam breach, or the fire's detection). */
  hoursAfter: number;
  /** The frame's time, ISO 8601 UTC. */
  at: string;
  /** False only for a frame that is a real observation rather than a simulation. */
  simulated: boolean;
  /** When the observed layer was observed, if not at `at` (e.g. a survey held on a later step). */
  observedAt?: string | null;
  attribution: string | null;
  /** The forecast's own confidence, 0 to 1, known before the reveal. Simulated. */
  confidence: number | null;
  /** Measured after the reveal: the share of the observed area the forecast covered, 0 to 1. */
  coverage: number | null;
  /** Measured after the reveal: the share of the forecast area where nothing was observed, 0 to 1. */
  falseAlarm: number | null;
  observed: FloodGeometry | null;
  forecast: FloodGeometry | null;
  remainder: FloodGeometry | null;
  prediction: FloodGeometry | null;
}

export interface ReplayFrame extends ReplayFrameInput {
  frame: number;
}

/**
 * About a replay as a whole (PUT /{hazard}-replay/info): where it started, the
 * final scores, and an outline from an independent source to compare with.
 */
export interface ReplayInfo {
  title: string;
  /** Where the event started (the ignition, or the breach), [lon, lat]. */
  origin: Position | null;
  /** When the event started or was first detected; frames count hours from here. */
  startedAt: string;
  /** Every start of the event, e.g. a second fire start: where, when, and a label. */
  starts?: { position: Position; at: string; label: string }[];
  /** Final-frame areas and overlaps, e.g. { forecastHa: 1081, observedVsEffisIou: 0.25 }. */
  comparison: Record<string, number | null>;
  /** E.g. the EFFIS burnt area. Only the dashboard draws it; phones never receive it. */
  reference: ReplayReference | null;
}

export interface ReplayReference {
  label: string;
  source: string;
  /** When the reference was observed or last updated, ISO 8601 UTC. */
  observedAt: string;
  attribution: string | null;
  geometry: FloodGeometry;
}
