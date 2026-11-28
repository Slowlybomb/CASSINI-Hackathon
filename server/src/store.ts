// The SQLite database: refuges, incidents and the change counter.
//
// Every write gets the next value of a global revision counter. Deleted records
// are kept with `deletedAt` set, so a phone that was offline can ask for
// everything since the last revision it saw and learn about deletions too.

import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Incident, IncidentInput, Refuge, RefugeInput } from './types.ts';

const SCHEMA_VERSION = 1;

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

interface RefugeRow {
  id: string; name: string; lon: number; lat: number; capacity: number | null; status: string;
  created_at: string; updated_at: string; deleted_at: string | null; revision: number;
}

interface IncidentRow {
  id: string; type: string; severity: string; status: string; title: string; description: string;
  geometry: string; reported_at: string; created_at: string; updated_at: string;
  deleted_at: string | null; revision: number;
}

export interface Changes {
  revision: number;
  refuges: Refuge[];    // includes deleted records, with deletedAt set
  incidents: Incident[];
}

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

  listIncidents(status?: 'active' | 'resolved'): Incident[] {
    const rows = status
      ? this.db.prepare('SELECT * FROM incidents WHERE deleted_at IS NULL AND status = ? ORDER BY reported_at DESC').all(status)
      : this.db.prepare('SELECT * FROM incidents WHERE deleted_at IS NULL ORDER BY reported_at DESC').all();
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
        INSERT INTO incidents (id, type, severity, status, title, description, geometry, reported_at, created_at, updated_at, revision)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, input.type, input.severity, input.status, input.title, input.description,
        JSON.stringify(input.geometry), input.reportedAt ?? now, now, now, revision,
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

  deleteIncident(id: string): boolean {
    if (!this.getIncident(id)) return false;
    this.write((revision, now) => {
      this.db.prepare('UPDATE incidents SET deleted_at = ?, updated_at = ?, revision = ? WHERE id = ?').run(now, now, revision, id);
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
    return { revision: this.revision(), refuges: refuges.map(toRefuge), incidents: incidents.map(toIncident) };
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
    if (version !== 0) throw new Error(`Unknown database schema version ${version}`);
    this.db.exec('BEGIN');
    this.db.exec(SCHEMA);
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    this.db.exec('COMMIT');
  }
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
