// Calls to the SAOL API. The API answers with GeoJSON features in the shared format;
// these functions turn them into the dashboard's records.

import type { Feature, FeatureCollection } from 'geojson';
import { parseFeatureCollection } from '../data/scenario';
import type { Incident, IncidentFields, IncidentGeometry, KhersonStage, Position, Refuge, RefugeFields } from './types';

/** Base path of the API. The dev server forwards it to server/ (see vite.config.ts). */
export const API_BASE = '/api/v1';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Read all current records at one server revision, including flood outlines. */
export async function loadSnapshot() {
  const body = await request<{
    refuges: FeatureCollection;
    incidents: FeatureCollection;
    floods?: FeatureCollection;
    estimates?: FeatureCollection;
    scenario?: FeatureCollection;
    demoStage?: KhersonStage;
  }>('GET', '/updates');
  return {
    refuges: body.refuges.features.map(refugeFrom),
    incidents: body.incidents.features.map(incidentFrom),
    floods: body.floods ? [...parseFeatureCollection(JSON.stringify(body.floods)).values()] : [],
    estimates: body.estimates ? [...parseFeatureCollection(JSON.stringify(body.estimates)).values()] : [],
    scenario: body.scenario ? [...parseFeatureCollection(JSON.stringify(body.scenario)).values()] : [],
    demoStage: body.demoStage ?? null,
  };
}

export function setKhersonStage(stage: KhersonStage): Promise<{ stage: KhersonStage }> {
  return request('POST', '/demo/kherson', { stage });
}

// ---------------------------------------------------------------------------
// Refuges
// ---------------------------------------------------------------------------

export async function createRefuge(fields: RefugeFields): Promise<Refuge> {
  return refugeFrom(await request<Feature>('POST', '/refuges', fields));
}

export async function updateRefuge(id: string, changes: Partial<RefugeFields>): Promise<Refuge> {
  return refugeFrom(await request<Feature>('PATCH', `/refuges/${id}`, changes));
}

export async function deleteRefuge(id: string): Promise<void> {
  await request('DELETE', `/refuges/${id}`);
}

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

export async function createIncident(fields: IncidentFields): Promise<Incident> {
  return incidentFrom(await request<Feature>('POST', '/incidents', fields));
}

export async function updateIncident(id: string, changes: Partial<IncidentFields>): Promise<Incident> {
  return incidentFrom(await request<Feature>('PATCH', `/incidents/${id}`, changes));
}

export async function deleteIncident(id: string): Promise<void> {
  await request('DELETE', `/incidents/${id}`);
}

// ---------------------------------------------------------------------------
// Conversion from the shared feature format
// ---------------------------------------------------------------------------

export function refugeFrom(feature: Feature): Refuge {
  const p = feature.properties ?? {};
  return {
    id: String(p.id),
    name: String(p.label),
    position: (feature.geometry as unknown as { coordinates: Position }).coordinates,
    capacity: typeof p.capacity === 'number' ? p.capacity : null,
    status: p.status,
    updatedAt: String(p.updatedAt),
  };
}

export function incidentFrom(feature: Feature): Incident {
  const p = feature.properties ?? {};
  return {
    id: String(p.id),
    type: p.incidentType,
    severity: p.severity,
    status: p.status,
    title: String(p.label),
    description: String(p.description ?? ''),
    geometry: feature.geometry as IncidentGeometry,
    reportedAt: String(p.observedAt),
    updatedAt: String(p.updatedAt),
  };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the SAOL server. Is it running (cd server && npm start)?');
  }
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) throw new ApiError(response.status, json?.error ?? `Server answered ${response.status}`);
  return json as T;
}
