import { describe, expect, it } from 'vitest';
import type { Feature } from 'geojson';
import { incidentFrom, refugeFrom } from '../src/api/client';

// Features exactly as the SAOL server sends them (see server/src/geojson.ts).
const refugeFeature: Feature = {
  type: 'Feature',
  id: 'r1',
  geometry: { type: 'Point', coordinates: [32.61, 46.64] },
  properties: {
    id: 'r1', kind: 'refuge', label: 'School No. 12', source: 'SAOL authority dashboard',
    observedAt: '2026-11-28T14:00:00Z', simulated: false, status: 'full', capacity: 400,
    createdAt: '2026-11-28T13:00:00Z', updatedAt: '2026-11-28T14:00:00Z', revision: 3,
  },
};

const incidentFeature: Feature = {
  type: 'Feature',
  id: 'i1',
  geometry: { type: 'LineString', coordinates: [[32.6, 46.63], [32.61, 46.635]] },
  properties: {
    id: 'i1', kind: 'incident', label: 'Flooded road', source: 'SAOL authority dashboard',
    observedAt: '2026-11-28T13:30:00Z', simulated: false, incidentType: 'flooded_road',
    typeLabel: 'Flooded road', severity: 'high', status: 'active', description: 'Impassable',
    createdAt: '2026-11-28T13:30:00Z', updatedAt: '2026-11-28T13:30:00Z', revision: 4,
  },
};

describe('reading server features', () => {
  it('turns a refuge feature into a refuge', () => {
    expect(refugeFrom(refugeFeature)).toEqual({
      id: 'r1', name: 'School No. 12', position: [32.61, 46.64], capacity: 400, status: 'full',
      updatedAt: '2026-11-28T14:00:00Z',
    });
  });

  it('turns an incident feature into an incident', () => {
    const incident = incidentFrom(incidentFeature);
    expect(incident.type).toBe('flooded_road');
    expect(incident.severity).toBe('high');
    expect(incident.title).toBe('Flooded road');
    expect(incident.reportedAt).toBe('2026-11-28T13:30:00Z');
    expect(incident.geometry.type).toBe('LineString');
  });

  it('reads a missing capacity as null', () => {
    const feature = structuredClone(refugeFeature);
    feature.properties!.capacity = null;
    expect(refugeFrom(feature).capacity).toBeNull();
  });
});
