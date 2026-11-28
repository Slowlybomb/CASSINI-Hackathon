import { describe, expect, it } from 'vitest';
import { mergeEvents, situationAt, situationKey } from '../src/data/sources';
import { historyStart, liveTimeAfter, LIVE_SPEED } from '../src/feed/clock';
import { estimatesSource } from '../src/feed/estimatesSource';

const at = (time: string) => new Date(`2023-06-07T${time}:00Z`);

const estimateFile = (properties: object) => JSON.stringify({
  type: 'FeatureCollection',
  features: [{
    type: 'Feature', id: 'e1',
    properties: { kind: 'flood', label: 'Estimated spread', source: 'model', observedAt: '2023-06-07T17:00:00Z', ...properties },
    geometry: { type: 'Polygon', coordinates: [[[32.6, 46.6], [32.61, 46.6], [32.61, 46.61], [32.6, 46.6]]] },
  }],
});

describe('estimate files', () => {
  const sources = [estimatesSource({ 'a.geojson': estimateFile({ estimated: true }) })];
  const visible = (time: string) =>
    situationAt(mergeEvents(sources, at(time)), at(time)).features.some((f) => f.id === 'e1');

  it('appear at their observation time', () => {
    expect(visible('16:59')).toBe(false);
    expect(visible('17:00')).toBe(true);
  });

  it('are rejected unless marked estimated', () => {
    expect(() => estimatesSource({ 'a.geojson': estimateFile({}) })).toThrow(/estimated/);
  });

  it('give a key that changes only when content changes', () => {
    const events = mergeEvents(sources, at('18:00'));
    expect(situationKey(situationAt(events, at('17:10')))).toBe(situationKey(situationAt(events, at('17:20'))));
    expect(situationKey(situationAt(events, at('16:50')))).not.toBe(situationKey(situationAt(events, at('17:10'))));
  });
});

describe('with no feed sources', () => {
  it('shows an empty situation', () => {
    const situation = situationAt(mergeEvents([], at('17:00')), at('17:00'));
    expect(situation.features).toEqual([]);
    expect(situation.updatedAt).toBeNull();
  });
});

describe('clock', () => {
  it('runs at the live speed', () => {
    expect(liveTimeAfter(at('16:35'), 1000).getTime() - at('16:35').getTime()).toBe(1000 * LIVE_SPEED);
  });

  it('starts history on the hour before the first event', () => {
    expect(historyStart([at('13:01'), at('17:00')], at('16:35')).toISOString()).toBe('2023-06-07T13:00:00.000Z');
  });

  it('starts history at the fallback when there are no events', () => {
    expect(historyStart([], at('16:35'))).toEqual(at('16:35'));
  });
});
