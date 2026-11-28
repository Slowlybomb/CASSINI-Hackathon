// AI model estimates, such as predicted flood spread or smoke direction.
//
// Ady's model output goes in web/data/estimates/ as GeoJSON FeatureCollections
// using the shared feature properties (see web/data/estimates/README.md). Each
// feature appears at its `observedAt` time. Features must set `estimated: true`;
// anything else is rejected so a model output can never be shown as observed.

import { parseFeatureCollection } from '../data/scenario';
import type { SituationEvent, SituationSource } from '../data/sources';
import type { ScenarioFeature } from '../data/types';

/** Builds the source from the text of each estimates file, keyed by file name. */
export function estimatesSource(files: Record<string, string>): SituationSource {
  const features: ScenarioFeature[] = [];
  for (const [name, text] of Object.entries(files)) {
    for (const feature of parseFeatureCollection(text).values()) {
      if (!feature.estimated) {
        throw new Error(`${name}: ${feature.id} must set "estimated": true`);
      }
      if (!feature.observedAt) {
        throw new Error(`${name}: ${feature.id} needs an observedAt time`);
      }
      features.push(feature);
    }
  }

  return {
    name: 'AI estimates',
    simulated: false,
    // Fixed files, so `until` is applied by mergeEvents.
    events: () =>
      features.map((feature): SituationEvent => ({
        type: 'feature',
        at: feature.observedAt as Date,
        feature,
      })),
  };
}
