// The flood forecast replay: steps through frames after the Kakhovka dam breach,
// showing the AI forecast for a frame first and the observed flood after.
//
// While it runs, the replay's two layers take the place of the observed flood
// areas and the model estimates in GET /updates, so phones and dashboards draw
// it with no changes to how they sync:
//
//   flood-replay-water     kind "flood": the observed flood at the frame
//                          (before the reveal: at the previous frame)
//   flood-replay-forecast  kind "flood", estimated: the AI forecast, cut so it
//                          never covers observed water
//
// Ending the replay deletes both and sends the real flood areas and estimates again.

import type { Feature } from 'geojson';
import type { Store } from './store.ts';
import type { FloodGeometry, ReplayStep } from './types.ts';

export const REPLAY_WATER_ID = 'flood-replay-water';
export const REPLAY_FORECAST_ID = 'flood-replay-forecast';
export const REPLAY_IDS = [REPLAY_WATER_ID, REPLAY_FORECAST_ID];

const SOURCE = 'SAOL flood replay, from the UNOSAT / ICEYE extent of 7 June 2023 (floods/frames.py)';

/** Frame times and the step on show, for the dashboard's timeline. */
export function replaySummary(store: Store) {
  return { step: store.floodReplay().step, frames: store.replayFrameTimes() };
}

/** The replay's features at a step: the water, then the forecast. Empty layers are left out. */
export function replayFeatures(store: Store, step: ReplayStep, updatedAt: string | null): Feature[] {
  const current = store.replayFrame(step.frame);
  if (!current) return [];
  const revealed = step.phase === 'observed';
  const water = revealed ? current : store.replayFrame(step.frame - 1);
  const features: Feature[] = [];

  if (water?.observed) {
    features.push(feature(REPLAY_WATER_ID, water.observed, {
      kind: 'flood',
      label: `Flood water, ${hours(water.hoursAfter)} after the breach`,
      source: water.simulated ? `${SOURCE}. Simulated spread.` : SOURCE,
      observedAt: water.at,
      simulated: water.simulated,
      ...(water.attribution ? { attribution: water.attribution } : {}),
      description: water.simulated
        ? 'Simulated: the part of the observed 7 June extent the water had reached by this time.'
        : 'Observed flood extent (ICEYE radar, not field validated).',
      replayFrame: water.frame,
    }, updatedAt));
  }

  const forecast = revealed ? current.remainder : current.forecast;
  if (forecast) {
    features.push(feature(REPLAY_FORECAST_ID, forecast, {
      kind: 'flood',
      label: revealed
        ? `AI forecast for ${hours(current.hoursAfter)}: beyond the observed water`
        : `AI forecast for ${hours(current.hoursAfter)} after the breach`,
      source: `${SOURCE}. Simulated forecast.`,
      // The time the forecast is for.
      observedAt: current.at,
      simulated: true,
      estimated: true,
      model: 'flood-forecast',
      description: revealed
        ? 'Where the forecast expected water that was not observed. Where the water went past the forecast, only the observed water is shown.'
        : 'Where the model expects new water by this time. Decision support: follow official instructions.',
      replayFrame: current.frame,
    }, updatedAt));
  }
  return features;
}

function feature(id: string, geometry: FloodGeometry, properties: Record<string, unknown>, updatedAt: string | null): Feature {
  return {
    type: 'Feature',
    id,
    geometry,
    properties: { id, ...properties, ...(updatedAt ? { updatedAt } : {}) },
  };
}

function hours(value: number): string {
  return `+${Number.isInteger(value) ? value : value.toFixed(1)} h`;
}
