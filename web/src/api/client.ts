// Calls to the SAOL API. The API answers with GeoJSON features in the shared format;
// these functions turn them into the dashboard's records.

import type { Feature, FeatureCollection } from 'geojson';
import { parseFeatureCollection } from '../data/scenario';
import type { ScenarioFeature } from '../data/types';
import { getAuthorityKey } from './authorityKey';
import type {
  FloodReplay, Incident, IncidentFields, IncidentGeometry, KhersonStage, Position, Refuge, RefugeFields, ReplayHazard,
  ReplayStep,
} from './types';

/** Base path of the API. The dev server forwards it to server/ (see vite.config.ts). */
export const API_BASE = '/api/v1';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The server refused a change because the authority key is missing or wrong. */
export class KeyRequiredError extends ApiError {
  constructor(message: string) {
    super(401, message);
  }
}

/** Whether the server needs the authority key for changes. */
export async function isWriteProtected(): Promise<boolean> {
  const body = await request<{ writeProtected?: boolean }>('GET', '/health');
  return body.writeProtected === true;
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
    fires?: FeatureCollection;
    floodReplay?: ReplayJson;
    fireReplay?: ReplayJson;
  }>('GET', '/updates?proposed=1');  // proposals included for the review list
  return {
    refuges: body.refuges.features.map(refugeFrom),
    incidents: body.incidents.features.map(incidentFrom),
    floods: body.floods ? [...parseFeatureCollection(JSON.stringify(body.floods)).values()] : [],
    estimates: body.estimates ? [...parseFeatureCollection(JSON.stringify(body.estimates)).values()] : [],
    scenario: body.scenario ? [...parseFeatureCollection(JSON.stringify(body.scenario)).values()] : [],
    fires: body.fires ? [...parseFeatureCollection(JSON.stringify(body.fires)).values()] : [],
    demoStage: body.demoStage ?? null,
    floodReplay: replayFrom(body.floodReplay),
    fireReplay: replayFrom(body.fireReplay),
  };
}

interface ReplayJson {
  step: ReplayStep | null;
  frames: {
    frame: number; hoursAfter: number; at: string; simulated: boolean;
    confidence?: number | null; coverage?: number | null; falseAlarm?: number | null;
  }[];
  info?: {
    title: string; origin: Position | null; startedAt: string;
    starts?: { position: Position; at: string; label: string }[];
    comparison: Record<string, number | null> | null;
    reference: { label: string; observedAt: string } | null;
  };
}

/** A replay as the server reports it; none when the server predates it. */
export function replayFrom(json: ReplayJson | undefined): FloodReplay {
  if (!json) return { step: null, frames: [], info: null };
  return {
    step: json.step,
    info: json.info ? {
      ...json.info,
      startedAt: new Date(json.info.startedAt),
      starts: (json.info.starts ?? []).map((start) => ({ ...start, at: new Date(start.at) })),
      reference: json.info.reference ? { ...json.info.reference, observedAt: new Date(json.info.reference.observedAt) } : null,
    } : null,
    frames: json.frames.map((frame) => ({
      ...frame,
      at: new Date(frame.at),
      confidence: frame.confidence ?? null,
      coverage: frame.coverage ?? null,
      falseAlarm: frame.falseAlarm ?? null,
    })),
  };
}

/** The whole AI forecast for a frame, for comparing with what was observed. Null when the frame has none. */
export async function loadPrediction(frame: number, hazard: ReplayHazard = 'flood'): Promise<ScenarioFeature | null> {
  const { feature } = await request<{ feature: Feature | null }>('GET', `/${hazard}-replay/frames/${frame}/prediction`);
  return feature ? parseFeature(feature) : null;
}

/** The replay's independent reference outline (e.g. EFFIS burnt area). Null when it has none. */
export async function loadReference(hazard: ReplayHazard): Promise<ScenarioFeature | null> {
  const { feature } = await request<{ feature: Feature | null }>('GET', `/${hazard}-replay/reference`);
  return feature ? parseFeature(feature) : null;
}

function parseFeature(feature: Feature): ScenarioFeature | null {
  return parseFeatureCollection(JSON.stringify({ type: 'FeatureCollection', features: [feature] })).values().next().value ?? null;
}

/** Shows a replay step, or ends the replay with null. Starting one replay ends the other. */
export async function setReplayStep(hazard: ReplayHazard, step: ReplayStep | null): Promise<FloodReplay> {
  return replayFrom(await request<ReplayJson>('POST', `/${hazard}-replay`, step ?? { step: null }));
}

export function setFloodReplayStep(step: ReplayStep | null): Promise<FloodReplay> {
  return setReplayStep('flood', step);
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
// Alerts by SMS (need the authority key)
// ---------------------------------------------------------------------------

export interface AlertContact {
  id: string;
  name: string;
  /** Masked by the server, e.g. "+353 •••• 0199". */
  number: string;
}

export interface AlertResult {
  contactId: string;
  name: string;
  ok: boolean;
  error?: string;
}

export interface AlertSetup {
  configured: boolean;
  /** e.g. "Vonage"; null when alerts are off. */
  provider: string | null;
  contacts: AlertContact[];
}

export async function listAlertContacts(): Promise<AlertSetup> {
  return request('GET', '/alerts', undefined, true);
}

/** Sends to each contact. Resolves with a result per contact, even when some fail. */
export async function sendAlert(contactIds: string[], message: string): Promise<AlertResult[]> {
  try {
    return (await request<{ results: AlertResult[] }>('POST', '/alerts', { contactIds, message })).results;
  } catch (error) {
    // 502: every recipient failed; the body still lists why.
    if (error instanceof AlertsFailed) return error.results;
    throw error;
  }
}

/** Rings every SAOL app connected to the server (a simulated call). Resolves with how many phones were listening. */
export async function ringPhones(message: string): Promise<number> {
  return (await request<{ phones: number }>('POST', '/calls', { message })).phones;
}

class AlertsFailed extends ApiError {
  readonly results: AlertResult[];
  constructor(results: AlertResult[]) {
    super(502, 'No alert could be sent');
    this.results = results;
  }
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

/** `withKey` sends the authority key on a read too (alerts need it). */
async function request<T>(method: string, path: string, body?: unknown, withKey = false): Promise<T> {
  let response: Response;
  try {
    const key = method === 'GET' && !withKey ? null : getAuthorityKey();
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        // Skips ngrok's free-plan warning page when the dashboard is opened through ngrok.
        'ngrok-skip-browser-warning': '1',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the SAOL server. Is it running (cd server && npm start)?');
  }
  const text = await response.text();
  let json: { error?: string; results?: AlertResult[] } | null = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: for example a proxy or tunnel error page.
    if (response.ok) throw new ApiError(response.status, 'The server sent something the dashboard cannot read');
  }
  if (response.status === 401) throw new KeyRequiredError(json?.error ?? 'Authority key required');
  if (response.status === 502 && json?.results) throw new AlertsFailed(json.results);
  if (!response.ok) throw new ApiError(response.status, json?.error ?? `Server answered ${response.status}`);
  return json as T;
}
