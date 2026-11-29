import { describe, expect, it } from 'vitest';
import { mergeEvents, situationAt, situationKey } from '../src/data/sources';
import { estimatesSource } from '../src/feed/estimatesSource';
import { nextLabel, nextStep, nodeState } from '../src/feed/replay';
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
    expect(at({ frame: 0, phase: 'observed' })).toBe('Forecast +37.2 h');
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
});
