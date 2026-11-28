import { describe, expect, it } from 'vitest';
import manifestText from '@scenario/scenario.json?raw';
import featuresText from '@scenario/features.geojson?raw';
import { isHazard, parseFeatureCollection, parseScenario, provenanceOf, ScenarioFormatError } from '../src/data/scenario';

const manifest = () => JSON.parse(manifestText);
const features = () => JSON.parse(featuresText);

describe('parseScenario with the shared Kherson files', () => {
  const scenario = parseScenario(manifestText, featuresText);

  it('resolves both stages and their routes', () => {
    expect(scenario.stages.initial.route.id).toBe(manifest().stages.initial.activeRouteId);
    expect(scenario.stages.closure.route.id).toBe(manifest().stages.closure.activeRouteId);
    expect(scenario.stages.closure.updatedAt > scenario.stages.initial.updatedAt).toBe(true);
  });

  it('adds a closure only in the closure stage', () => {
    const closures = scenario.stages.closure.features.filter((f) => f.kind === 'closure');
    expect(closures.length).toBe(1);
    expect(scenario.stages.initial.features).not.toContain(closures[0]);
  });

  it('marks the flood footprint as the only observed feature', () => {
    const observed = [...scenario.features.values()].filter((f) => provenanceOf(f) === 'Observed');
    expect(observed.map((f) => f.kind)).toEqual(['flood']);
  });
});

describe('validation', () => {
  const reject = (m: object, f: object) =>
    expect(() => parseScenario(JSON.stringify(m), JSON.stringify(f))).toThrow(ScenarioFormatError);

  it('rejects a duplicate feature ID', () => {
    const f = features();
    f.features.push(structuredClone(f.features[0]));
    reject(manifest(), f);
  });

  it('rejects a timestamp that is not UTC', () => {
    const f = features();
    f.features.find((x: { properties: { observedAt?: string } }) => x.properties.observedAt)
      .properties.observedAt = '2023-06-07T13:01:00+03:00';
    reject(manifest(), f);
  });

  it('rejects a stage whose active route is missing', () => {
    const m = manifest();
    m.stages.closure.activeRouteId = 'missing';
    reject(m, features());
  });

  it('rejects a point supplied as a route', () => {
    const f = features();
    const route = f.features.find((x: { properties: { kind: string } }) => x.properties.kind === 'route');
    route.geometry = { type: 'Point', coordinates: [32.6, 46.64] };
    reject(manifest(), f);
  });

  it('rejects a non-boolean simulated flag', () => {
    const f = features();
    f.features[0].properties.simulated = 'yes';
    reject(manifest(), f);
  });
});

describe('provenance', () => {
  const one = (properties: object) =>
    [...parseFeatureCollection(JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature', id: 'x',
        properties: { kind: 'flood', label: 'x', source: 'x', ...properties },
        geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      }],
    })).values()][0];

  it('follows the phone app: estimate, then simulated, then observed', () => {
    expect(provenanceOf(one({ estimated: true, simulated: false }))).toBe('Estimate');
    expect(provenanceOf(one({ simulated: true }))).toBe('Simulated');
    expect(provenanceOf(one({ simulated: false }))).toBe('Observed');
  });

  it('shows no provenance when the data does not say', () => {
    expect(provenanceOf(one({}))).toBeNull();
  });
});

describe('hazard kinds outside the contract', () => {
  it('accepts and lists a smoke plume as a hazard', () => {
    const collection = parseFeatureCollection(JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature', id: 'smoke-1',
        properties: { kind: 'smoke', label: 'Smoke plume', source: 'model', estimated: true, observedAt: '2023-06-07T15:00:00Z' },
        geometry: { type: 'LineString', coordinates: [[32.6, 46.64], [32.7, 46.7]] },
      }],
    }));
    const smoke = collection.get('smoke-1');
    expect(smoke && isHazard(smoke)).toBe(true);
  });

  it('still enforces geometry for kinds in the contract', () => {
    expect(() => parseFeatureCollection(JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature', id: 'f', properties: { kind: 'flood', label: 'x', source: 'x' },
        geometry: { type: 'Point', coordinates: [0, 0] },
      }],
    }))).toThrow(ScenarioFormatError);
  });
});
