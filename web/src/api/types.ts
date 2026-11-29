// Refuges and incidents as the dashboard uses them, read from the SAOL API (server/).

export type Position = [number, number];  // [longitude, latitude]

export type KhersonStage = 'off' | 'initial' | 'closure';

/**
 * Forecast replays (see server/README.md): a frame's AI forecast, then what was
 * observed. `flood`: the Kakhovka dam breach. `fire`: the Oleshky Sands fire.
 */
export type ReplayHazard = 'flood' | 'fire';
export type ReplayPhase = 'forecast' | 'observed';
export interface ReplayStep {
  frame: number;
  phase: ReplayPhase;
}
export interface ReplayFrame {
  frame: number;
  /** Hours after the event started (the dam breach, or the fire's detection). */
  hoursAfter: number;
  at: Date;
  /** False for a frame that is a real observation. */
  simulated: boolean;
  /** The forecast's own confidence, 0 to 1, known before the reveal. Simulated. */
  confidence: number | null;
  /** After the reveal: the share of the observed area the forecast covered. Null before. */
  coverage: number | null;
  /** After the reveal: the share of the forecast where nothing was observed. Null before. */
  falseAlarm: number | null;
}
/** About a replay as a whole; the fire replay has one. */
export interface ReplayInfo {
  title: string;
  /** Where it started, e.g. the reported ignition. */
  origin: Position | null;
  startedAt: Date;
  /** Every start of the event (e.g. a second fire start): where, when, and a label. */
  starts: { position: Position; at: Date; label: string }[];
  /** Final areas and overlaps, sent once the last frame is revealed; null before. */
  comparison: Record<string, number | null> | null;
  /** An independent outline to compare with, e.g. EFFIS; its shape is loaded separately. */
  reference: { label: string; observedAt: Date } | null;
}
export interface FloodReplay {
  step: ReplayStep | null;
  frames: ReplayFrame[];
  info: ReplayInfo | null;
}
/** Either replay: the flood one or the fire one. */
export type Replay = FloodReplay;

export const REFUGE_STATUSES = ['open', 'full', 'closed'] as const;
export type RefugeStatus = (typeof REFUGE_STATUSES)[number];

export const INCIDENT_TYPES = [
  'road_closure',
  'bridge_closed',
  'flooded_road',
  'people_trapped',
  'evacuation_needed',
  'fire_start',
  'other',
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

/**
 * `proposed`: suggested automatically and waiting for review. `dismissed`: a suggestion
 * an authority rejected. Phones see neither; each server start puts suggestions up for review again.
 */
export type IncidentStatus = 'active' | 'resolved' | 'proposed' | 'dismissed';
/** Statuses an authority can set; a proposal is confirmed by making it active. */
export const INCIDENT_STATUSES = ['active', 'resolved'] as const;

export type IncidentGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'Polygon'; coordinates: Position[][] };

export interface Refuge {
  id: string;
  name: string;
  position: Position;
  capacity: number | null;
  status: RefugeStatus;
  updatedAt: string;
}

export interface Incident {
  id: string;
  type: IncidentType;
  severity: Severity;
  status: IncidentStatus;
  title: string;
  description: string;
  geometry: IncidentGeometry;
  reportedAt: string;
  updatedAt: string;
}

export type RefugeFields = Pick<Refuge, 'name' | 'position' | 'capacity' | 'status'>;
export type IncidentFields = Pick<Incident, 'type' | 'severity' | 'status' | 'title' | 'description' | 'geometry'>;

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export const INCIDENT_TYPE_LABELS: Record<IncidentType, string> = {
  road_closure: 'Road closure',
  bridge_closed: 'Bridge closed',
  flooded_road: 'Flooded road',
  people_trapped: 'People trapped',
  evacuation_needed: 'Evacuation needed',
  fire_start: 'Fire start',
  other: 'Other',
};

export const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
