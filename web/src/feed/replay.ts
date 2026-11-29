// Stepping through a forecast replay (flood or fire): each frame shows the AI
// forecast first, then reveals what was observed. The server holds the step, so
// phones follow it too.

import type { FloodReplay, ReplayFrame, ReplayHazard, ReplayStep } from '../api/types';
import type { ScenarioFeature } from '../data/types';

/** How a frame's node on the timeline looks. */
export type NodeState = 'observed' | 'forecast' | 'upcoming';

export function nodeState(frame: number, step: ReplayStep | null): NodeState {
  if (!step || frame > step.frame) return 'upcoming';
  if (frame < step.frame || step.phase === 'observed') return 'observed';
  return 'forecast';
}

/** The step after this one: forecast, then observed, then the next frame's forecast. Null at the end. */
export function nextStep(replay: FloodReplay): ReplayStep | null {
  const { step, frames } = replay;
  if (frames.length === 0) return null;
  if (!step) return { frame: frames[0].frame, phase: 'forecast' };
  if (step.phase === 'forecast') return { frame: step.frame, phase: 'observed' };
  const next = frames.find((f) => f.frame > step.frame);
  return next ? { frame: next.frame, phase: 'forecast' } : null;
}

/** The label for the button that moves to `next`. */
export function nextLabel(replay: FloodReplay, next: ReplayStep | null): string {
  if (!next) return 'End of replay';
  if (!replay.step) return 'Start replay';
  if (next.phase === 'observed') return 'Reveal observed';
  return `Forecast ${hoursLabel(frameAt(replay, next.frame))}`;
}

/** "+12 h", or "+37.2 h". */
export function hoursLabel(frame: ReplayFrame | undefined): string {
  if (!frame) return '';
  const hours = frame.hoursAfter;
  return `+${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}

export function frameAt(replay: FloodReplay, frame: number): ReplayFrame | undefined {
  return replay.frames.find((f) => f.frame === frame);
}

/** The replay's forecast layer, cut against the observed water (see server/src/flood-replay.ts). */
export const REPLAY_FORECAST_ID = 'flood-replay-forecast';

/** Wording that differs between the replays. */
export const HAZARD_TEXT: Record<ReplayHazard, {
  name: string; after: string; observed: string; real: string; coverageOf: string; empty: string;
}> = {
  flood: {
    name: 'Flood', after: 'after the breach', observed: 'Observed', real: 'Real flood', coverageOf: 'of the water',
    empty: 'No flood forecast frames. Run floods/frames.py to load them.',
  },
  fire: {
    name: 'Fire', after: 'after detection', observed: 'Burnt', real: 'Real burn', coverageOf: 'of the burnt land',
    empty: 'No fire forecast frames. Run fires/frames.py to load them.',
  },
};

/**
 * The map with the observed layer turned off, to compare it with the forecast: no
 * observed areas of the hazard, and the whole forecast for the frame in place of
 * the forecast cut against them. Until the whole forecast arrives, the cut one stays.
 * Reference outlines (e.g. EFFIS) stay: they are a separate comparison.
 */
export function withoutObserved(
  features: ScenarioFeature[], prediction: ScenarioFeature | null, hazard: ReplayHazard,
): ScenarioFeature[] {
  const forecastId = `${hazard}-replay-forecast`;
  return [
    ...features.filter((f) =>
      !(f.kind === hazard && !f.estimated && f.properties.reference !== true) && !(prediction && f.id === forecastId)),
    ...(prediction ? [prediction] : []),
  ];
}

export function withoutRealFlood(features: ScenarioFeature[], prediction: ScenarioFeature | null): ScenarioFeature[] {
  return withoutObserved(features, prediction, 'flood');
}

/** "1,081 ha" */
export function hectares(value: number | null | undefined): string {
  return value === null || value === undefined ? '–' : `${Math.round(value).toLocaleString('en-GB')} ha`;
}

/** "85%" */
export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}
