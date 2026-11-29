// The forecast replays: step through frames after an event starts, showing the AI
// forecast for a frame first and what was observed after.
//
//   flood  the Kakhovka dam breach (floods/frames.py)
//   fire   the Oleshky Sands fire of the same days (fires/frames.py)
//
// While a replay runs, its two layers take the place of the model estimates (and,
// for the flood, of the observed flood areas) in GET /updates, so phones and
// dashboards draw it with no changes to how they sync:
//
//   {hazard}-replay-water / fire-replay-burnt
//                          the observed area at the frame (before the reveal:
//                          at the previous frame)
//   {hazard}-replay-forecast
//                          estimated: the AI forecast, cut so it never covers
//                          the observed area
//
// Ending the replay deletes both and sends the real layers again.

import type { Feature } from 'geojson';
import type { Store } from './store.ts';
import type { FloodGeometry, ReplayHazard, ReplayStep } from './types.ts';

export const REPLAY_WATER_ID = 'flood-replay-water';
export const REPLAY_FORECAST_ID = 'flood-replay-forecast';
export const REPLAY_PREDICTION_ID = 'flood-replay-prediction';
export const FIRE_BURNT_ID = 'fire-replay-burnt';
export const FIRE_FORECAST_ID = 'fire-replay-forecast';
export const FIRE_PREDICTION_ID = 'fire-replay-prediction';
/** The fire's full burnt area (the last frame's), sent while no replay runs. */
export const FIRE_OBSERVED_ID = 'fire-observed';

/** What differs between the replays: ids, wording and sources. */
interface HazardText {
  observedId: string;
  forecastId: string;
  predictionId: string;
  model: string;
  source: string;
  /** "after the breach" */
  after: string;
  observedLabel(hours: string): string;
  simulatedObserved: string;
  realObserved: string;
  forecastDescription: string;
  remainderDescription: string;
  /** "of the observed water" */
  coverageOf: string;
}

export const HAZARDS: Record<ReplayHazard, HazardText> = {
  flood: {
    observedId: REPLAY_WATER_ID,
    forecastId: REPLAY_FORECAST_ID,
    predictionId: REPLAY_PREDICTION_ID,
    model: 'flood-forecast',
    source: 'SAOL flood replay, from the UNOSAT / ICEYE extent of 7 June 2023 (floods/frames.py)',
    after: 'after the breach',
    observedLabel: (h) => `Flood water, ${h} after the breach`,
    simulatedObserved: 'Simulated: the part of the observed 7 June extent the water had reached by this time.',
    realObserved: 'Observed flood extent (ICEYE radar, not field validated).',
    forecastDescription: 'Where the model expects new water by this time. Decision support: follow official instructions.',
    remainderDescription:
      'Where the forecast expected water that was not observed. Where the water went past the forecast, only the observed water is shown.',
    coverageOf: 'of the observed water',
  },
  fire: {
    observedId: FIRE_BURNT_ID,
    forecastId: FIRE_FORECAST_ID,
    predictionId: FIRE_PREDICTION_ID,
    model: 'fire-spread',
    source: 'SAOL fire replay: Sentinel-2 burn scar (fire_s2 model), spread model with ERA5 weather (fires/frames.py)',
    after: 'after detection',
    observedLabel: (h) => `Burnt land, ${h} after detection`,
    simulatedObserved:
      'Simulated timing: the part of the Sentinel-2 burn scar the fire had reached by this time, growing from the ignition.',
    realObserved:
      'Burn scar mapped by the fire_s2 model on Sentinel-2 images of 18 and 23 June 2023, checked against the image of 8 June 08:57 UTC.',
    forecastDescription:
      'Where the spread model expects fire by this time (at least half of 12 ensemble runs). Decision support: follow official instructions.',
    remainderDescription:
      'Where the forecast expected fire that did not burn. Where the fire went past the forecast, only the burnt land is shown.',
    coverageOf: 'of the burnt land',
  },
};

/** Every replay layer id phones may receive. */
export const REPLAY_IDS = [REPLAY_WATER_ID, REPLAY_FORECAST_ID, FIRE_BURNT_ID, FIRE_FORECAST_ID];

/**
 * Frame times, forecast confidence and the step on show, for the dashboard's timeline.
 * A frame's measured scores (coverage, false alarm) are sent only once it is revealed.
 */
export function replaySummary(store: Store, hazard: ReplayHazard = 'flood') {
  const { step } = store.replay(hazard);
  const revealed = (frame: number) =>
    step !== null && (frame < step.frame || (frame === step.frame && step.phase === 'observed'));
  const info = hazard === 'flood' ? null : store.replayInfo(hazard);
  return {
    step,
    frames: store.replayFrameTimes(hazard).map((f) => (revealed(f.frame) ? f : { ...f, coverage: null, falseAlarm: null })),
    ...(info ? {
      info: {
        title: info.title,
        origin: info.origin,
        startedAt: info.startedAt,
        starts: info.starts ?? [],
        // Final scores give the answer away: only once the last frame is revealed.
        comparison: lastRevealed(store, hazard) ? info.comparison : null,
        reference: info.reference ? { label: info.reference.label, observedAt: info.reference.observedAt } : null,
      },
    } : {}),
  };
}

function lastRevealed(store: Store, hazard: ReplayHazard): boolean {
  const { step } = store.replay(hazard);
  const frames = store.replayFrameTimes(hazard);
  return step !== null && step.phase === 'observed' && step.frame === frames[frames.length - 1]?.frame;
}

/** The replay's features at a step: the observed area, then the forecast. Empty layers are left out. */
export function replayFeatures(store: Store, step: ReplayStep, updatedAt: string | null, hazard: ReplayHazard = 'flood'): Feature[] {
  const text = HAZARDS[hazard];
  const current = store.replayFrame(step.frame, hazard);
  if (!current) return [];
  const revealed = step.phase === 'observed';
  const seen = revealed ? current : store.replayFrame(step.frame - 1, hazard);
  const features: Feature[] = [];

  if (seen?.observed) {
    features.push(feature(text.observedId, seen.observed, {
      kind: hazard,
      label: text.observedLabel(hours(seen.hoursAfter)),
      source: seen.simulated ? `${text.source}. Simulated spread.` : text.source,
      observedAt: seen.observedAt ?? seen.at,
      simulated: seen.simulated,
      ...(seen.attribution ? { attribution: seen.attribution } : {}),
      description: seen.simulated ? text.simulatedObserved : text.realObserved,
      replayFrame: seen.frame,
    }, updatedAt));
  }

  const forecast = revealed ? current.remainder : current.forecast;
  if (forecast) {
    features.push(feature(text.forecastId, forecast, {
      kind: hazard,
      label: revealed
        ? `AI forecast for ${hours(current.hoursAfter)}: beyond ${text.coverageOf.replace(/^of /, '')}`
        : `AI forecast for ${hours(current.hoursAfter)} ${text.after}`,
      source: `${text.source}. Simulated forecast.`,
      // The time the forecast is for.
      observedAt: current.at,
      simulated: true,
      estimated: true,
      model: text.model,
      ...(current.confidence === null ? {} : { confidence: current.confidence }),
      description: [
        revealed ? text.remainderDescription : text.forecastDescription,
        current.confidence === null ? '' : `Forecast confidence ${percent(current.confidence)}${hazard === 'flood' ? ' (simulated)' : ''}.`,
        revealed && current.coverage !== null
          ? `The forecast covered ${percent(current.coverage)} ${text.coverageOf}.`
          : '',
      ].filter(Boolean).join(' '),
      replayFrame: current.frame,
    }, updatedAt));
  }
  return features;
}

/**
 * The whole AI forecast for a frame, not cut against what was observed. Only the
 * dashboard asks for it (GET /{hazard}-replay/frames/{n}/prediction), to compare the
 * forecast with what really happened; phones never receive it.
 */
export function predictionFeature(store: Store, frame: number, hazard: ReplayHazard = 'flood'): Feature | null {
  const text = HAZARDS[hazard];
  const current = store.replayFrame(frame, hazard);
  if (!current?.prediction) return null;
  return feature(text.predictionId, current.prediction, {
    kind: hazard,
    label: `AI forecast for ${hours(current.hoursAfter)} ${text.after} (whole)`,
    source: `${text.source}. Simulated forecast.`,
    observedAt: current.at,
    simulated: true,
    estimated: true,
    model: text.model,
    description: 'The whole forecast for this time, shown with the observed layer turned off for comparison.',
    replayFrame: current.frame,
  }, null);
}

/**
 * The fire's full burnt area outside the replay: the last fire frame's observed
 * layer, so the map keeps the whole burn once the replay ends. Null without frames.
 */
export function finalBurntFeature(store: Store, updatedAt: string | null): Feature | null {
  const frames = store.replayFrameTimes('fire');
  const last = frames.length ? store.replayFrame(frames[frames.length - 1].frame, 'fire') : null;
  if (!last?.observed) return null;
  const when = last.observedAt ?? last.at;
  return feature(FIRE_OBSERVED_ID, last.observed, {
    kind: 'fire',
    label: `Burnt land by ${when.slice(8, 10).replace(/^0/, '')} June ${when.slice(0, 4)}`,
    source: HAZARDS.fire.source,
    observedAt: when,
    simulated: last.simulated,
    ...(last.attribution ? { attribution: last.attribution } : {}),
    description: HAZARDS.fire.realObserved,
  }, updatedAt);
}

/** The replay's reference outline from another source (e.g. EFFIS), for the dashboard only. */
export function referenceFeature(store: Store, hazard: ReplayHazard): Feature | null {
  const reference = store.replayInfo(hazard)?.reference;
  if (!reference) return null;
  return feature(`${hazard}-replay-reference`, reference.geometry, {
    kind: hazard,
    label: reference.label,
    source: reference.source,
    observedAt: reference.observedAt,
    ...(reference.attribution ? { attribution: reference.attribution } : {}),
    reference: true,
    description: 'An independent outline of the same event, to compare with SAOL\'s forecast and observation.',
  }, null);
}

function feature(id: string, geometry: FloodGeometry, properties: Record<string, unknown>, updatedAt: string | null): Feature {
  return {
    type: 'Feature',
    id,
    geometry,
    properties: { id, ...properties, ...(updatedAt ? { updatedAt } : {}) },
  };
}

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

function hours(value: number): string {
  return `+${Number.isInteger(value) ? value : value.toFixed(1)} h`;
}
