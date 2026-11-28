import { describe, expect, it } from 'vitest';
import manifestText from '@scenario/scenario.json?raw';
import featuresText from '@scenario/features.geojson?raw';
import { parseScenario } from '../src/data/scenario';
import { mergeEvents, situationAt, situationKey } from '../src/data/sources';
import { historyStart, liveTimeAfter, LIVE_SPEED } from '../src/feed/clock';
import { estimatesSource } from '../src/feed/estimatesSource';
import { scenarioSource } from '../src/feed/scenarioSource';
import { stationsSource } from '../src/feed/stations';

const scenario = parseScenario(manifestText, featuresText);
const sources = [scenarioSource(scenario), stationsSource()];
const at = (time: string) => new Date(`2023-06-07T${time}:00Z`);
const eventsUntil = (time: string) => mergeEvents(sources, at(time));
const bridge = (time: string) =>
  situationAt(eventsUntil(time), at(time)).reports.find((r) => r.stationId === 'station-pankrativskyi');

describe('merged events', () => {
  it('are in time order and stop at the requested time', () => {
    const events = eventsUntil('17:00');
    const times = events.map((e) => e.at.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(Math.max(...times)).toBeLessThanOrEqual(at('17:00').getTime());
  });

  it('mark every field report as simulated relay, never satellite-delivered', () => {
    const reports = eventsUntil('18:00').flatMap((e) => (e.type === 'report' ? [e.report] : []));
    expect(reports.length).toBeGreaterThan(0);
    for (const report of reports) {
      expect(report.simulated).toBe(true);
      expect(report.delivery).toBe('Simulated satellite relay');
    }
  });
});

describe('live station feed', () => {
  it('keeps producing reports after the scenario ends', () => {
    const later = eventsUntil('19:00').filter((e) => e.type === 'report' && e.at > at('18:00'));
    expect(later.length).toBe(3 * 6);  // three stations, every 10 minutes
  });

  it('gives the same reading for the same time', () => {
    expect(bridge('17:10')?.waterLevelCm).toBe(bridge('17:10')?.waterLevelCm);
    const again = situationAt(mergeEvents([stationsSource()], at('17:10')), at('17:10'))
      .reports.find((r) => r.stationId === 'station-pankrativskyi');
    expect(again?.waterLevelCm).toBe(bridge('17:10')?.waterLevelCm);
  });

  it('raises the bridge alert once, at about 16:20', () => {
    const reports = situationAt(eventsUntil('18:00'), at('18:00')).reports
      .filter((r) => r.stationId === 'station-pankrativskyi');
    const raised = reports.filter((r) => r.alertRaised);
    expect(raised.length).toBe(1);
    expect(raised[0].at <= at('16:30')).toBe(true);
    expect(bridge('16:00')?.threshold).toBeUndefined();
  });
});

describe('situationAt', () => {
  it('shows the observed flood from its observation time', () => {
    expect(situationAt(eventsUntil('13:00'), at('13:00')).features).toEqual([]);
    const situation = situationAt(eventsUntil('13:30'), at('13:30'));
    expect(situation.features.map((f) => f.kind)).toEqual(['flood']);
    expect(situation.reports).toEqual([]);
  });

  it('leaves out the simulated test refuge, closure and routes', () => {
    const kinds = situationAt(eventsUntil('18:00'), at('18:00')).features.map((f) => f.kind);
    expect(kinds).toEqual(['flood']);
  });

  it('lists field reports newest first', () => {
    const times = situationAt(eventsUntil('16:00'), at('16:00')).reports.map((r) => r.at.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it('has a key that changes only when content changes', () => {
    const events = eventsUntil('17:00');
    expect(situationKey(situationAt(events, at('16:31')))).toBe(situationKey(situationAt(events, at('16:32'))));
    expect(situationKey(situationAt(events, at('16:31')))).not.toBe(situationKey(situationAt(events, at('16:50'))));
  });
});

describe('estimates', () => {
  const file = (properties: object) => JSON.stringify({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature', id: 'e1',
      properties: { kind: 'flood', label: 'Estimated spread', source: 'model', observedAt: '2023-06-07T17:00:00Z', ...properties },
      geometry: { type: 'Polygon', coordinates: [[[32.6, 46.6], [32.61, 46.6], [32.61, 46.61], [32.6, 46.6]]] },
    }],
  });

  it('appear at their observation time', () => {
    const withEstimates = [...sources, estimatesSource({ 'a.geojson': file({ estimated: true }) })];
    const visible = (time: string) =>
      situationAt(mergeEvents(withEstimates, at(time)), at(time)).features.some((f) => f.id === 'e1');
    expect(visible('16:59')).toBe(false);
    expect(visible('17:00')).toBe(true);
  });

  it('are rejected unless marked estimated', () => {
    expect(() => estimatesSource({ 'a.geojson': file({}) })).toThrow(/estimated/);
  });
});

describe('clock', () => {
  it('runs at the live speed', () => {
    expect(liveTimeAfter(at('16:35'), 1000).getTime() - at('16:35').getTime()).toBe(1000 * LIVE_SPEED);
  });

  it('starts history on the hour before the first event', () => {
    expect(historyStart(eventsUntil('17:00').map((e) => e.at)).toISOString()).toBe('2023-06-07T13:00:00.000Z');
  });
});
