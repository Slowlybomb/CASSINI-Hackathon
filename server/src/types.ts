// Records stored by the server.

export const REFUGE_STATUSES = ['open', 'full', 'closed'] as const;
export type RefugeStatus = (typeof REFUGE_STATUSES)[number];

export const INCIDENT_TYPES = [
  'road_closure',
  'bridge_closed',
  'flooded_road',
  'people_trapped',
  'evacuation_needed',
  'other',
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const INCIDENT_STATUSES = ['active', 'resolved'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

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
}

export type RefugeInput = Pick<Refuge, 'name' | 'position' | 'capacity' | 'status'>;
export type IncidentInput = Pick<Incident, 'type' | 'severity' | 'status' | 'title' | 'description' | 'geometry'> & {
  reportedAt?: string;
};
