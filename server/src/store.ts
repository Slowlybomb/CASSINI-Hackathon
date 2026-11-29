// The SQLite database: refuges, incidents, flood areas and the change counter.
//
// Every write gets the next value of a global revision counter. Deleted records
// are kept with `deletedAt` set, so a phone that was offline can ask for
// everything since the last revision it saw and learn about deletions too.

import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  Estimate, EstimateInput, EstimateModel, FloodArea, FloodAreaInput, Incident, IncidentInput, IncidentStatus, Refuge, RefugeInput,
  ReplayFrame, ReplayFrameInput, ReplayHazard, ReplayInfo, ReplayStep,
} from './types.ts';
import { REPLAY_HAZARDS, REPLAY_PHASES } from './types.ts';

const SCHEMA_VERSION = 6;

const SCHEMA = `
  CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value INTEGER NOT NULL
  );
  INSERT INTO meta (key, value) VALUES ('revision', 0);

  CREATE TABLE refuges (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    lon        REAL NOT NULL,
    lat        REAL NOT NULL,
    capacity   INTEGER,
    status     TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    revision   INTEGER NOT NULL
  );
  CREATE INDEX refuges_revision ON refuges (revision);

  CREATE TABLE incidents (
    id          TEXT PRIMARY KEY,
    type        TEXT NOT NULL,
    severity    TEXT NOT NULL,
    status      TEXT NOT NULL,
    title       TEXT NOT NULL,
    description TEXT NOT NULL,
    geometry    TEXT NOT NULL,  -- GeoJSON geometry
    reported_at TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    deleted_at  TEXT,
    revision    INTEGER NOT NULL
  );
  CREATE INDEX incidents_revision ON incidents (revision);
`;

/** Added in schema version 2. */
const FLOOD_AREAS = `
  CREATE TABLE flood_areas (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    geometry    TEXT NOT NULL,  -- GeoJSON Polygon or MultiPolygon
    source      TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    attribution TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    deleted_at  TEXT,
    revision    INTEGER NOT NULL
  );
  CREATE INDEX flood_areas_revision ON flood_areas (revision);
`;

const ESTIMATES = `
  CREATE TABLE estimates (
    id TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    region_id TEXT NOT NULL,
    result TEXT NOT NULL,
    revision INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX estimates_revision ON estimates (revision);
`;

/** Added in schema version 5: the flood forecast replay frames (see floods/frames.py). */
const FLOOD_REPLAY = `
  CREATE TABLE flood_replay_frames (
    frame INTEGER PRIMARY KEY,
    body  TEXT NOT NULL  -- ReplayFrameInput as JSON
  );
`;

/** Added in schema version 6: the fire forecast replay frames (see fires/frames.py), and each replay's info. */
const FIRE_REPLAY = `
  CREATE TABLE fire_replay_frames (
    frame INTEGER PRIMARY KEY,
    body  TEXT NOT NULL  -- ReplayFrameInput as JSON
  );
  CREATE TABLE replay_info (
    hazard TEXT PRIMARY KEY,  -- 'flood' or 'fire'
    body   TEXT NOT NULL      -- ReplayInfo as JSON
  );
`;

const FRAME_TABLES: Record<ReplayHazard, string> = { flood: 'flood_replay_frames', fire: 'fire_replay_frames' };

/** A replay's state: the step on show, and the revision and time it last changed. */
export interface ReplayState {
  step: ReplayStep | null;
  /** Revision of the last change to what the replay shows; 0 if it never ran. */
  revision: number;
  /** When it last changed, ISO 8601 UTC, or null if it never ran. */
  updatedAt: string | null;
}

interface EstimateRow {
  id: string; model: EstimateModel; region_id: string; result: string;
  revision: number; updated_at: string;
}

interface RefugeRow {
  id: string; name: string; lon: number; lat: number; capacity: number | null; status: string;
  created_at: string; updated_at: string; deleted_at: string | null; revision: number;
}

interface IncidentRow {
  id: string; type: string; severity: string; status: string; title: string; description: string;
  geometry: string; reported_at: string; created_at: string; updated_at: string;
  deleted_at: string | null; revision: number; suggested: number;
}

interface FloodAreaRow {
  id: string; name: string; geometry: string; source: string; observed_at: string; attribution: string | null;
  created_at: string; updated_at: string; deleted_at: string | null; revision: number;
}

export interface Changes {
  revision: number;
  refuges: Refuge[];    // includes deleted records, with deletedAt set
  incidents: Incident[];
  floodAreas: FloodArea[];
  estimates: Estimate[];
}

const KHERSON_STAGES = ['off', 'initial', 'closure'] as const;
export type KhersonStage = (typeof KHERSON_STAGES)[number];

export class Store {
  private readonly db: DatabaseSync;
  /** Called after every successful write with the new revision. */
  onChange: (revision: number) => void = () => {};

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  revision(): number {
    return (this.db.prepare(`SELECT value FROM meta WHERE key = 'revision'`).get() as { value: number }).value;
  }

  khersonReplay(): { stage: KhersonStage; revision: number } {
    const row = this.db.prepare(`
      SELECT state.value AS stage, rev.value AS revision
      FROM meta AS state, meta AS rev
      WHERE state.key = 'kherson_stage' AND rev.key = 'kherson_revision'
    `).get() as { stage: number; revision: number } | undefined;
    return { stage: row ? KHERSON_STAGES[row.stage] : 'off', revision: row?.revision ?? 0 };
  }

  setKhersonStage(stage: KhersonStage): void {
    if (this.khersonReplay().stage === stage) return;
    this.write((revision) => {
      this.db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES
        ('kherson_stage', ?), ('kherson_revision', ?)
      `).run(KHERSON_STAGES.indexOf(stage), revision);
    });
  }

  // -------------------------------------------------------------------------
  // Forecast replays (flood and fire). Each method takes the hazard and defaults
  // to the flood replay. One replay runs at a time: starting one ends the other.
  // -------------------------------------------------------------------------

  replay(hazard: ReplayHazard): ReplayState {
    const value = (key: string) =>
      (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(`${hazard}_replay_${key}`) as { value: number } | undefined)?.value;
    const step = value('step') ?? -1;
    const updated = value('updated');
    return {
      step: step < 0 ? null : { frame: Math.floor(step / 2), phase: REPLAY_PHASES[step % 2] },
      revision: value('revision') ?? 0,
      updatedAt: updated === undefined ? null : new Date(updated * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    };
  }

  floodReplay(): ReplayState {
    return this.replay('flood');
  }

  /** The replay that is running, if any. */
  runningReplay(): (ReplayState & { hazard: ReplayHazard; step: ReplayStep }) | null {
    for (const hazard of REPLAY_HAZARDS) {
      const state = this.replay(hazard);
      if (state.step) return { ...state, hazard, step: state.step };
    }
    return null;
  }

  /** Shows a step, or ends the replay with null. Starting one replay ends the other. Phones receive the change. */
  setReplayStep(step: ReplayStep | null, hazard: ReplayHazard = 'flood'): void {
    const current = this.replay(hazard).step;
    if (current?.frame === step?.frame && current?.phase === step?.phase) return;
    this.write((revision) => {
      if (step) {
        for (const other of REPLAY_HAZARDS) {
          if (other !== hazard && this.replay(other).step) this.markReplay(revision, null, other);
        }
      }
      this.markReplay(revision, step, hazard);
    });
  }

  setFloodReplayStep(step: ReplayStep | null): void {
    this.setReplayStep(step, 'flood');
  }

  /** Every frame's time, without its layers. */
  replayFrameTimes(hazard: ReplayHazard = 'flood'): Pick<ReplayFrame, 'frame' | 'hoursAfter' | 'at' | 'simulated' | 'confidence' | 'coverage' | 'falseAlarm'>[] {
    return (this.db.prepare(`
      SELECT frame, json_extract(body, '$.hoursAfter') AS hoursAfter, json_extract(body, '$.at') AS at,
        json_extract(body, '$.simulated') AS simulated, json_extract(body, '$.confidence') AS confidence,
        json_extract(body, '$.coverage') AS coverage, json_extract(body, '$.falseAlarm') AS falseAlarm
      FROM ${FRAME_TABLES[hazard]} ORDER BY frame
    `).all() as {
      frame: number; hoursAfter: number; at: string; simulated: number;
      confidence: number | null; coverage: number | null; falseAlarm: number | null;
    }[]).map((row) => ({ ...row, simulated: row.simulated === 1 }));
  }

  replayFrame(frame: number, hazard: ReplayHazard = 'flood'): ReplayFrame | null {
    const row = this.db.prepare(`SELECT body FROM ${FRAME_TABLES[hazard]} WHERE frame = ?`).get(frame) as { body: string } | undefined;
    return row ? { ...JSON.parse(row.body) as ReplayFrameInput, frame } : null;
  }

  /** Adds or replaces one frame. A running replay shows the new layers. */
  putReplayFrame(frame: number, input: ReplayFrameInput, hazard: ReplayHazard = 'flood'): void {
    const { step } = this.replay(hazard);
    this.write((revision) => {
      this.db.prepare(`INSERT OR REPLACE INTO ${FRAME_TABLES[hazard]} (frame, body) VALUES (?, ?)`).run(frame, JSON.stringify(input));
      this.markFrames(revision, hazard);
      if (step) this.markReplay(revision, step, hazard);
    });
  }

  /** Removes every frame and the replay's info, and ends the replay. */
  clearReplayFrames(hazard: ReplayHazard = 'flood'): void {
    const { step } = this.replay(hazard);
    this.write((revision) => {
      this.db.exec(`DELETE FROM ${FRAME_TABLES[hazard]}`);
      this.db.prepare('DELETE FROM replay_info WHERE hazard = ?').run(hazard);
      this.markFrames(revision, hazard);
      if (step) this.markReplay(revision, null, hazard);
    });
  }

  /** Revision of the last change to the frames, for caching what is derived from them. */
  replayFramesRevision(hazard: ReplayHazard = 'flood'): number {
    return (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(`${hazard}_replay_frames_revision`) as { value: number } | undefined)
      ?.value ?? 0;
  }

  replayInfo(hazard: ReplayHazard): ReplayInfo | null {
    const row = this.db.prepare('SELECT body FROM replay_info WHERE hazard = ?').get(hazard) as { body: string } | undefined;
    return row ? JSON.parse(row.body) as ReplayInfo : null;
  }

  putReplayInfo(hazard: ReplayHazard, info: ReplayInfo): void {
    this.write((revision) => {
      this.db.prepare('INSERT OR REPLACE INTO replay_info (hazard, body) VALUES (?, ?)').run(hazard, JSON.stringify(info));
      this.markFrames(revision, hazard);
    });
  }

  private markFrames(revision: number, hazard: ReplayHazard): void {
    this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`${hazard}_replay_frames_revision`, revision);
  }

  private markReplay(revision: number, step: ReplayStep | null, hazard: ReplayHazard): void {
    this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?), (?, ?), (?, ?)').run(
      `${hazard}_replay_step`, step ? step.frame * 2 + REPLAY_PHASES.indexOf(step.phase) : -1,
      `${hazard}_replay_revision`, revision,
      `${hazard}_replay_updated`, Math.floor(Date.now() / 1000),
    );
  }

  /** Replace one model layer and notify clients. Null means a newer layer already exists. */
  publishEstimate(model: EstimateModel, regionId: string, input: EstimateInput): Estimate | null {
    const id = `estimate:${model}:${regionId}`;
    const select = this.db.prepare('SELECT * FROM estimates WHERE id = ?');
    const previous = select.get(id) as unknown as EstimateRow | undefined;
    const result = JSON.stringify(input);
    if (previous) {
      const current = toEstimate(previous);
      if (current.observedAt > input.observedAt) return null;
      if (previous.result === result) return current;
    }
    this.write((revision, now) => {
      this.db.prepare(`INSERT INTO estimates (id, model, region_id, result, revision, updated_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
        result = excluded.result, revision = excluded.revision, updated_at = excluded.updated_at
      `).run(id, model, regionId, result, revision, now);
    });
    return toEstimate(select.get(id) as unknown as EstimateRow);
  }

  estimatesSince(since: number): Estimate[] {
    return (this.db.prepare('SELECT * FROM estimates WHERE revision > ? ORDER BY revision').all(since) as unknown as EstimateRow[])
      .map(toEstimate);
  }

  // -------------------------------------------------------------------------
  // Refuges
  // -------------------------------------------------------------------------

  listRefuges(): Refuge[] {
    return (this.db.prepare('SELECT * FROM refuges WHERE deleted_at IS NULL ORDER BY created_at').all() as unknown as RefugeRow[])
      .map(toRefuge);
  }

  getRefuge(id: string): Refuge | null {
    const row = this.db.prepare('SELECT * FROM refuges WHERE id = ? AND deleted_at IS NULL').get(id) as unknown as RefugeRow | undefined;
    return row ? toRefuge(row) : null;
  }

  createRefuge(input: RefugeInput): Refuge {
    const id = randomUUID();
    this.write((revision, now) => {
      this.db.prepare(`
        INSERT INTO refuges (id, name, lon, lat, capacity, status, created_at, updated_at, revision)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, input.name, input.position[0], input.position[1], input.capacity, input.status, now, now, revision);
    });
    return this.getRefuge(id) as Refuge;
  }

  updateRefuge(id: string, patch: Partial<RefugeInput>): Refuge | null {
    const current = this.getRefuge(id);
    if (!current) return null;
    const next = { ...current, ...patch };
    this.write((revision, now) => {
      this.db.prepare(`
        UPDATE refuges SET name = ?, lon = ?, lat = ?, capacity = ?, status = ?, updated_at = ?, revision = ?
        WHERE id = ?
      `).run(next.name, next.position[0], next.position[1], next.capacity, next.status, now, revision, id);
    });
    return this.getRefuge(id);
  }

  deleteRefuge(id: string): boolean {
    if (!this.getRefuge(id)) return false;
    this.write((revision, now) => {
      this.db.prepare('UPDATE refuges SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?').run(now, now, revision, id);
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // Incidents
  // -------------------------------------------------------------------------

  /** Incidents by status. `published` (the default) is active and resolved: no proposed or dismissed suggestions. */
  listIncidents(status: IncidentStatus | 'published' | 'all' = 'published'): Incident[] {
    const rows = status === 'all'
      ? this.db.prepare('SELECT * FROM incidents WHERE deleted_at IS NULL ORDER BY reported_at DESC').all()
      : status === 'published'
        ? this.db.prepare(`SELECT * FROM incidents WHERE deleted_at IS NULL AND status IN ('active', 'resolved') ORDER BY reported_at DESC`).all()
        : this.db.prepare('SELECT * FROM incidents WHERE deleted_at IS NULL AND status = ? ORDER BY reported_at DESC').all(status);
    return (rows as unknown as IncidentRow[]).map(toIncident);
  }

  getIncident(id: string): Incident | null {
    const row = this.db.prepare('SELECT * FROM incidents WHERE id = ? AND deleted_at IS NULL').get(id) as unknown as IncidentRow | undefined;
    return row ? toIncident(row) : null;
  }

  createIncident(input: IncidentInput): Incident {
    const id = randomUUID();
    this.write((revision, now) => {
      this.db.prepare(`
        INSERT INTO incidents (id, type, severity, status, title, description, geometry, reported_at, created_at, updated_at, revision, suggested)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, input.type, input.severity, input.status, input.title, input.description,
        JSON.stringify(input.geometry), input.reportedAt ?? now, now, now, revision,
        input.status === 'proposed' ? 1 : 0,  // a suggestion, whatever review makes of it later
      );
    });
    return this.getIncident(id) as Incident;
  }

  updateIncident(id: string, patch: Partial<IncidentInput>): Incident | null {
    const current = this.getIncident(id);
    if (!current) return null;
    const next = { ...current, ...patch };
    this.write((revision, now) => {
      this.db.prepare(`
        UPDATE incidents SET type = ?, severity = ?, status = ?, title = ?, description = ?, geometry = ?,
          reported_at = ?, updated_at = ?, revision = ?
        WHERE id = ?
      `).run(
        next.type, next.severity, next.status, next.title, next.description, JSON.stringify(next.geometry),
        next.reportedAt, now, revision, id,
      );
    });
    return this.getIncident(id);
  }

  /**
   * Puts every suggestion (an incident created as `proposed`) back up for review,
   * whether it was confirmed, resolved or dismissed since. Returns how many changed.
   */
  resetSuggestions(): number {
    const pending = (this.db.prepare(
      `SELECT COUNT(*) AS n FROM incidents WHERE suggested = 1 AND deleted_at IS NULL AND status != 'proposed'`,
    ).get() as { n: number }).n;
    if (pending === 0) return 0;
    this.write((revision, now) => {
      this.db.prepare(`
        UPDATE incidents SET status = 'proposed', updated_at = ?, revision = ?
        WHERE suggested = 1 AND deleted_at IS NULL AND status != 'proposed'
      `).run(now, revision);
    });
    return pending;
  }

  deleteIncident(id: string): boolean {
    if (!this.getIncident(id)) return false;
    this.write((revision, now) => {
      this.db.prepare('UPDATE incidents SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?').run(now, now, revision, id);
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // Flood areas
  // -------------------------------------------------------------------------

  listFloodAreas(): FloodArea[] {
    return (this.db.prepare('SELECT * FROM flood_areas WHERE deleted_at IS NULL ORDER BY observed_at DESC').all() as unknown as FloodAreaRow[])
      .map(toFloodArea);
  }

  getFloodArea(id: string): FloodArea | null {
    const row = this.db.prepare('SELECT * FROM flood_areas WHERE id = ? AND deleted_at IS NULL').get(id) as unknown as FloodAreaRow | undefined;
    return row ? toFloodArea(row) : null;
  }

  createFloodArea(input: FloodAreaInput): FloodArea {
    const id = randomUUID();
    this.write((revision, now) => {
      this.db.prepare(`
        INSERT INTO flood_areas (id, name, geometry, source, observed_at, attribution, created_at, updated_at, revision)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, input.name, JSON.stringify(input.geometry), input.source, input.observedAt ?? now,
        input.attribution, now, now, revision,
      );
    });
    return this.getFloodArea(id) as FloodArea;
  }

  updateFloodArea(id: string, patch: Partial<FloodAreaInput>): FloodArea | null {
    const current = this.getFloodArea(id);
    if (!current) return null;
    const next = { ...current, ...patch };
    this.write((revision, now) => {
      this.db.prepare(`
        UPDATE flood_areas SET name = ?, geometry = ?, source = ?, observed_at = ?, attribution = ?,
          updated_at = ?, revision = ?
        WHERE id = ?
      `).run(
        next.name, JSON.stringify(next.geometry), next.source, next.observedAt, next.attribution,
        now, revision, id,
      );
    });
    return this.getFloodArea(id);
  }

  deleteFloodArea(id: string): boolean {
    if (!this.getFloodArea(id)) return false;
    this.write((revision, now) => {
      this.db.prepare('UPDATE flood_areas SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?').run(now, now, revision, id);
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // Sync
  // -------------------------------------------------------------------------

  /** Everything written after `since`, including deletions. */
  changesSince(since: number): Changes {
    const refuges = this.db.prepare('SELECT * FROM refuges WHERE revision > ? ORDER BY revision').all(since) as unknown as RefugeRow[];
    const incidents = this.db.prepare('SELECT * FROM incidents WHERE revision > ? ORDER BY revision').all(since) as unknown as IncidentRow[];
    const floodAreas = this.db.prepare('SELECT * FROM flood_areas WHERE revision > ? ORDER BY revision').all(since) as unknown as FloodAreaRow[];
    return {
      revision: this.revision(),
      refuges: refuges.map(toRefuge),
      incidents: incidents.map(toIncident),
      floodAreas: floodAreas.map(toFloodArea),
      estimates: this.estimatesSince(since),
    };
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /** Runs one write in a transaction with the next revision and the current time. */
  private write(apply: (revision: number, now: string) => void): void {
    this.db.exec('BEGIN');
    let revision: number;
    try {
      revision = (this.db.prepare(`UPDATE meta SET value = value + 1 WHERE key = 'revision' RETURNING value`).get() as { value: number }).value;
      apply(revision, nowUtc());
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.onChange(revision);
  }

  private migrate(): void {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version === SCHEMA_VERSION) return;
    if (version > SCHEMA_VERSION) throw new Error(`Unknown database schema version ${version}`);
    this.db.exec('BEGIN');
    if (version === 0) this.db.exec(SCHEMA);
    // Version 1 databases keep their refuges and incidents and gain flood areas.
    if (version < 2) this.db.exec(FLOOD_AREAS);
    if (version < 3) this.db.exec(ESTIMATES);
    // Version 4 remembers which incidents began as automatic suggestions.
    if (version < 4) {
      this.db.exec('ALTER TABLE incidents ADD COLUMN suggested INTEGER NOT NULL DEFAULT 0');
      this.db.exec(`UPDATE incidents SET suggested = 1 WHERE status = 'proposed' OR description LIKE 'Automatic proposal%'`);
    }
    if (version < 5) this.db.exec(FLOOD_REPLAY);
    if (version < 6) this.db.exec(FIRE_REPLAY);
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    this.db.exec('COMMIT');
  }
}

function toEstimate(row: EstimateRow): Estimate {
  return {
    ...JSON.parse(row.result) as EstimateInput,
    id: row.id,
    model: row.model,
    regionId: row.region_id,
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

function toRefuge(row: RefugeRow): Refuge {
  return {
    id: row.id,
    name: row.name,
    position: [row.lon, row.lat],
    capacity: row.capacity,
    status: row.status as Refuge['status'],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    revision: row.revision,
  };
}

function toIncident(row: IncidentRow): Incident {
  return {
    id: row.id,
    type: row.type as Incident['type'],
    severity: row.severity as Incident['severity'],
    status: row.status as Incident['status'],
    title: row.title,
    description: row.description,
    geometry: JSON.parse(row.geometry),
    reportedAt: row.reported_at,
    suggested: row.suggested === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    revision: row.revision,
  };
}

function toFloodArea(row: FloodAreaRow): FloodArea {
  return {
    id: row.id,
    name: row.name,
    geometry: JSON.parse(row.geometry),
    source: row.source,
    observedAt: row.observed_at,
    attribution: row.attribution,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    revision: row.revision,
  };
}

/** Current time as ISO 8601 UTC without milliseconds, as the shared format uses. */
export function nowUtc(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}
