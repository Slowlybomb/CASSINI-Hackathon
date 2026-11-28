import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import type { IncidentInput } from '../src/types.ts';

const bridge: IncidentInput = {
  type: 'bridge_closed',
  severity: 'high',
  status: 'active',
  title: 'Pankrativskyi Bridge closed',
  description: 'Water over the deck',
  geometry: { type: 'Point', coordinates: [32.60275, 46.64032] },
};

describe('Store', () => {
  let store: Store;
  beforeEach(() => { store = new Store(':memory:'); });

  it('creates, updates and lists refuges', () => {
    const refuge = store.createRefuge({ name: 'School No. 12', position: [32.61, 46.64], capacity: 400, status: 'open' });
    assert.equal(store.listRefuges().length, 1);
    const updated = store.updateRefuge(refuge.id, { status: 'full' });
    assert.equal(updated?.status, 'full');
    assert.equal(updated?.capacity, 400);
    assert.ok((updated?.revision ?? 0) > refuge.revision);
  });

  it('hides deleted records from lists but reports them as changes', () => {
    const refuge = store.createRefuge({ name: 'Gym', position: [32.6, 46.6], capacity: null, status: 'open' });
    const before = store.revision();
    assert.equal(store.deleteRefuge(refuge.id), true);
    assert.equal(store.listRefuges().length, 0);
    assert.equal(store.getRefuge(refuge.id), null);
    const changes = store.changesSince(before);
    assert.equal(changes.refuges.length, 1);
    assert.ok(changes.refuges[0].deletedAt);
    assert.equal(store.deleteRefuge(refuge.id), false);
  });

  it('returns only what changed after a revision', () => {
    store.createRefuge({ name: 'A', position: [32.6, 46.6], capacity: null, status: 'open' });
    const mark = store.revision();
    const incident = store.createIncident(bridge);
    const changes = store.changesSince(mark);
    assert.equal(changes.refuges.length, 0);
    assert.deepEqual(changes.incidents.map((i) => i.id), [incident.id]);
    assert.equal(changes.revision, store.revision());
  });

  it('filters incidents by status and keeps geometry', () => {
    const line = store.createIncident({
      ...bridge, type: 'flooded_road', title: 'Flooded road',
      geometry: { type: 'LineString', coordinates: [[32.6, 46.63], [32.61, 46.635]] },
    });
    store.createIncident(bridge);
    store.updateIncident(line.id, { status: 'resolved' });
    assert.equal(store.listIncidents('active').length, 1);
    assert.equal(store.listIncidents('resolved')[0].geometry.type, 'LineString');
    assert.equal(store.listIncidents().length, 2);
  });

  it('notifies on every write', () => {
    const seen: number[] = [];
    store.onChange = (revision) => seen.push(revision);
    const refuge = store.createRefuge({ name: 'A', position: [32.6, 46.6], capacity: null, status: 'open' });
    store.updateRefuge(refuge.id, { name: 'B' });
    store.deleteRefuge(refuge.id);
    assert.deepEqual(seen, [1, 2, 3]);
  });
});

describe('database upgrade', () => {
  it('adds flood areas to a version 1 database and keeps its refuges', () => {
    const dir = mkdtempSync(join(tmpdir(), 'saol-'));
    const path = join(dir, 'saol.db');
    try {
      // A database as the first server version left it.
      const old = new DatabaseSync(path);
      old.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
        INSERT INTO meta (key, value) VALUES ('revision', 1);
        CREATE TABLE refuges (id TEXT PRIMARY KEY, name TEXT NOT NULL, lon REAL NOT NULL, lat REAL NOT NULL,
          capacity INTEGER, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          deleted_at TEXT, revision INTEGER NOT NULL);
        CREATE TABLE incidents (id TEXT PRIMARY KEY, type TEXT NOT NULL, severity TEXT NOT NULL, status TEXT NOT NULL,
          title TEXT NOT NULL, description TEXT NOT NULL, geometry TEXT NOT NULL, reported_at TEXT NOT NULL,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, revision INTEGER NOT NULL);
        INSERT INTO refuges VALUES ('r1', 'School No. 12', 32.61, 46.64, 400, 'open',
          '2026-11-28T10:00:00Z', '2026-11-28T10:00:00Z', NULL, 1);
        PRAGMA user_version = 1;
      `);
      old.close();

      const store = new Store(path);
      assert.equal(store.listRefuges()[0].name, 'School No. 12');
      const flood = store.createFloodArea({
        name: 'Riverbank',
        geometry: { type: 'Polygon', coordinates: [[[32.6, 46.6], [32.61, 46.6], [32.61, 46.61], [32.6, 46.6]]] },
        source: 'Drone survey',
        attribution: null,
      });
      assert.equal(store.revision(), 2);
      assert.deepEqual(store.changesSince(1).floodAreas.map((f) => f.id), [flood.id]);
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
