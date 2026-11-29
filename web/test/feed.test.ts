import { describe, expect, it } from 'vitest';
import { mergeEvents, situationAt, situationKey } from '../src/data/sources';
import { estimatesSource } from '../src/feed/estimatesSource';
import {
  hectares, legendLayerOf, nextLabel, nextStep, nodeState, percent, stepTime, visibleFeatures, withoutObserved, withoutRealFlood,
} from '../src/feed/replay';
import { parseFeatureCollection } from '../src/data/scenario';
import { replayFrom } from '../src/api/client';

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

describe('flood replay', () => {
  const replay = (step: { frame: number; phase: 'forecast' | 'observed' } | null) => replayFrom({
    step,
    frames: [
      { frame: 0, hoursAfter: 3, at: '2023-06-06T02:50:00Z', simulated: true },
      { frame: 1, hoursAfter: 37.18, at: '2023-06-07T13:01:00Z', simulated: false },
    ],
  });

  it('steps forecast, observed, next forecast, and stops at the end', () => {
    expect(nextStep(replay(null))).toEqual({ frame: 0, phase: 'forecast' });
    expect(nextStep(replay({ frame: 0, phase: 'forecast' }))).toEqual({ frame: 0, phase: 'observed' });
    expect(nextStep(replay({ frame: 0, phase: 'observed' }))).toEqual({ frame: 1, phase: 'forecast' });
    expect(nextStep(replay({ frame: 1, phase: 'observed' }))).toBeNull();
    expect(nextStep(replayFrom(undefined))).toBeNull();
  });

  it('labels the next step', () => {
    const at = (step: Parameters<typeof replay>[0]) => nextLabel(replay(step), nextStep(replay(step)));
    expect(at(null)).toBe('Start replay');
    expect(at({ frame: 0, phase: 'forecast' })).toBe('Reveal observed');
    expect(at({ frame: 0, phase: 'observed' })).toBe('Forecast 7 Jun 13:01');
    expect(at({ frame: 1, phase: 'observed' })).toBe('End of replay');
  });

  it('marks nodes observed, forecast or upcoming', () => {
    const step = { frame: 1, phase: 'forecast' as const };
    expect([0, 1, 2].map((frame) => nodeState(frame, step))).toEqual(['observed', 'forecast', 'upcoming']);
    expect(nodeState(1, { frame: 1, phase: 'observed' })).toBe('observed');
    expect(nodeState(0, null)).toBe('upcoming');
  });

  it('reads frame times as dates', () => {
    expect(replay(null).frames[1].at.toISOString()).toBe('2023-06-07T13:01:00.000Z');
  });

  it('reads confidence and scores, missing ones as null', () => {
    const read = replayFrom({ step: null, frames: [
      { frame: 0, hoursAfter: 3, at: '2023-06-06T02:50:00Z', simulated: true, confidence: 0.85, coverage: null },
    ] }).frames[0];
    expect([read.confidence, read.coverage, read.falseAlarm]).toEqual([0.85, null, null]);
    expect(percent(0.854)).toBe('85%');
  });
});

describe('real flood off', () => {
  const area = [[[32.6, 46.6], [32.61, 46.6], [32.61, 46.61], [32.6, 46.6]]];
  const features = [...parseFeatureCollection(JSON.stringify({
    type: 'FeatureCollection',
    features: [
      ['flood-replay-water', {}], ['observed-survey', {}],
      ['flood-replay-forecast', { estimated: true }], ['other-estimate', { estimated: true }],
    ].map(([id, extra]) => ({
      type: 'Feature', id,
      properties: { kind: 'flood', label: String(id), source: 'test', ...(extra as object) },
      geometry: { type: 'Polygon', coordinates: area },
    })),
  })).values()];
  const prediction = { ...features[2], id: 'flood-replay-prediction' };
  const ids = (list: { id: string }[]) => list.map((f) => f.id);

  it('hides the observed water and shows the whole forecast instead of the cut one', () => {
    expect(ids(withoutRealFlood(features, prediction))).toEqual(['other-estimate', 'flood-replay-prediction']);
  });

  it('keeps the cut forecast until the whole one has loaded', () => {
    expect(ids(withoutRealFlood(features, null))).toEqual(['flood-replay-forecast', 'other-estimate']);
  });
});

describe('fire replay comparison', () => {
  const area = [[[32.7, 46.5], [32.71, 46.5], [32.71, 46.51], [32.7, 46.5]]];
  const features = [...parseFeatureCollection(JSON.stringify({
    type: 'FeatureCollection',
    features: [
      ['fire-replay-burnt', { kind: 'fire' }], ['fire-replay-forecast', { kind: 'fire', estimated: true }],
      ['fire-replay-reference', { kind: 'fire', reference: true }], ['observed-flood', { kind: 'flood' }],
    ].map(([id, extra]) => ({
      type: 'Feature', id,
      properties: { label: String(id), source: 'test', ...(extra as object) },
      geometry: { type: 'Polygon', coordinates: area },
    })),
  })).values()];
  const prediction = { ...features[1], id: 'fire-replay-prediction' };
  const ids = (list: { id: string }[]) => list.map((f) => f.id);

  it('hides the burnt land, keeps EFFIS and the flood, and shows the whole forecast', () => {
    expect(ids(withoutObserved(features, prediction, 'fire')))
      .toEqual(['fire-replay-reference', 'observed-flood', 'fire-replay-prediction']);
  });

  it('formats areas in hectares', () => {
    expect(hectares(1081.4)).toBe('1,081 ha');
    expect(hectares(null)).toBe('–');
  });
});

describe('map legend', () => {
  const area = [[[32.7, 46.5], [32.71, 46.5], [32.71, 46.51], [32.7, 46.5]]];
  const features = [...parseFeatureCollection(JSON.stringify({
    type: 'FeatureCollection',
    features: [
      ['flood-replay-water', { kind: 'flood' }], ['flood-replay-forecast', { kind: 'flood', estimated: true }],
      ['fire-replay-burnt', { kind: 'fire' }], ['fire-replay-forecast', { kind: 'fire', estimated: true }],
      ['fire-replay-reference', { kind: 'fire', reference: true }],
    ].map(([id, extra]) => ({
      type: 'Feature', id,
      properties: { label: String(id), source: 'test', ...(extra as object) },
      geometry: { type: 'Polygon', coordinates: area },
    })),
  })).values()];
  const ids = (list: { id: string }[]) => list.map((f) => f.id);

  it('puts each feature in its legend row', () => {
    expect(features.map(legendLayerOf)).toEqual(['flood', 'floodForecast', 'burnt', 'fireForecast', 'effis']);
  });

  it('hides a row, and swaps in the whole forecast when an observed layer is hidden', () => {
    const fire = { ...features[3], id: 'fire-replay-prediction' };
    expect(ids(visibleFeatures(features, new Set(['effis']), { flood: null, fire: null })))
      .toEqual(['flood-replay-water', 'flood-replay-forecast', 'fire-replay-burnt', 'fire-replay-forecast']);
    expect(ids(visibleFeatures(features, new Set(['burnt']), { flood: null, fire })))
      .toEqual(['flood-replay-water', 'flood-replay-forecast', 'fire-replay-reference', 'fire-replay-prediction']);
  });

  it('labels steps by their UTC time', () => {
    expect(stepTime(new Date('2023-06-08T08:57:00Z'))).toBe('8 Jun 08:57');
  });
});
