// The HTTP API. See server/README.md for the endpoints.

import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createAlertService, InvalidAlert, MAX_SMS_LENGTH, maskNumber, type AlertService } from './alerts.ts';
import { hasWriteKey, isWrite } from './auth.ts';
import { collection, estimateFeatures, floodAreaFeature, incidentFeature, refugeFeature } from './geojson.ts';
import { incidentReached } from './flood-arrival.ts';
import {
  finalBurntFeature, FIRE_BURNT_ID, FIRE_FORECAST_ID, FIRE_OBSERVED_ID, predictionFeature, referenceFeature, REPLAY_FORECAST_ID, REPLAY_WATER_ID, replayFeatures,
  replaySummary,
} from './flood-replay.ts';
import { loadKhersonDemo } from './kherson-demo.ts';
import type { Changes, Store } from './store.ts';
import {
  ESTIMATE_MODELS, INCIDENT_STATUSES, UNPUBLISHED_STATUSES, type EstimateModel, type IncidentStatus, type ReplayHazard,
} from './types.ts';
import {
  estimateInput, floodAreaInput, floodAreaPatch, incidentInput, incidentPatch, InvalidInput, refugeInput, refugePatch,
  replayFrameInput, replayInfoInput, replayStepInput,
} from './validation.ts';

const API = '/api/v1';
// Flood outlines traced from satellite imagery can run to a few megabytes.
const MAX_BODY_BYTES = 8_000_000;
const HEARTBEAT_MS = 25_000;

type Handler = (request: IncomingMessage, url: URL, params: string[]) => Promise<Reply> | Reply;
type Reply = { status: number; body?: unknown } | { stream: true };

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ApiOptions {
  /** When set, POST, PATCH, DELETE and alert requests need the authority key. */
  writeKey?: string;
  /** Separate bearer token for publishing model estimates. */
  estimateToken?: string;
  /** SMS alerts. Without it, the alert endpoints report that alerts aren't set up. */
  alerts?: AlertService;
  /** Allow publishing the Kherson exercise stage (POST /demo/kherson). */
  khersonDemo?: boolean;
}

export function createApi(store: Store, options: ApiOptions = {}): Server {
  const writeKey = options.writeKey || undefined;
  const estimateToken = options.estimateToken || undefined;
  const alerts = options.alerts ?? createAlertService([]);
  const khersonDemoEnabled = options.khersonDemo === true;
  if (!khersonDemoEnabled && store.khersonReplay().stage !== 'off') store.setKhersonStage('off');
  const demo = khersonDemoEnabled || store.khersonReplay().revision > 0 ? loadKhersonDemo() : null;
  const streams = new Set<ServerResponse>();
  /** Streams opened by dashboards (`/events?client=dashboard`): not counted as phones. */
  const dashboards = new Set<ServerResponse>();
  store.onChange = (revision) => {
    for (const response of streams) response.write(`event: change\ndata: ${JSON.stringify({ revision })}\n\n`);
  };

  // -------------------------------------------------------------------------
  // Routes
  // -------------------------------------------------------------------------

  const routes: [string, RegExp, Handler][] = [
    ['GET', /^\/health$/, () => ok({ ok: true, revision: store.revision(), writeProtected: writeKey !== undefined })],

    // Refuges
    ['GET', /^\/refuges$/, () => ok(collection(store.listRefuges().map(refugeFeature)))],
    ['POST', /^\/refuges$/, async (req) => created(refugeFeature(store.createRefuge(refugeInput(await readJson(req)))))],
    ['GET', /^\/refuges\/([\w-]+)$/, (_r, _u, [id]) => ok(refugeFeature(found(store.getRefuge(id))))],
    ['PATCH', /^\/refuges\/([\w-]+)$/, async (req, _u, [id]) =>
      ok(refugeFeature(found(store.updateRefuge(id, refugePatch(await readJson(req))))))],
    ['DELETE', /^\/refuges\/([\w-]+)$/, (_r, _u, [id]) => (store.deleteRefuge(id) ? noContent() : notFound())],

    // Incidents
    ['GET', /^\/incidents$/, (_r, url) => ok(collection(store.listIncidents(statusFilter(url)).map(incidentFeature)))],
    ['POST', /^\/incidents$/, async (req) => created(incidentFeature(store.createIncident(incidentInput(await readJson(req)))))],
    ['GET', /^\/incidents\/([\w-]+)$/, (_r, _u, [id]) => ok(incidentFeature(found(store.getIncident(id))))],
    ['PATCH', /^\/incidents\/([\w-]+)$/, async (req, _u, [id]) =>
      ok(incidentFeature(found(store.updateIncident(id, incidentPatch(await readJson(req))))))],
    ['DELETE', /^\/incidents\/([\w-]+)$/, (_r, _u, [id]) => (store.deleteIncident(id) ? noContent() : notFound())],

    // Flood areas
    ['GET', /^\/floods$/, () => ok(collection(store.listFloodAreas().map(floodAreaFeature)))],
    ['POST', /^\/floods$/, async (req) => created(floodAreaFeature(store.createFloodArea(floodAreaInput(await readJson(req)))))],
    ['GET', /^\/floods\/([\w-]+)$/, (_r, _u, [id]) => ok(floodAreaFeature(found(store.getFloodArea(id))))],
    ['PATCH', /^\/floods\/([\w-]+)$/, async (req, _u, [id]) =>
      ok(floodAreaFeature(found(store.updateFloodArea(id, floodAreaPatch(await readJson(req))))))],
    ['DELETE', /^\/floods\/([\w-]+)$/, (_r, _u, [id]) => (store.deleteFloodArea(id) ? noContent() : notFound())],

    ['GET', /^\/estimates$/, () => ok(collection(estimateFeatures(store.estimatesSince(0))))],
    ['PUT', /^\/estimates\/([a-z0-9-]+)\/([a-z0-9][a-z0-9_-]{0,63})$/, async (req, _u, [model, regionId]) => {
      if (!estimateToken) throw new HttpError(503, 'Estimate publishing is disabled');
      if (!hasWriteKey(req, estimateToken)) {
        throw new HttpError(401, 'Invalid estimate publishing token');
      }
      if (!(ESTIMATE_MODELS as readonly string[]).includes(model)) {
        throw new HttpError(400, 'Unknown estimate model');
      }
      const selected = model as EstimateModel;
      const estimate = store.publishEstimate(selected, regionId, estimateInput(await readJson(req), selected));
      if (!estimate) throw new HttpError(409, 'A newer acquisition is already published for this model and region');
      return ok({ revision: estimate.revision, feature: estimateFeatures([estimate])[0] ?? null });
    }],

    // Forecast replays, flood and fire (see floods/frames.py, fires/frames.py and src/flood-replay.ts).
    ['GET', /^\/(flood|fire)-replay$/, (_r, _u, [hazard]) => ok(replaySummary(store, hazard as ReplayHazard))],
    ['POST', /^\/(flood|fire)-replay$/, async (req, _u, [h]) => {
      const hazard = h as ReplayHazard;
      store.setReplayStep(replayStepInput(await readJson(req), store.replayStepCount(), hazard), hazard);
      return ok(replaySummary(store, hazard));
    }],
    ['PUT', /^\/(flood|fire)-replay\/frames\/(\d{1,2})$/, async (req, _u, [hazard, frame]) => {
      store.putReplayFrame(Number(frame), replayFrameInput(await readJson(req)), hazard as ReplayHazard);
      return ok(replaySummary(store, hazard as ReplayHazard));
    }],
    ['GET', /^\/(flood|fire)-replay\/frames\/(\d{1,2})\/prediction$/, (_r, _u, [hazard, frame]) => {
      if (!store.replayFrame(Number(frame), hazard as ReplayHazard)) throw new HttpError(404, 'No such frame');
      return ok({ feature: predictionFeature(store, Number(frame), hazard as ReplayHazard) });
    }],
    ['DELETE', /^\/(flood|fire)-replay\/frames$/, (_r, _u, [hazard]) => {
      store.clearReplayFrames(hazard as ReplayHazard);
      return noContent();
    }],
    ['PUT', /^\/(flood|fire)-replay\/info$/, async (req, _u, [hazard]) => {
      store.putReplayInfo(hazard as ReplayHazard, replayInfoInput(await readJson(req)));
      return ok(replaySummary(store, hazard as ReplayHazard));
    }],
    // The independent reference outline (e.g. EFFIS), for the dashboard's comparison.
    ['GET', /^\/(flood|fire)-replay\/reference$/, (_r, _u, [hazard]) => ok({ feature: referenceFeature(store, hazard as ReplayHazard) })],

    ['POST', /^\/demo\/kherson$/, async (req) => {
      if (!khersonDemoEnabled) return notFound();
      const body = await readJson(req);
      const stage = body && typeof body === 'object' && 'stage' in body ? body.stage : null;
      if (stage !== 'off' && stage !== 'initial' && stage !== 'closure') {
        throw new InvalidInput('stage must be off, initial or closure');
      }
      store.setKhersonStage(stage);
      return ok({ stage });
    }],

    // Sync for phones and dashboards: everything changed after a revision, including deletions.
    ['GET', /^\/updates$/, (_r, url) => {
      const since = Number(url.searchParams.get('since') ?? '0');
      if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'since must be a revision number (0 or more)');
      const changes = store.changesSince(since);
      // Suggestions (proposed or dismissed) are for review; phones never receive them. The dashboard asks with ?proposed=1.
      const withProposals = url.searchParams.get('proposed') === '1';
      const replay = store.khersonReplay();
      const scenario = demo && replay.revision > since ? demo.featuresFor[replay.stage] : null;
      const scenarioIds = new Set(scenario?.map((feature) => feature.id));
      const shown = floodLayers(changes, since);
      const incidents = incidentLayers(changes, since, withProposals);
      return ok({
        revision: changes.revision,
        refuges: collection(changes.refuges.filter((r) => !r.deletedAt).map(refugeFeature)),
        incidents: collection(incidents.shown.map(incidentFeature)),
        floods: collection(shown.floods),
        estimates: collection(shown.estimates),
        fires: collection(shown.fires),
        floodReplay: replaySummary(store),
        fireReplay: replaySummary(store, 'fire'),
        ...(khersonDemoEnabled ? { demoStage: replay.stage } : {}),
        ...(scenario ? { scenario: collection(scenario) } : {}),
        deleted: {
          refuges: changes.refuges.filter((r) => r.deletedAt).map((r) => r.id),
          incidents: incidents.deleted,
          floods: shown.deletedFloods,
          estimates: shown.deletedEstimates,
          fires: shown.deletedFires,
          ...(demo && scenario ? { scenario: demo.ids.filter((id) => !scenarioIds.has(id)) } : {}),
        },
      });
    }],

    // Alerts by SMS (authority key needed, also for reading).
    ['GET', /^\/alerts$/, () => ok({
      configured: alerts.configured,
      provider: alerts.provider,
      contacts: alerts.contacts.map((c) => ({ id: c.id, name: c.name, number: maskNumber(c.number) })),
    })],
    ['POST', /^\/alerts$/, async (req) => {
      const body = (await readJson(req)) as { contactIds?: unknown; message?: unknown } | null;
      const results = await alerts.send(body?.contactIds as string[], body?.message as string);
      return { status: results.some((r) => r.ok) ? 200 : 502, body: { results } };
    }],

    // Simulated call: rings every SAOL app connected to /events (authority key needed).
    ['POST', /^\/calls$/, async (req) => {
      const body = (await readJson(req)) as { message?: unknown } | null;
      const message = typeof body?.message === 'string' ? body.message.trim() : '';
      if (message.length > MAX_SMS_LENGTH) throw new InvalidInput(`message must be at most ${MAX_SMS_LENGTH} characters`);
      const call = { id: randomUUID(), message, at: new Date().toISOString(), simulated: true };
      for (const response of streams) response.write(`event: call\ndata: ${JSON.stringify(call)}\n\n`);
      return ok({ id: call.id, phones: streams.size - dashboards.size });
    }],

    // Live notifications (server-sent events): "change" with the new revision,
    // "call" for a simulated call.
    ['GET', /^\/events$/, () => ({ stream: true })],
  ];

  /**
   * Incidents for /updates. While the flood replay runs, automatic suggestions
   * (e.g. bridges the flood reached) show only once the water shown has reached
   * them, and are listed as deleted until then. Incidents entered by hand always show.
   */
  function incidentLayers(changes: Changes, since: number, withProposals: boolean) {
    const replay = store.floodReplay();
    const replayChanged = replay.revision > since;
    const sendable = (replayChanged ? store.listIncidents('all') : changes.incidents.filter((i) => !i.deletedAt))
      .filter((i) => withProposals || !UNPUBLISHED_STATUSES.includes(i.status));
    const deleted = changes.incidents.filter((i) => i.deletedAt).map((i) => i.id);
    const { step } = replay;
    if (!step) return { shown: sendable, deleted };
    // The water shown: this frame's once revealed, otherwise the previous frame's (-1: none yet).
    const waterFrame = step.phase === 'observed' ? step.frame : step.frame - 1;
    const shown = sendable.filter((i) => incidentReached(store, i, waterFrame));
    const hidden = sendable.filter((i) => !shown.includes(i));
    return { shown, deleted: [...deleted, ...hidden.map((i) => i.id)] };
  }

  /**
   * Flood areas, estimates and fire layers for /updates. While the replay runs
   * (one step for both hazards), the flood replay's layers replace the observed
   * flood areas, the fire replay's layers (in `fires`) appear, and the model
   * estimates are hidden. Otherwise the real layers show, with the fire's full
   * burnt area. When anything about the replay changes, layers no longer shown
   * are listed in `deleted`.
   */
  function floodLayers(changes: Changes, since: number) {
    const flood = store.replay('flood');
    const fire = store.replay('fire');
    const replayChanged = flood.revision > since || fire.revision > since;
    const fireFramesChanged = store.replayFramesRevision('fire') > since;
    const step = flood.step ?? fire.step;
    const liveFloods = (replayChanged ? store.listFloodAreas() : changes.floodAreas.filter((f) => !f.deletedAt));
    const liveEstimates = (replayChanged ? store.estimatesSince(0) : changes.estimates).filter((e) => e.geometry !== null);
    const deletedFloods = changes.floodAreas.filter((f) => f.deletedAt).map((f) => f.id);
    const deletedEstimates = changes.estimates.filter((e) => e.geometry === null).map((e) => e.id);
    const refresh = replayChanged || fireFramesChanged;
    // Layers not on show, deleted whenever the replay or its frames changed.
    const gone = (shown: { id?: string | number }[], ids: string[]) =>
      refresh ? ids.filter((id) => !shown.some((f) => f.id === id)) : [];
    const fireIds = [FIRE_BURNT_ID, FIRE_FORECAST_ID, FIRE_OBSERVED_ID];

    if (step) {
      const updatedAt = flood.updatedAt ?? fire.updatedAt;
      const hasFloodFrames = store.replayFrameTimes('flood').length > 0;
      const floodFeatures = refresh && hasFloodFrames ? replayFeatures(store, step, updatedAt, 'flood') : [];
      const water = floodFeatures.filter((f) => f.id === REPLAY_WATER_ID);
      const forecast = floodFeatures.filter((f) => f.id === REPLAY_FORECAST_ID);
      const fires = refresh ? replayFeatures(store, step, updatedAt, 'fire') : [];
      return {
        // Without flood frames, the observed flood stays.
        floods: hasFloodFrames ? water : liveFloods.map(floodAreaFeature),
        estimates: forecast,
        fires,
        deletedFloods: [
          ...deletedFloods, ...(hasFloodFrames ? liveFloods.map((f) => f.id) : []), ...gone(water, [REPLAY_WATER_ID]),
        ],
        deletedEstimates: [...deletedEstimates, ...liveEstimates.map((e) => e.id), ...gone(forecast, [REPLAY_FORECAST_ID])],
        deletedFires: gone(fires, fireIds),
      };
    }
    const burnt = refresh ? finalBurntFeature(store, fire.updatedAt) : null;
    const fires = burnt ? [burnt] : [];
    return {
      floods: liveFloods.map(floodAreaFeature),
      estimates: estimateFeatures(liveEstimates),
      fires,
      deletedFloods: [...deletedFloods, ...gone([], [REPLAY_WATER_ID])],
      deletedEstimates: [...deletedEstimates, ...gone([], [REPLAY_FORECAST_ID])],
      deletedFires: gone(fires, fireIds),
    };
  }

  // -------------------------------------------------------------------------
  // Request handling
  // -------------------------------------------------------------------------

  const server = createServer(async (request, response) => {
    setCors(response);
    if (request.method === 'OPTIONS') return send(response, 204);

    const url = new URL(request.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith(API)) return send(response, 404, { error: 'Not found' });
    const path = url.pathname.slice(API.length) || '/';

    const matching = routes.filter(([, pattern]) => pattern.test(path));
    const route = matching.find(([method]) => method === request.method);
    if (!route) {
      return matching.length > 0
        ? send(response, 405, { error: `Use ${matching.map(([m]) => m).join(' or ')}` })
        : send(response, 404, { error: 'Not found' });
    }

    const needsKey = isWrite(request.method) || path.startsWith('/alerts');
    if (needsKey && !hasWriteKey(request, writeKey)) {
      return send(response, 401, { error: 'Authority key required' });
    }

    try {
      const params = (route[1].exec(path) ?? []).slice(1);
      const reply = await route[2](request, url, params);
      if ('stream' in reply) return openStream(request, response, url.searchParams.get('client') === 'dashboard');
      if (path === '/updates' || path === '/estimates') response.setHeader('Cache-Control', 'no-store');
      send(response, reply.status, reply.body);
    } catch (error) {
      if (error instanceof InvalidInput || error instanceof InvalidAlert) return send(response, 400, { error: error.message });
      if (error instanceof HttpError) return send(response, error.status, { error: error.message });
      console.error(error);
      send(response, 500, { error: 'Server error' });
    }
  });

  function openStream(request: IncomingMessage, response: ServerResponse, dashboard: boolean): void {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    response.write(`event: hello\ndata: ${JSON.stringify({ revision: store.revision() })}\n\n`);
    streams.add(response);
    if (dashboard) dashboards.add(response);
    const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), HEARTBEAT_MS);
    request.on('close', () => {
      clearInterval(heartbeat);
      streams.delete(response);
      dashboards.delete(response);
    });
  }

  server.on('close', () => {
    for (const response of streams) response.end();
    streams.clear();
    dashboards.clear();
  });

  return server;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ok = (body: unknown): Reply => ({ status: 200, body });
const created = (body: unknown): Reply => ({ status: 201, body });
const noContent = (): Reply => ({ status: 204 });
const notFound = (): Reply => ({ status: 404, body: { error: 'Not found' } });

function found<T>(value: T | null): T {
  if (value === null) throw new HttpError(404, 'Not found');
  return value;
}

/** `?status=`: one status, or all. Without it: active and resolved, never suggestions under review or dismissed. */
function statusFilter(url: URL): IncidentStatus | 'all' | 'published' {
  const status = url.searchParams.get('status');
  if (status === null) return 'published';
  if (status === 'all' || (INCIDENT_STATUSES as readonly string[]).includes(status)) return status as IncidentStatus | 'all';
  throw new HttpError(400, 'status must be active, resolved, proposed, dismissed or all');
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
  } catch {
    throw new InvalidInput('Request body must be JSON');
  }
}

function setCors(response: ServerResponse): void {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function send(response: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    response.writeHead(status).end();
    return;
  }
  const geo = typeof body === 'object' && body !== null && 'type' in body;
  response.writeHead(status, { 'Content-Type': geo ? 'application/geo+json' : 'application/json' });
  response.end(JSON.stringify(body));
}
